import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadAgents } from "../src/config/agents.js";
import { loadSkills } from "../src/config/skills.js";
import { formatMarker, parseMarker } from "../src/review/marker.js";

// The outside world is fake: git (a scriptable Git class), the Claude CLI and GitHub. The orchestration in job.ts is real.
const h = vi.hoisted(() => ({
  gitCalls: [] as string[][],
  gitHomes: [] as (string | undefined)[],
  files: ["src/a.ts"] as string[],
  all: ["src/a.ts"] as string[],
  patch: "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n",
  gitDelayMs: 0,
  diffError: null as Error | null,
  checkoutPull: vi.fn(async () => {}),
  runClaude: vi.fn(),
}));
vi.mock("../src/review/checkout.js", async (orig) => {
  const real = await orig<typeof import("../src/review/checkout.js")>();
  class FakeGit {
    constructor(readonly cwd: string, _t?: string, opts?: { home?: string }) { h.gitHomes.push(opts?.home); }
    async git(...args: string[]): Promise<string> {
      h.gitCalls.push(args);
      if (h.gitDelayMs) await new Promise((r) => setTimeout(r, h.gitDelayMs));
      if (args.includes("--is-ancestor")) return "";
      if (args.includes("merge-base")) return "0123456789abcdef\n";
      if (args.includes("--name-only")) return (args.some((a) => a.startsWith(":(exclude") ) ? h.files : h.all).join("\n") + "\n";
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
const run = (job = {}, over: Partial<Parameters<typeof runJob>[1]> = {}) =>
  runJob({ ...baseJob, ...job } as any, { gh: gh as any, agents, skills, prompts, botLogin: "sentinel[bot]", workDir, runner: { bin: "claude", oauthToken: "tok", homeDir: "" }, log: () => {}, reactionOf: () => 77, ...over });
const said = () => gh.comment.mock.calls.map((c: any[]) => String(c[3]));
const calls = () => h.runClaude.mock.calls as any[][]; // [opts, spec, cwd, system, user]

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), "job-test-"));
  h.gitCalls.length = 0; h.gitHomes.length = 0;
  Object.assign(h, { files: ["src/a.ts"], all: ["src/a.ts"], gitDelayMs: 0, diffError: null });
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
    expect(calls()).toHaveLength(3); // base + secrets-detection + design-drift (dependency-audit: no manifest)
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
    const secrets = skills.find((s) => s.name === "secrets-detection")!;
    const skillSystem = systems.find((s) => s.includes(secrets.body.slice(0, 80)))!;
    expect(skillSystem).not.toContain("CODE-PROMPT");
    expect(skillSystem).toContain("UNTRUSTED input");
  });

  it("reports a skill that did not run because no file matches its paths, and does run it when a manifest changes", async () => {
    await run();
    expect((gh.createReview.mock.calls[0] as any[])[3].body).toMatch(/Not run[^\n]*dependency-audit/);
    gh.createReview.mockClear(); h.runClaude.mockClear();
    h.files = h.all = ["src/a.ts", "package.json"];
    await run();
    expect(calls()).toHaveLength(4);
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
  it("rejects too many files before the full diff is fetched", async () => {
    h.files = h.all = Array.from({ length: agents.limits.maxFiles + 1 }, (_, i) => `f${i}.ts`);
    await expect(run()).rejects.toBeInstanceOf(UserFacingError);
    expect(said().join()).toMatch(/too large/);
    expect(h.gitCalls.some((a) => a[0] === "diff" && !a.includes("--name-only"))).toBe(false);
    expect(h.runClaude).not.toHaveBeenCalled();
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
    h.runClaude.mockRejectedValue(new TimeoutError("t"));
    await expect(run()).rejects.toThrow();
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
  it("ends an oversized diff with error=too_big", async () => {
    h.diffError = Object.assign(new Error("maxBuffer length exceeded"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
    await expect(run()).rejects.toThrow();
    expect(lastSaid().endsWith(mk("too_big"))).toBe(true);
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

describe("runJob: errors and cleanup", () => {
  it("reports an unexpected error, cleans up the work directory and removes the reaction", async () => {
    h.runClaude.mockRejectedValue(new Error("boom"));
    await expect(run()).rejects.toThrow("boom");
    expect(said().join()).toMatch(/something went wrong/);
    expect(readdirSync(workDir)).toEqual([]);
    expect(gh.unreact).toHaveBeenCalledWith(1, "o/r", "issue", 9, 77);
    expect(gh.createReview).not.toHaveBeenCalled();
  });

  it("reports a Claude timeout", async () => {
    h.runClaude.mockRejectedValue(new TimeoutError("timeout"));
    await expect(run()).rejects.toBeInstanceOf(TimeoutError);
    expect(said().join()).toMatch(/timeout/);
  });

  it("reports a reached usage limit without fallback as a limit", async () => {
    h.runClaude.mockImplementation(async () => ({ ok: false, reason: "limit", detail: "x" }));
    await expect(run()).rejects.toThrow();
    expect(said().join()).toMatch(/usage limit/);
  });

  it("counts the time of checkout and context towards the job time limit", async () => {
    const slow = { ...agents, limits: { ...agents.limits, jobTimeoutMs: 50 } };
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
