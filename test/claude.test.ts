import { describe, expect, it } from "vitest";
import { classifyResult } from "../src/claude/adapter.js";
import { PassError, planPass, runWithFallback } from "../src/claude/fallback.js";

const good = { is_error: false, structured_output: { summary: "ok", findings: [{ file: "a", line: 2, severity: "low", title: "t", body: "b" }] }, total_cost_usd: 0.1 };
const type = { model: "fable", effort: "medium" as const, fallback: { model: "opus", effort: "high" as const } };
const okOut = { ok: true as const, output: { summary: "s", findings: [], questions: [], limitations: [] } };

describe("classifyResult", () => {
  it("accepts structured output", () => expect(classifyResult(good)).toMatchObject({ ok: true }));
  it("detects limit, refusal and other errors", () => {
    expect(classifyResult({ is_error: true, api_error_status: 429 })).toMatchObject({ ok: false, reason: "limit" });
    expect(classifyResult({ is_error: true, result: "Claude usage limit reached" })).toMatchObject({ reason: "limit" });
    expect(classifyResult({ is_error: false, stop_reason: "refusal" })).toMatchObject({ reason: "refusal" });
    expect(classifyResult({ is_error: false, safety_stops: 1 })).toMatchObject({ reason: "refusal" });
    expect(classifyResult({ is_error: true, subtype: "success", api_error_status: 404, api_error_type: "not_found_error" })).toMatchObject({ reason: "other" });
  });
  it("does not treat a temporary overload as a usage limit", () => {
    expect(classifyResult({ is_error: true, api_error_status: 529, api_error_type: "overloaded_error" })).toMatchObject({ ok: false, reason: "other" });
  });
  it("reports the stop reason, subtype and exit details of unknown failures", () => {
    const r: any = classifyResult({ is_error: true, subtype: "error_during_execution", stop_reason: "max_tokens", api_error_status: 500, terminal_reason: "x" });
    expect(r.detail).toMatch(/error_during_execution/);
    expect(r.detail).toMatch(/max_tokens/);
  });
  it("makes finding paths relative to the repo root", () => {
    const r: any = classifyResult({ is_error: false, structured_output: { summary: "s", findings: [{ file: "repo/src/a.ts", line: 1, severity: "low", title: "t", body: "b" }], questions: [], limitations: [] } });
    expect(r.output.findings[0].file).toBe("src/a.ts");
  });
  it("caps the number and the size of findings and texts", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ file: "a", line: i + 1, severity: "low", title: "t".repeat(1000), body: "b".repeat(20_000), suggestion: "s".repeat(20_000) }));
    const r: any = classifyResult({ is_error: false, structured_output: { summary: "x".repeat(50_000), findings: many, questions: ["q".repeat(5000)], limitations: [] } });
    expect(r.output.findings.length).toBeLessThanOrEqual(50);
    expect(r.output.findings[0].title.length).toBeLessThanOrEqual(300);
    expect(r.output.findings[0].body.length).toBeLessThanOrEqual(4000);
    expect(r.output.findings[0].suggestion.length).toBeLessThanOrEqual(2000);
    expect(r.output.summary.length).toBeLessThanOrEqual(4000);
    expect(r.output.questions[0].length).toBeLessThanOrEqual(1000);
  });
  it("carries questions, limitations and status; defaults them when absent", () => {
    const r: any = classifyResult({ is_error: false, structured_output: { summary: "s", findings: [{ file: "a", line: 1, severity: "low", title: "t", body: "b", status: "open" }], questions: ["q"], limitations: ["l"] } });
    expect(r.output).toMatchObject({ questions: ["q"], limitations: ["l"], findings: [{ status: "open" }] });
    expect((classifyResult(good) as any).output).toMatchObject({ questions: [], limitations: [] });
    expect(classifyResult({ is_error: false, structured_output: { summary: "s", findings: [], questions: [1] } })).toMatchObject({ ok: false });
  });
  it("rejects malformed output", () => {
    expect(classifyResult({ is_error: false, structured_output: { summary: "x" } })).toMatchObject({ ok: false, reason: "other" });
    expect(classifyResult({ is_error: false, structured_output: { summary: "x", findings: [{ file: "a", line: 1, severity: "bogus", title: "t", body: "b" }] } })).toMatchObject({ ok: false });
    expect(classifyResult(null)).toMatchObject({ ok: false });
  });
});

describe("planPass", () => {
  it("uses type defaults with fallback", () => {
    expect(planPass(type, undefined, {})).toEqual({ primary: { model: "fable", effort: "medium" }, fallback: { model: "opus", effort: "high" } });
  });
  it("lets an effort-only override keep the fallback, but a model override drops it", () => {
    expect(planPass(type, undefined, { effort: "high" }).fallback).toBeDefined();
    expect(planPass(type, undefined, { model: "sonnet" })).toEqual({ primary: { model: "sonnet", effort: "medium" } });
  });
  it("skill settings beat the type; a model override beats the skill", () => {
    const skill: any = { model: "haiku", effort: "low" };
    expect(planPass(type, skill, {})).toEqual({ primary: { model: "haiku", effort: "low" } });
    expect(planPass(type, skill, { model: "sonnet", effort: "max" }).primary).toEqual({ model: "sonnet", effort: "max" });
  });
});

describe("runWithFallback", () => {
  const plan = planPass(type, undefined, {});
  it("falls back once on limit/refusal and remembers it for later passes", async () => {
    const calls: string[] = [];
    const locked = new Set<string>();
    const run = async (s: any) => { calls.push(s.model); return s.model === "fable" ? { ok: false as const, reason: "limit" as const, detail: "x" } : okOut; };
    expect(await runWithFallback(plan, locked, run)).toMatchObject({ used: { model: "opus" }, fellBack: "limit" });
    await runWithFallback(plan, locked, run);
    expect(calls).toEqual(["fable", "opus", "opus"]);
  });
  it("does not fall back on timeouts or other errors", async () => {
    const run = async () => ({ ok: false as const, reason: "other" as const, detail: "boom" });
    await expect(runWithFallback(plan, new Set(), run)).rejects.toBeInstanceOf(PassError);
  });
  it("fails when there is no fallback", async () => {
    const run = async () => ({ ok: false as const, reason: "refusal" as const, detail: "no" });
    await expect(runWithFallback(planPass(type, undefined, { model: "sonnet" }), new Set(), run)).rejects.toMatchObject({ reason: "refusal" });
  });
});
