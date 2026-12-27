import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadAgents } from "../src/config/agents.js";
import { loadSkills } from "../src/config/skills.js";
import { formatMarker, parseMarker } from "../src/review/marker.js";

// The outside world is fake: git (a scriptable Git class), the Claude CLI and GitHub. The orchestration in job.ts is real.
const PATCH1 = vi.hoisted(() => "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n");
const h = vi.hoisted(() => ({
  gitCalls: [] as string[][],
  gitHomes: [] as (string | undefined)[],
  gits: [] as { deadline?: number }[],
  files: ["src/a.ts"] as string[],
  all: ["src/a.ts"] as string[],
  patch: PATCH1,
  gitDelayMs: 0,
  diffError: null as Error | null,
  own: null as string[] | null, // files the PR itself changes (merge-base..head); null: same as the range
  numstat: null as string | null, // null: counted from the patch
  checkoutPull: vi.fn(async () => {}),
  runClaude: vi.fn(),
}));
const numstatOf = (patch: string) => {
  const n = patch.split("\n").filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)).length;
  return `${n}\t0\tx\n`;
};
vi.mock("../src/review/checkout.js", async (orig) => {
  const real = await orig<typeof import("../src/review/checkout.js")>();
  class FakeGit {
    deadline?: number;
    constructor(readonly cwd: string, _t?: string, opts?: { home?: string }) { h.gitHomes.push(opts?.home); h.gits.push(this); }
    async git(...args: string[]): Promise<string> {
      h.gitCalls.push(args);
      if (h.gitDelayMs) await new Promise((r) => setTimeout(r, h.gitDelayMs));
      if (args.includes("--is-ancestor")) return "";
      if (args.includes("merge-base")) return "0123456789abcdef\n";
      if (args.includes("--name-only") && args.includes(`0123456789abcdef..${HEAD}`) && h.own) return h.own.join("\n") + "\n";
      if (args.includes("--name-only")) return (args.some((a) => a.startsWith(":(exclude") ) ? h.files : h.all).join("\n") + "\n";
      if (args.includes("--numstat")) return h.numstat ?? numstatOf(h.patch);
      if (args[0] === "diff") { if (h.diffError) throw h.diffError; return h.patch; }
      if (args[0] === "log") return args.includes("-p") ? "" : "abc1234 t: commit\n";
      throw new Error("unknown git command in test: " + args.join(" "));
    }
    async ok(...args: string[]) { try { await this.git(...args); return true; } catch { return false; } }
  }
  return { ...real, Git: FakeGit, checkoutPull: h.checkoutPull };
});
vi.mock("../src/claude/runner.js", async (orig) => ({ ...(await orig<typeof import("../src/claude/runner.js")>()), runClaude: h.runClaude }));

const { runJob, UserFacingError } = await import("../src/review/job.js");
const { TimeoutError } = await import("../src/claude/runner.js");

const agents = loadAgents("config/AGENTS.md");
const skills = loadSkills("config/skills", agents);
const prompts = { code: "CODE-PROMPT", security: "SECURITY-PROMPT" };
const HEAD = "abcdef0123".repeat(4);
const okOut = { ok: true as const, output: { summary: "s", findings: [], questions: [], limitations: [] } };

let workDir: string;
const gh = {
  token: vi.fn(async () => "tok"),
  getPull: vi.fn(),
  listReviews: vi.fn(),
  createReview: vi.fn(async () => {}),
  comment: vi.fn(async () => {}),
  react: vi.fn(),
  unreact: vi.fn(async () => {}),
};
const baseJob = { id: 1, repo: "o/r", pr: 5, installation: 1, type: "code" as const, modelAlias: null, effort: null, commentId: 9, commentKind: "issue" as const, reactionId: null };
/** A patch with one hunk per file: [path, changed lines]. */
const setPatch = (fs: [string, number][]) => {
  h.patch = fs.map(([p, n]) => `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n${"+x\n".repeat(n)}`).join("");
  h.files = h.all = fs.map(([p]) => p);
};
const run = (job = {}, over: Partial<Parameters<typeof runJob>[1]> = {}) =>
  runJob({ ...baseJob, ...job } as any, { gh: gh as any, agents, skills, prompts, botLogin: "sentinel[bot]", workDir, runner: { bin: "claude", oauthToken: "tok", homeDir: "" }, log: () => {}, reactionOf: () => 77, ...over });
const said = () => gh.comment.mock.calls.map((c: any[]) => String(c[3]));
const calls = () => h.runClaude.mock.calls as any[][]; // [opts, spec, cwd, system, user]

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), "job-test-"));
  h.gitCalls.length = 0; h.gitHomes.length = 0; h.gits.length = 0;
  Object.assign(h, { files: ["src/a.ts"], all: ["src/a.ts"], gitDelayMs: 0, diffError: null, numstat: null, own: null, patch: PATCH1 });
  for (const m of [gh.token, gh.getPull, gh.listReviews, gh.createReview, gh.comment, gh.unreact, h.checkoutPull, h.runClaude]) m.mockClear();
  gh.getPull.mockResolvedValue({ state: "open", headSha: HEAD, baseRef: "main", title: "T", body: "B" });
  gh.listReviews.mockResolvedValue([]);
  h.runClaude.mockImplementation(async () => okOut);
});

describe("runJob: a regular review", () => {
  it("posts one review with a marker, runs the base and skill passes and cleans everything up", async () => {
    await run();
    expect(gh.createReview).toHaveBeenCalledTimes(1);
    const review = (gh.createReview.mock.calls[0] as any[])[3];
    expect(review.commitId).toBe(HEAD);
    expect(parseMarker(review.body)).toMatchObject({ type: "code", sha: HEAD, verdict: "approved" });
    expect(calls()).toHaveLength(2); // base + design-drift (secrets and dependency checks run only in a security review)
    expect(readdirSync(workDir)).toEqual([]);
    expect(gh.unreact).toHaveBeenCalledWith(1, "o/r", "issue", 9, 77);
  });

  it("gives Claude only ws/ as working directory; the HOME of Claude and of git lie outside it", async () => {
    await run();
    const [opts, , cwd] = calls()[0]!;
    expect(cwd.endsWith("/ws")).toBe(true);
    expect(opts.homeDir.startsWith(cwd + "/")).toBe(false);
    expect(opts.homeDir.startsWith(cwd)).toBe(false);
    expect(h.gitHomes[0]).toBeDefined();
    expect(String(h.gitHomes[0]).startsWith(cwd)).toBe(false);
  });

  it("gives each pass the right system prompt: the base pass the type prompt, a skill only its own text", async () => {
    await run();
    const systems = calls().map((c) => c[3] as string);
    const base = systems[0]!;
    expect(base).toContain(agents.instructions);
    expect(base).toContain("CODE-PROMPT");
    expect(base).toContain("UNTRUSTED input");
    const drift = skills.find((s) => s.name === "design-drift")!;
    const skillSystem = systems.find((s) => s.includes(drift.body.slice(0, 80)))!;
    expect(skillSystem).not.toContain("CODE-PROMPT");
    expect(skillSystem).toContain("UNTRUSTED input");
  });

  it("reports a skill that did not run because no file matches its paths, and does run it when a manifest changes", async () => {
    const dep = skills.find((s) => s.name === "dependency-audit")!;
    const depCalls = () => calls().filter((c) => (c[3] as string).includes(dep.body.slice(0, 80))).length;
    await run({ type: "security" });
    expect((gh.createReview.mock.calls[0] as any[])[3].body).toMatch(/Not run[^\n]*dependency-audit/);
    expect(depCalls()).toBe(0);
    gh.createReview.mockClear(); h.runClaude.mockClear();
    h.files = h.all = ["src/a.ts", "package.json"];
    await run({ type: "security" });
    expect(depCalls()).toBe(1);
    expect((gh.createReview.mock.calls[0] as any[])[3].body).not.toMatch(/Not run[^\n]*dependency-audit/);
  });

  it("a limit on a skill pass does not block the rest: the fallback lock applies per job", async () => {
    h.files = h.all = ["src/a.ts", "db/migrations/1.sql"];
    h.runClaude.mockImplementation(async (_o: any, spec: any) => (spec.model === "claude-fable-5-2" ? { ok: false, reason: "limit", detail: "x" } : okOut));
    await run({ type: "security" });
    const models = calls().map((c) => c[1].model as string);
    expect(models.filter((m) => m === "claude-fable-5-2")).toHaveLength(1); // rls inherits fable, but skips it
    expect((gh.createReview.mock.calls[0] as any[])[3].body).toMatch(/fallback used/);
    // the next job starts with the default model again
    h.runClaude.mockClear();
    await run({ type: "security", id: 2 });
    expect(calls()[0]![1].model).toBe("claude-fable-5-2");
  });
});

describe("runJob: range after a passing review", () => {
  const passed = () => gh.listReviews.mockResolvedValue([{ author: "sentinel[bot]", submittedAt: "2026-01-01T00:00:00Z", body: formatMarker({ type: "code", sha: "1111111".repeat(5), base: "2222222".repeat(5), verdict: "approved" } as any) }]);
  const fullDiff = () => h.gitCalls.find((a) => a[0] === "diff" && !a.includes("--name-only") && !a.includes("--numstat"))!;

  it("with pr-only reviews only files the PR itself changes, not what a merge of the base branch brought in", async () => {
    passed();
    h.all = h.files = ["docs/from-base.md", "src/a.ts"];
    h.own = ["src/a.ts", "src/unchanged-since-review.ts"];
    await run({ prOnly: true });
    expect(fullDiff().slice(fullDiff().indexOf("--") + 1)).toContain(":(literal)src/a.ts");
    expect(fullDiff().join(" ")).not.toContain("from-base");
    expect((gh.createReview.mock.calls[0] as any[])[3].body).toContain("1 file(s) changed only through the base branch");
  });

  it("keeps the whole range when none of its files belong to the PR (never an unlimited pathspec by accident)", async () => {
    passed();
    h.own = ["src/other.ts"];
    await run({ prOnly: true });
    expect(fullDiff().some((a) => a.startsWith(":(literal)"))).toBe(false);
    expect(fullDiff()).toContain(".");
  });

  it("without pr-only the whole range is reviewed; exclude= adds globs to this review only", async () => {
    passed();
    h.own = ["src/a.ts"];
    await run({ exclude: ["docs/**/*.svg"] });
    expect(fullDiff()).toContain(".");
    expect(fullDiff()).toContain(":(exclude,glob)docs/**/*.svg");
  });
});

describe("runJob: when nothing is reviewed", () => {
  it("reports a closed PR without checking out", async () => {
    gh.getPull.mockResolvedValue({ state: "closed", headSha: HEAD, baseRef: "main", title: "", body: "" });
    await run();
    expect(said().join()).toMatch(/closed/);
    expect(h.checkoutPull).not.toHaveBeenCalled();
    expect(readdirSync(workDir)).toEqual([]);
    expect(gh.unreact).toHaveBeenCalled();
  });

  it("reports 'no new commits' without a pass; with an override the review runs again over the same range", async () => {
    gh.listReviews.mockResolvedValue([{ author: "sentinel[bot]", body: formatMarker({ type: "code", sha: HEAD, base: "b".repeat(40), verdict: "approved" }), submittedAt: "2026-01-01" }]);
    await run();
    expect(said().join()).toMatch(/no new commits/);
    expect(h.runClaude).not.toHaveBeenCalled();
    expect(readdirSync(workDir)).toEqual([]);
    await run({ effort: "high" });
    expect(h.runClaude).toHaveBeenCalled();
    expect(h.gitCalls.some((a) => a.includes(`${"b".repeat(40)}..${HEAD}`))).toBe(true);
  });

  it("rejects an unknown model alias with a clear message", async () => {
    await expect(run({ modelAlias: "does_not_exist" })).rejects.toBeInstanceOf(UserFacingError);
    expect(said().join()).toMatch(/unknown model alias/);
    expect(h.runClaude).not.toHaveBeenCalled();
  });
});

describe("runJob: size", () => {
  it("rejects more parts than allowed before the full diff is fetched, with lines and parts in the marker", async () => {
    h.numstat = "6000\t2001\tx\n"; // 8001 lines: 21 parts
    await expect(run()).rejects.toBeInstanceOf(UserFacingError);
    expect(said().at(-1)).toMatch(/too large: 8001 changed lines need 21 parts of at most 400/);
    expect(said().at(-1)!.endsWith(`<!-- sentinel:error=too_big;type=code;sha=${HEAD};lines=8001;parts=21 -->`)).toBe(true);
    expect(h.gitCalls.some((a) => a[0] === "diff" && !a.includes("--name-only") && !a.includes("--numstat"))).toBe(false);
    expect(h.runClaude).not.toHaveBeenCalled();
  });

  it("checks maxParts against the real number of parts when whole files need more than ceil(N/400)", async () => {
    setPatch([["src/a.ts", 250], ["src/b.ts", 250], ["src/c.ts", 250]]); // 750 lines: ceil = 2, but 3 single-hunk files need 3 parts
    await expect(run({ parts: 2 })).rejects.toBeInstanceOf(UserFacingError);
    expect(said().at(-1)).toMatch(/need 3 parts/);
    expect(said().at(-1)).toContain("lines=750;parts=3 -->");
    expect(h.runClaude).not.toHaveBeenCalled();
  });

  it("measures with numstat and the same exclusions as the diff", async () => {
    await run();
    const n = h.gitCalls.find((a) => a.includes("--numstat"))!;
    expect(n.some((x) => x.startsWith(":(exclude,glob)"))).toBe(true);
  });

  it("stays fast with tens of thousands of files (no quadratic filter)", async () => {
    h.all = Array.from({ length: 50_000 }, (_, i) => `gen/f${i}.ts`);
    h.files = h.all.slice(0, 10);
    const t0 = Date.now();
    await run();
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("translates an oversized diff (maxBuffer) into a user message", async () => {
    h.diffError = Object.assign(new Error("maxBuffer length exceeded"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
    await expect(run()).rejects.toBeInstanceOf(UserFacingError);
    expect(said().join()).toMatch(/too large/);
  });
});

describe("runJob: error and skip markers (S2)", () => {
  const lastSaid = () => said().at(-1)!;
  const mk = (e: string, extra = "") => `<!-- sentinel:error=${e};type=code;sha=${HEAD}${extra} -->`;
  it("ends a timeout with error=timeout", async () => {
    h.gitDelayMs = 40;
    await expect(run({}, { agents: { ...agents, limits: { ...agents.limits, setupTimeoutMs: 50 } } })).rejects.toThrow();
    expect(lastSaid()).toMatch(/^Sentinel: .*timeout/);
    expect(lastSaid().endsWith(mk("timeout"))).toBe(true);
  });
  it("maps PassError limit, refusal and other", async () => {
    for (const [reason, code] of [["limit", "limit"], ["refusal", "refusal"], ["other", "invalid"]] as const) {
      gh.comment.mockClear();
      h.runClaude.mockImplementation(async () => ({ ok: false, reason, detail: "x" }));
      await expect(run()).rejects.toThrow();
      expect(lastSaid().endsWith(mk(code))).toBe(true);
    }
  });
  it("ends an unexpected error with error=internal", async () => {
    h.runClaude.mockRejectedValue(new Error("boom"));
    await expect(run()).rejects.toThrow();
    expect(lastSaid().endsWith(mk("internal"))).toBe(true);
  });
  it("ends an unknown model alias with error=invalid", async () => {
    await expect(run({ modelAlias: "nope" })).rejects.toThrow();
    expect(lastSaid().endsWith(mk("invalid"))).toBe(true);
  });
  it("ends a closed PR with error=closed", async () => {
    gh.getPull.mockResolvedValue({ state: "closed", headSha: HEAD, baseRef: "main", title: "", body: "" });
    await run();
    expect(lastSaid().endsWith(mk("closed"))).toBe(true);
  });
  it("ends an oversized diff (bytes) with error=too_big and the lines and parts that are known by then", async () => {
    h.diffError = Object.assign(new Error("maxBuffer length exceeded"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
    await expect(run()).rejects.toThrow();
    expect(lastSaid().endsWith(mk("too_big", ";lines=2;parts=1"))).toBe(true); // the default patch changes 2 lines
  });
  it("sends the plain text without a marker when the head is not known yet", async () => {
    gh.getPull.mockRejectedValue(new Error("down"));
    await expect(run()).rejects.toThrow();
    expect(lastSaid()).toMatch(/^Sentinel: /);
    expect(lastSaid()).not.toContain("<!--");
  });
  it("ends 'no new commits' with skip=no-new-commits", async () => {
    gh.listReviews.mockResolvedValue([{ author: "sentinel[bot]", body: formatMarker({ type: "code", sha: HEAD, base: "b".repeat(40), verdict: "approved" }), submittedAt: "2026-01-01" }]);
    await run();
    expect(lastSaid()).toMatch(/no new commits/);
    expect(lastSaid().endsWith(`<!-- sentinel:skip=no-new-commits;type=code;sha=${HEAD} -->`)).toBe(true);
  });
});

describe("runJob: review in parts (S7)", () => {
  const seenCtx: { call: number; diff: string; files: string; meta: any; parts?: any }[] = [];
  const three = (): [string, number][] => [["src/a.ts", 300], ["src/b.ts", 300], ["src/c.ts", 300]];
  beforeEach(() => {
    seenCtx.length = 0;
    h.runClaude.mockImplementation(async (_o: any, _spec: any, cwd: string) => {
      const c = join(cwd, "context");
      const rd = (f: string) => { try { return readFileSync(join(c, f), "utf8"); } catch { return ""; } };
      seenCtx.push({ call: seenCtx.length, diff: rd("diff.patch"), files: rd("files.txt"), meta: JSON.parse(rd("meta.json")), parts: rd("parts.json") ? JSON.parse(rd("parts.json")) : undefined });
      return { ok: true, output: { summary: `S${seenCtx.length}`, findings: [], questions: [], limitations: [] } };
    });
  });
  const body = () => (gh.createReview.mock.calls[0] as any[])[3].body as string;
  const seq = { ...agents, limits: { ...agents.limits, partConcurrency: 1 } }; // deterministic call order

  it("reviews 900 lines in 3 parts: own diff per part, all files in files.txt, range checks once, then integration", async () => {
    setPatch(three());
    await run({}, { agents: seq });
    // 3 x (base + design-drift) + integration (no range checks in a code review)
    expect(calls()).toHaveLength(7);
    const parts = seenCtx.slice(0, 6);
    for (const [i, f] of ["src/a.ts", "src/b.ts", "src/c.ts"].entries()) {
      for (const c of parts.slice(i * 2, i * 2 + 2)) {
        expect(c.diff).toContain(`+++ b/${f}`);
        expect(c.diff.match(/^\+\+\+ /gm)).toHaveLength(1);
        expect(c.meta.part).toMatchObject({ number: i + 1, of: 3 });
      }
    }
    for (const c of seenCtx) expect(c.files).toBe("src/a.ts\nsrc/b.ts\nsrc/c.ts\n");
    expect(seenCtx[6]!.parts.parts).toHaveLength(3);
    expect(seenCtx[6]!.parts.parts[0].summary).toContain("S1");
    expect(seenCtx[6]!.parts.note).toMatch(/UNTRUSTED/);
    expect(calls().map((c) => c[3] as string).every((s) => s.includes("UNTRUSTED input"))).toBe(true);
    expect(calls()[6]![3]).toContain("INTEGRATION pass");
  });

  it("runs the secrets and dependency checks once over the whole change, in a security review only", async () => {
    setPatch(three());
    await run({ type: "security" }, { agents: seq });
    const secrets = skills.find((s) => s.name === "secrets-detection")!;
    const i = calls().findIndex((c) => (c[3] as string).includes(secrets.body.slice(0, 80)));
    expect(i).toBeGreaterThan(-1);
    expect(seenCtx[i]!.diff.match(/^\+\+\+ /gm)).toHaveLength(3);
    expect(calls().filter((c) => (c[3] as string).includes(secrets.body.slice(0, 80)))).toHaveLength(1);
  });

  it("reviews parts side by side, at most partConcurrency at a time, each in its own workspace, and merges in part order", async () => {
    setPatch(three());
    let running = 0, peak = 0;
    const cwds = new Set<string>();
    h.runClaude.mockImplementation(async (_o: any, _s: any, cwd: string) => {
      const diff = readFileSync(join(cwd, "context", "diff.patch"), "utf8");
      cwds.add(cwd);
      running++; peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 20));
      running--;
      const f = /\+\+\+ b\/(\S+)/.exec(diff)?.[1] ?? "whole";
      return { ok: true, output: { summary: f, findings: [], questions: [], limitations: [] } };
    });
    await run({}, { agents: { ...agents, limits: { ...agents.limits, partConcurrency: 2 } } });
    expect(peak).toBe(2);
    expect(cwds.size).toBeGreaterThanOrEqual(3); // one workspace per part (and the integration pass in ws/)
    expect(parseMarker(body())).toMatchObject({ counts: { parts: 3 } });
  });

  it("stops starting parts after a fatal error and does not leave the job directory behind", async () => {
    setPatch(three());
    h.runClaude.mockImplementation(async () => { throw new Error("boom"); });
    await expect(run({}, { agents: seq })).rejects.toThrow("boom");
    expect(calls()).toHaveLength(1); // concurrency 1: the other parts never started
    expect(readdirSync(workDir)).toEqual([]);
  });

  it("says it at the top, shows parts in the footer and parts=K in the marker", async () => {
    setPatch(three());
    await run();
    expect(body().indexOf("900 lines in 3 files")).toBeGreaterThan(0);
    expect(body().indexOf("was reviewed in 3 parts")).toBeLessThan(body().indexOf("S1"));
    expect(body()).toMatch(/<sub>[^\n]*parts: 3/);
    expect(parseMarker(body())).toMatchObject({ verdict: "approved", counts: { parts: 3 } });
  });

  it("runs a path-bound skill only for the part whose files match", async () => {
    setPatch([["db/migrations/1.sql", 300], ["src/a.ts", 300], ["src/b.ts", 300]]);
    await run({ type: "security" });
    // 3 base + rls once + secrets-detection once + integration
    expect(calls()).toHaveLength(6);
    const rls = skills.find((s) => s.name === "rls-isolation-reviewer")!;
    expect(calls().filter((c) => (c[3] as string).includes(rls.body.slice(0, 80)))).toHaveLength(1);
  });

  it("turns a part that runs out of time into a limitation, keeps the rest and reports incomplete", async () => {
    setPatch(three());
    let n = 0;
    h.runClaude.mockImplementation(async () => { if (++n === 3) throw new TimeoutError("t"); return okOut; }); // 2nd part: base ok? call 3 = base of part 2
    await run({}, { agents: seq });
    expect(body()).toMatch(/part 2 not reviewed: timeout/);
    expect(parseMarker(body())).toMatchObject({ verdict: "incomplete" });
    expect(calls().length).toBeGreaterThan(5); // part 3, range checks and integration still ran
  });

  it("gives every block its own deadline", async () => {
    setPatch(three());
    const lim = { ...agents, limits: { ...agents.limits, partTimeoutMs: 50_000, rangeTimeoutMs: 20_000, partConcurrency: 1 } };
    await run({ type: "security" }, { agents: lim });
    const t = calls().map((c) => c[0].timeoutMs as number);
    const n = t.length;
    expect(t.slice(0, n - 1).filter((x) => x <= 50_000 && x > 40_000).length).toBeGreaterThanOrEqual(3); // parts
    expect(t[n - 1]).toBeLessThanOrEqual(50_000); expect(t[n - 1]).toBeGreaterThan(40_000); // integration comes last
    expect(t.some((x) => x <= 20_000 && x > 10_000)).toBe(true); // range
  });

  it("refuses a part above maxDiffBytes", async () => {
    setPatch(three());
    const lim = { ...agents, limits: { ...agents.limits, maxDiffBytes: 100 } };
    await expect(run({}, { agents: lim })).rejects.toBeInstanceOf(UserFacingError);
    expect(said().at(-1)).toMatch(/KB in one part/);
    expect(h.runClaude).not.toHaveBeenCalled();
  });

  it("posts a start marker with parts and budget before the parts run, and none when the review ends before planning", async () => {
    setPatch(Array.from({ length: 21 }, (_, i) => [`src/f${String(i).padStart(2, "0")}.ts`, 400] as [string, number]));
    await run({ parts: 24 });
    const start = said().find((t) => t.includes("sentinel:start=1"))!;
    expect(start.endsWith(`<!-- sentinel:start=1;type=code;sha=${HEAD};parts=21;budget=${5 + 8 * 12} -->`)).toBe(true); // code: no range checks, 7 rounds + integration
    setPatch(Array.from({ length: 21 }, (_, i) => [`src/f${String(i).padStart(2, "0")}.ts`, 400] as [string, number]));
    gh.comment.mockClear();
    await expect(run()).rejects.toBeInstanceOf(UserFacingError); // too_big: refused before planning
    expect(said().some((t) => t.includes("sentinel:start="))).toBe(false);
  });

  it("allows a change of more than 24 parts with the parts override (no hard maximum)", async () => {
    setPatch(Array.from({ length: 30 }, (_, i) => [`src/f${String(i).padStart(2, "0")}.ts`, 400] as [string, number]));
    await run({ parts: 30 });
    expect(parseMarker(body())).toMatchObject({ counts: { parts: 30 } });
    expect(said().some((t) => t.includes(";parts=30;budget="))).toBe(true);
  });

  it("allows a larger change with the parts override and keeps the default without it", async () => {
    setPatch(Array.from({ length: 21 }, (_, i) => [`src/f${String(i).padStart(2, "0")}.ts`, 400] as [string, number]));
    await expect(run()).rejects.toBeInstanceOf(UserFacingError); // 21 parts > maxParts 20
    h.runClaude.mockClear();
    await run({ parts: 24 });
    expect(parseMarker(body())).toMatchObject({ counts: { parts: 21 } });
  });

  it("does not split a change of 400 lines or less", async () => {
    setPatch([["src/a.ts", 400]]);
    await run();
    expect(parseMarker(body())).toMatchObject({ counts: { parts: 1 } });
    expect(body()).not.toContain("was reviewed in");
    expect(calls()).toHaveLength(2);
  });
});

describe("runJob: setup limit and review details (review S1-S7)", () => {
  it("gives git the setup deadline, so no call can run past it", async () => {
    const t0 = Date.now();
    await run();
    expect(h.gits).toHaveLength(1);
    expect(h.gits[0]!.deadline).toBeGreaterThanOrEqual(t0 + agents.limits.setupTimeoutMs);
    expect(h.gits[0]!.deadline).toBeLessThanOrEqual(Date.now() + agents.limits.setupTimeoutMs);
  });
  it("reports the head to the store as soon as it is known", async () => {
    const onHead = vi.fn();
    await run({}, { onHead });
    expect(onHead).toHaveBeenCalledWith(1, HEAD);
  });
  it("gives a part over maxDiffBytes the lines and parts in the marker", async () => {
    const lim = { ...agents, limits: { ...agents.limits, maxDiffBytes: 100 } };
    setPatch([["src/a.ts", 300], ["src/b.ts", 300], ["src/c.ts", 300]]);
    await expect(run({}, { agents: lim })).rejects.toThrow();
    expect(said().at(-1)!.endsWith(`<!-- sentinel:error=too_big;type=code;sha=${HEAD};lines=900;parts=3 -->`)).toBe(true);
  });
  it("gives the integration pass only the diff of the files that are in more than one part", async () => {
    const big = Array.from({ length: 4 }, (_, i) => `@@ -${i * 100 + 1} +${i * 100 + 1} @@\n${"+x\n".repeat(150)}`).join("");
    h.patch = `diff --git a/big.ts b/big.ts\n--- a/big.ts\n+++ b/big.ts\n${big}diff --git a/small.ts b/small.ts\n--- a/small.ts\n+++ b/small.ts\n@@ -1 +1 @@\n${"+y\n".repeat(300)}`;
    h.files = h.all = ["big.ts", "small.ts"];
    const seen: string[][] = [];
    h.runClaude.mockImplementation(async (_o: any, _s: any, cwd: string, system: string) => {
      if (system.includes("INTEGRATION pass")) seen.push([readFileSync(join(cwd, "context/diff.patch"), "utf8"), readFileSync(join(cwd, "context/parts.json"), "utf8")]);
      return okOut;
    });
    await run();
    expect(seen).toHaveLength(1);
    expect(seen[0]![0]).toContain("+++ b/big.ts");
    expect(seen[0]![0]).not.toContain("small.ts");
    expect(JSON.parse(seen[0]![1]!).files_in_more_than_one_part).toEqual(["big.ts"]);
  });
});

describe("runJob: errors and cleanup", () => {
  it("reports an unexpected error, cleans up the work directory and removes the reaction", async () => {
    h.runClaude.mockRejectedValue(new Error("boom"));
    await expect(run()).rejects.toThrow("boom");
    expect(said().join()).toMatch(/something went wrong/);
    expect(readdirSync(workDir)).toEqual([]);
    expect(gh.unreact).toHaveBeenCalledWith(1, "o/r", "issue", 9, 77);
    expect(gh.createReview).not.toHaveBeenCalled();
  });


  it("reports a reached usage limit without fallback as a limit", async () => {
    h.runClaude.mockImplementation(async () => ({ ok: false, reason: "limit", detail: "x" }));
    await expect(run()).rejects.toThrow();
    expect(said().join()).toMatch(/usage limit/);
  });

  it("counts the time of checkout and context towards the setup time limit", async () => {
    const slow = { ...agents, limits: { ...agents.limits, setupTimeoutMs: 50 } };
    h.gitDelayMs = 40;
    await expect(run({}, { agents: slow })).rejects.toBeInstanceOf(TimeoutError);
    expect(h.runClaude).not.toHaveBeenCalled();
    expect(said().join()).toMatch(/timeout/);
  });

  it("also reports an error when creating the work directory and removes the reaction", async () => {
    await expect(run({}, { workDir: join(workDir, "does-not-exist") })).rejects.toThrow();
    expect(said().join()).toMatch(/something went wrong/);
    expect(gh.unreact).toHaveBeenCalled();
  });
});
