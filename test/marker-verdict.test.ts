import { describe, expect, it } from "vitest";
import { formatErrorMarker, formatMarker, formatSkipMarker, formatStartMarker, latestPassing, parseMarker, startBudgetMinutes } from "../src/review/marker.js";
import { deriveVerdict, mergePasses } from "../src/review/verdict.js";

const mk = (type: any, sha: string, verdict: any) => formatMarker({ type, sha, base: "1234567", verdict });
const f = (severity: any, o: any = {}) => ({ file: "a.ts", line: 1, severity, title: "t", body: "b", ...o });

describe("start marker", () => {
  it("has parts and budget, and is no verdict marker", () => {
    const s = formatStartMarker({ type: "security", sha: "abcdef1", parts: 10, budget: 75 });
    expect(s).toBe("<!-- sentinel:start=1;type=security;sha=abcdef1;parts=10;budget=75 -->");
    expect(parseMarker(s)).toBeNull();
  });
  it("expects setup + range + (rounds + integration) x part time, as the model says: 75 min at 10 parts and 123 at 24 (security)", () => {
    const o = { concurrency: 3, setupMs: 5 * 60_000, partMs: 12 * 60_000 };
    expect(startBudgetMinutes({ ...o, parts: 10, rangeMs: 10 * 60_000 })).toBe(75);
    expect(startBudgetMinutes({ ...o, parts: 24, rangeMs: 10 * 60_000 })).toBe(123);
    expect(startBudgetMinutes({ ...o, parts: 1, rangeMs: 0 })).toBe(17); // no integration pass for one part
    expect(startBudgetMinutes({ ...o, parts: 10, rangeMs: 0 })).toBe(65);
  });
});

describe("marker", () => {
  it("round-trips", () => {
    const m = { type: "security" as const, sha: "abcdef1", base: "1234567", verdict: "changes" as const };
    expect(parseMarker(`text ${formatMarker(m)}`)).toEqual(m);
    expect(parseMarker("<!-- other -->")).toBeNull();
  });
  it("takes the last marker when a body holds two", () => {
    const body = `${mk("code", "aaaaaaa", "approved")}\n\ntext\n\n${mk("code", "bbbbbbb", "changes")}`;
    expect(parseMarker(body)).toMatchObject({ sha: "bbbbbbb", verdict: "changes" });
  });
  it("ignores a marker that is not at the end of the body", () => {
    expect(parseMarker(`${mk("code", "aaaaaaa", "approved")} trailing text`)).toBeNull();
  });
  it("only counts the bot's own latest passing review of the right type", () => {
    const reviews = [
      { author: "sentinel[bot]", body: mk("code", "aaaaaaa", "approved"), submittedAt: "2026-01-01" },
      { author: "sentinel[bot]", body: mk("code", "bbbbbbb", "changes"), submittedAt: "2026-01-02" },
      { author: "sentinel[bot]", body: mk("security", "ccccccc", "approved"), submittedAt: "2026-01-03" },
      { author: "mallory", body: mk("code", "ddddddd", "approved"), submittedAt: "2026-01-04" },
    ];
    expect(latestPassing(reviews, "code", "sentinel[bot]")?.sha).toBe("aaaaaaa");
    expect(latestPassing(reviews, "security", "sentinel[bot]")?.sha).toBe("ccccccc");
    expect(latestPassing([reviews[3]!], "code", "sentinel[bot]")).toBeNull();
  });
});

describe("marker: outcome counts (S1)", () => {
  const counts = { critical: 1, high: 2, medium: 3, low: 4, info: 5, questions: 6, gaps: 0, parts: 3 };
  const m = { type: "code" as const, sha: "abcdef1", base: "1234567", verdict: "incomplete" as const, counts };
  it("writes the extended form and round-trips it", () => {
    const text = formatMarker(m);
    expect(text).toBe("<!-- sentinel:type=code;sha=abcdef1;base=1234567;verdict=incomplete;critical=1;high=2;medium=3;low=4;info=5;questions=6;gaps=0;parts=3 -->");
    expect(parseMarker(`x ${text}`)).toEqual(m);
  });
  it("still accepts the old form, without counts", () => {
    expect(parseMarker("<!-- sentinel:type=code;sha=abcdef1;base=1234567;verdict=changes -->")).toEqual({ type: "code", sha: "abcdef1", base: "1234567", verdict: "changes" });
  });
  it("rejects a half extended marker and keeps the end-of-body rule", () => {
    expect(parseMarker("<!-- sentinel:type=code;sha=abcdef1;base=1234567;verdict=approved;critical=1 -->")).toBeNull();
    expect(parseMarker(`${formatMarker({ ...m, verdict: "approved" })} trailing`)).toBeNull();
  });
  it("does not count an incomplete review as passing", () => {
    const reviews = [
      { author: "sentinel[bot]", body: mk("code", "aaaaaaa", "approved"), submittedAt: "2026-01-01" },
      { author: "sentinel[bot]", body: formatMarker({ ...m, sha: "bbbbbbb" }), submittedAt: "2026-01-02" },
    ];
    expect(latestPassing(reviews, "code", "sentinel[bot]")?.sha).toBe("aaaaaaa");
  });
});

describe("error and skip markers (S2)", () => {
  it("formats error, too_big with lines and parts, and skip", () => {
    expect(formatErrorMarker({ error: "timeout", type: "code", sha: "abc1234" })).toBe("<!-- sentinel:error=timeout;type=code;sha=abc1234 -->");
    expect(formatErrorMarker({ error: "too_big", type: "security", sha: "abc1234", lines: 5000, parts: 13 })).toBe("<!-- sentinel:error=too_big;type=security;sha=abc1234;lines=5000;parts=13 -->");
    expect(formatSkipMarker({ type: "code", sha: "abc1234" })).toBe("<!-- sentinel:skip=no-new-commits;type=code;sha=abc1234 -->");
  });
  it("is not an outcome marker", () => {
    expect(parseMarker(formatErrorMarker({ error: "timeout", type: "code", sha: "abc1234" }))).toBeNull();
  });
});

describe("verdict", () => {
  it("is changes only for critical/high", () => {
    expect(deriveVerdict([f("medium"), f("low")])).toBe("approved");
    expect(deriveVerdict([f("low"), f("high")])).toBe("changes");
    expect(deriveVerdict([])).toBe("approved");
  });
  it("keeps the highest severity when passes report the same finding", () => {
    const r = mergePasses([
      { summary: "", findings: [f("low", { title: "Hardcoded key" })], questions: [], limitations: [] },
      { summary: "", findings: [f("high", { title: "hardcoded key" })], questions: [], limitations: [] },
    ]);
    expect(r.findings.map((x) => x.severity)).toEqual(["high"]);
    expect(r.verdict).toBe("changes");
  });
  it("merges passes, dedupes and orders by severity", () => {
    const r = mergePasses([
      { summary: "A", findings: [f("low", { title: "x" }), f("critical", { title: "y" })], questions: ["q1"], limitations: ["no scanner"] },
      { summary: "B", findings: [f("low", { title: "X" })], questions: ["q1", "q2"], limitations: ["no scanner"] },
    ]);
    expect(r.findings.map((x) => x.severity)).toEqual(["critical", "low"]);
    expect(r.verdict).toBe("changes");
    expect(r.summary).toBe("A\n\nB");
    expect(r.questions).toEqual(["q1", "q2"]);
    expect(r.limitations).toEqual(["no scanner"]);
  });
});

describe("latestPassing: ordering", () => {
  it("picks the newest passing review, even if GitHub returns them in a different order", () => {
    const a = { author: "sentinel[bot]", body: mk("code", "aaaaaaa", "approved"), submittedAt: "2026-01-01T10:00:00Z" };
    const b = { author: "sentinel[bot]", body: mk("code", "bbbbbbb", "approved"), submittedAt: "2026-01-02T10:00:00Z" };
    expect(latestPassing([a, b], "code", "sentinel[bot]")?.sha).toBe("bbbbbbb");
    expect(latestPassing([b, a], "code", "sentinel[bot]")?.sha).toBe("bbbbbbb");
  });
  it("skips a newer review with changes and takes the last passing one", () => {
    const ok = { author: "sentinel[bot]", body: mk("code", "aaaaaaa", "approved"), submittedAt: "2026-01-01" };
    const bad = { author: "sentinel[bot]", body: mk("code", "bbbbbbb", "changes"), submittedAt: "2026-01-02" };
    expect(latestPassing([bad, ok], "code", "sentinel[bot]")?.sha).toBe("aaaaaaa");
  });
});
