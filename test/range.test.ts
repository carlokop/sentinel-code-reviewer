import { describe, expect, it } from "vitest";
import { decideRange } from "../src/review/range.js";

const MB = "aaaaaaa", HEAD = "cccccccc", LAST = { type: "code" as const, sha: "bbbbbbb", base: "1111111", verdict: "approved" as const };
const base = { head: HEAD, mergeBase: MB, override: false };

describe("decideRange", () => {
  it("reviews the whole PR when there is no earlier passing review", () => {
    expect(decideRange({ ...base, last: null, isAncestor: () => true })).toEqual({ kind: "range", base: MB, head: HEAD });
  });
  it("reviews since the last passing review", () => {
    expect(decideRange({ ...base, last: LAST, isAncestor: () => true })).toEqual({ kind: "range", base: LAST.sha, head: HEAD });
  });
  it("falls back to the whole PR with a note after a force-push", () => {
    const r = decideRange({ ...base, last: LAST, isAncestor: () => false });
    expect(r).toMatchObject({ kind: "range", base: MB, head: HEAD });
    expect((r as any).note).toMatch(/force-push/);
  });
  it("is empty when head equals the last passing sha", () => {
    expect(decideRange({ ...base, head: LAST.sha, last: LAST, isAncestor: () => true })).toEqual({ kind: "empty", lastSha: LAST.sha });
  });
  it("redoes the previous range on an override when empty", () => {
    expect(decideRange({ ...base, head: LAST.sha, override: true, last: LAST, isAncestor: () => true }))
      .toEqual({ kind: "range", base: LAST.base, head: LAST.sha });
  });
});

describe("decideRange: welke sha wordt als voorouder getoetst", () => {
  it("vraagt of de laatste geslaagde sha nog een voorouder is, niet een andere sha", () => {
    const asked: string[] = [];
    decideRange({ ...base, last: LAST, isAncestor: (s) => { asked.push(s); return true; } });
    expect(asked).toEqual([LAST.sha]);
    const r = decideRange({ ...base, last: LAST, isAncestor: (s) => s === LAST.sha });
    expect(r).toMatchObject({ kind: "range", base: LAST.sha });
    expect(decideRange({ ...base, last: LAST, isAncestor: (s) => s === MB })).toMatchObject({ base: MB, note: expect.any(String) });
  });
});
