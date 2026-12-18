import { describe, expect, it } from "vitest";
import { neededParts, partPatch, planParts, splitPatch, type FilePatch } from "../src/review/parts.js";

/** A synthetic file change: one hunk per entry, each with that many changed lines. */
const fp = (path: string, ...hunks: number[]): FilePatch => {
  const hs = hunks.map((lines, i) => ({ text: `@@ -${i * 100 + 1} +${i * 100 + 1} @@\n${"+x\n".repeat(lines)}`, lines }));
  return { path, header: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n`, hunks: hs, lines: hunks.reduce((a, b) => a + b, 0) };
};
const sizes = (ps: ReturnType<typeof planParts>) => ps.map((p) => p.lines);
const paths = (ps: ReturnType<typeof planParts>) => ps.map((p) => [...new Set(p.files.map((f) => f.file.path))]);

describe("neededParts", () => {
  it("is ceil(N / 400)", () => {
    expect([0, 1, 400, 401, 800, 801, 4000, 4001].map((n) => neededParts(n, 400))).toEqual([1, 1, 1, 2, 2, 3, 10, 11]);
  });
});

describe("planParts: sizes", () => {
  it("keeps up to 400 lines in one part, also exactly 400 and an empty change", () => {
    expect(planParts([fp("a.ts", 400)])).toHaveLength(1);
    expect(planParts([fp("a.ts", 100), fp("b.ts", 300)])).toHaveLength(1);
    expect(planParts([])).toEqual([{ files: [], lines: 0 }]);
  });
  it("splits 401 lines into 201 + 200", () => {
    expect(sizes(planParts([fp("a.ts", 201), fp("b.ts", 200)]))).toEqual([201, 200]);
    expect(sizes(planParts([fp("a.ts", 200), fp("b.ts", 201)]))).toEqual([200, 201]);
  });
  it("makes K = ceil(N/400) parts, each 200-400 lines, at every boundary", () => {
    for (const n of [401, 450, 599, 600, 601, 799, 800, 801, 1000, 1199, 1200, 1201, 3999, 4000]) {
      // one-line files, so every size is reachable on a file boundary
      const fs = Array.from({ length: n }, (_, i) => fp(`d/f${String(i).padStart(4, "0")}.ts`, 1));
      const ps = planParts(fs);
      expect(ps, `n=${n}`).toHaveLength(neededParts(n, 400));
      expect(ps.reduce((a, p) => a + p.lines, 0)).toBe(n);
      for (const p of ps) { expect(p.lines, `n=${n}`).toBeGreaterThanOrEqual(200); expect(p.lines, `n=${n}`).toBeLessThanOrEqual(400); }
    }
  });
  it("keeps parts within 200-400 for bigger files too (K may grow when whole files cannot fill K parts)", () => {
    const ps = planParts(Array.from({ length: 150 }, (_, i) => fp(`d/f${String(i).padStart(3, "0")}.ts`, 7)));
    expect(ps.every((p) => p.lines >= 200 && p.lines <= 400)).toBe(true);
    expect(ps.reduce((a, p) => a + p.lines, 0)).toBe(1050);
  });
  it("respects other limits", () => {
    const ps = planParts([fp("a.ts", 60), fp("b.ts", 60), fp("c.ts", 60)], { partLines: 100, minPartLines: 50 });
    expect(ps.every((p) => p.lines >= 50 && p.lines <= 100)).toBe(true);
  });
});

describe("planParts: grouping", () => {
  it("sorts files by path and keeps a directory together when it fits", () => {
    const ps = planParts([fp("src/b/y.ts", 150), fp("src/a/x.ts", 150), fp("src/b/z.ts", 150), fp("src/a/w.ts", 150)]);
    expect(paths(ps)).toEqual([["src/a/w.ts", "src/a/x.ts"], ["src/b/y.ts", "src/b/z.ts"]]);
  });
  it("puts a test file in the part of the file it tests", () => {
    const src = ["a", "b", "c", "d"];
    const ps = planParts([...src.map((n) => fp(`src/${n}.ts`, 130)), ...src.map((n) => fp(`test/${n}.test.ts`, 20))]);
    expect(ps).toHaveLength(2);
    const partOf = (p: string) => ps.findIndex((x) => x.files.some((f) => f.file.path === p));
    for (const n of src) expect(partOf(`test/${n}.test.ts`), n).toBe(partOf(`src/${n}.ts`));
  });
  it("splits a directory that does not fit on a file boundary, never inside a file", () => {
    const fs = Array.from({ length: 6 }, (_, i) => fp(`src/m/f${i}.ts`, 150));
    const ps = planParts(fs);
    expect(sizes(ps)).toEqual([300, 300, 300]);
    for (const p of ps) for (const f of p.files) expect([f.from, f.to]).toEqual([0, 1]);
  });
});

describe("planParts: big files and hunks", () => {
  it("splits a file above 400 lines on a hunk boundary", () => {
    const ps = planParts([fp("big.ts", 150, 150, 150, 150)]);
    expect(sizes(ps)).toEqual([300, 300]);
    expect(ps.map((p) => p.files.map((f) => [f.from, f.to]))).toEqual([[[0, 2]], [[2, 4]]]);
  });
  it("splits a file on hunk boundaries when whole files would leave a part under 200", () => {
    const ps = planParts([fp("a.ts", 250, 100), fp("b.ts", 150)]);
    expect(ps.every((p) => p.lines >= 200 && p.lines <= 400)).toBe(true);
    expect(ps.reduce((a, p) => a + p.lines, 0)).toBe(500);
  });
  it("allows a part above 400 lines when it is a single hunk", () => {
    const ps = planParts([fp("a.ts", 500), fp("b.ts", 250)]);
    expect(sizes(ps)).toEqual([500, 250]);
    expect(ps[0]!.files).toHaveLength(1);
  });
  it("never loses or duplicates a hunk", () => {
    const fs = [fp("a.ts", 90, 80, 70, 60), fp("b.ts", 400), fp("c/d.ts", 33, 44), fp("c/e.ts", 120)];
    const ps = planParts(fs);
    const seen = new Map<string, number[]>();
    for (const p of ps) for (const f of p.files) for (let h = f.from; h < f.to; h++) seen.set(f.file.path, [...(seen.get(f.file.path) ?? []), h]);
    for (const f of fs) expect(seen.get(f.path)).toEqual(f.hunks.map((_, i) => i));
  });
  it("keeps a file without changed lines that sorts first (it sticks to the next hunk)", () => {
    const empty: FilePatch = { path: "aaa.png", header: "diff --git a/aaa.png b/aaa.png\nBinary files differ\n", hunks: [], lines: 0 };
    const ps = planParts([fp("b.ts", 250), fp("c.ts", 250), empty]);
    expect(ps[0]!.files[0]!.file.path).toBe("aaa.png");
    expect(partPatch(ps[0]!)).toContain("Binary files differ");
    expect(ps.flatMap((p) => p.files.map((f) => f.file.path)).sort()).toEqual(["aaa.png", "b.ts", "c.ts"]);
  });
  it("gives files without changed lines (binary, rename, mode) a part too", () => {
    const empty: FilePatch = { path: "img.png", header: "diff --git a/img.png b/img.png\nBinary files differ\n", hunks: [], lines: 0 };
    const ps = planParts([empty, fp("a.ts", 250), fp("b.ts", 250)]);
    expect(ps.flatMap((p) => p.files.map((f) => f.file.path))).toContain("img.png");
  });
});

describe("planParts: the 200-400 rule", () => {
  it("does not make a part under 200 from several hunks when 200-400 is possible (review example)", () => {
    const ps = planParts([fp("a.ts", 75, 357, 75, 50, 346)]);
    for (const p of ps) {
      const hunks = p.files.reduce((a, f) => a + f.to - f.from, 0);
      if (hunks > 1) { expect(p.lines).toBeGreaterThanOrEqual(200); expect(p.lines).toBeLessThanOrEqual(400); }
    }
    expect(ps.reduce((a, p) => a + p.lines, 0)).toBe(903);
  });
  it("keeps the rule whenever a valid division with the same number of parts exists (small deterministic brute force)", () => {
    let seed = 12345;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    let checked = 0;
    for (let c = 0; c < 400; c++) {
      const hunks = Array.from({ length: 2 + rnd(6) }, () => 1 + rnd(450));
      const total = hunks.reduce((a, b) => a + b, 0);
      if (total <= 400) continue;
      const ps = planParts([fp("a.ts", ...hunks)]);
      const ok = (sizes: number[], counts: number[]) => sizes.every((s, i) => counts[i] === 1 || (s >= 200 && s <= 400));
      const planned = { sizes: ps.map((p) => p.lines), counts: ps.map((p) => p.files.reduce((a, f) => a + f.to - f.from, 0)) };
      if (ok(planned.sizes, planned.counts)) { checked++; continue; }
      // the plan broke the rule: then no division into the same number of parts may satisfy it
      const k = ps.length, n = hunks.length;
      for (let mask = 0; mask < 1 << (n - 1); mask++) {
        const sizes: number[] = [], counts: number[] = [];
        let s = hunks[0]!, cnt = 1;
        for (let i = 1; i < n; i++) {
          if (mask & (1 << (i - 1))) { sizes.push(s); counts.push(cnt); s = 0; cnt = 0; }
          s += hunks[i]!; cnt++;
        }
        sizes.push(s); counts.push(cnt);
        if (sizes.length === k) expect(ok(sizes, counts), JSON.stringify(hunks)).toBe(false);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe("planParts: determinism", () => {
  it("does not depend on the input order and repeats exactly", () => {
    const fs = Array.from({ length: 30 }, (_, i) => fp(`pkg${i % 4}/file${i}.ts`, 20 + ((i * 37) % 50)));
    const a = planParts(fs);
    const b = planParts([...fs].reverse());
    expect(paths(b)).toEqual(paths(a));
    expect(planParts(fs).map((p) => p.lines)).toEqual(a.map((p) => p.lines));
  });
});

const PATCH = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,3 @@
 keep
-old
+new
+more
@@ -10,2 +11,2 @@
 keep
-x
+y
diff --git a/old name.txt b/new name.txt
similarity index 100%
rename from old name.txt
rename to new name.txt
diff --git a/img.png b/img.png
Binary files a/img.png and b/img.png differ
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
--- a/gone.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-a
-b
`;

describe("splitPatch and partPatch", () => {
  it("splits a unified diff per file and hunk and counts changed lines", () => {
    const fs = splitPatch(PATCH);
    expect(fs.map((f) => [f.path, f.lines, f.hunks.map((h) => h.lines)])).toEqual([
      ["src/a.ts", 5, [3, 2]], ["new name.txt", 0, []], ["img.png", 0, []], ["gone.ts", 2, [2]],
    ]);
  });
  it("round-trips: all hunks of all files give the original patch back", () => {
    const fs = splitPatch(PATCH);
    expect(partPatch({ files: fs.map((file) => ({ file, from: 0, to: file.hunks.length })), lines: 0 })).toBe(PATCH);
  });
  it("writes only the hunks of a part", () => {
    const [a] = splitPatch(PATCH);
    const text = partPatch({ files: [{ file: a!, from: 1, to: 2 }], lines: 2 });
    expect(text).toContain("+++ b/src/a.ts");
    expect(text).toContain("@@ -10,2 +11,2 @@");
    expect(text).not.toContain("+more");
  });
  it("does not choke on text that looks like a header inside a hunk", () => {
    const fs = splitPatch("diff --git a/x.md b/x.md\n--- a/x.md\n+++ b/x.md\n@@ -1 +1 @@\n-a\n+diff --git a/evil b/evil\n");
    expect(fs.map((f) => f.path)).toEqual(["x.md"]);
  });
});
