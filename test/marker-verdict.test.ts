import { describe, expect, it } from "vitest";
import { formatMarker, latestPassing, parseMarker } from "../src/review/marker.js";
import { deriveVerdict, mergePasses } from "../src/review/verdict.js";

const mk = (type: any, sha: string, verdict: any) => formatMarker({ type, sha, base: "1234567", verdict });
const f = (severity: any, o: any = {}) => ({ file: "a.ts", line: 1, severity, title: "t", body: "b", ...o });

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
      { summary: "A", findings: [f("low", { title: "x" }), f("critical", { title: "y" })], questions: ["q1"], limitations: ["geen scanner"] },
      { summary: "B", findings: [f("low", { title: "X" })], questions: ["q1", "q2"], limitations: ["geen scanner"] },
    ]);
    expect(r.findings.map((x) => x.severity)).toEqual(["critical", "low"]);
    expect(r.verdict).toBe("changes");
    expect(r.summary).toBe("A\n\nB");
    expect(r.questions).toEqual(["q1", "q2"]);
    expect(r.limitations).toEqual(["geen scanner"]);
  });
});

describe("latestPassing: volgorde", () => {
  it("kiest de nieuwste geslaagde review, ook als GitHub ze in een andere volgorde teruggeeft", () => {
    const a = { author: "sentinel[bot]", body: mk("code", "aaaaaaa", "approved"), submittedAt: "2026-01-01T10:00:00Z" };
    const b = { author: "sentinel[bot]", body: mk("code", "bbbbbbb", "approved"), submittedAt: "2026-01-02T10:00:00Z" };
    expect(latestPassing([a, b], "code", "sentinel[bot]")?.sha).toBe("bbbbbbb");
    expect(latestPassing([b, a], "code", "sentinel[bot]")?.sha).toBe("bbbbbbb");
  });
  it("slaat een nieuwere review met wijzigingen over en pakt de laatste geslaagde", () => {
    const ok = { author: "sentinel[bot]", body: mk("code", "aaaaaaa", "approved"), submittedAt: "2026-01-01" };
    const bad = { author: "sentinel[bot]", body: mk("code", "bbbbbbb", "changes"), submittedAt: "2026-01-02" };
    expect(latestPassing([bad, ok], "code", "sentinel[bot]")?.sha).toBe("aaaaaaa");
  });
});
