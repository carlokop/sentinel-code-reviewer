import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadAgents } from "../src/config/agents.js";
import { loadSkills } from "../src/config/skills.js";
import { formatMarker, parseMarker } from "../src/review/marker.js";

// De buitenwereld is nep: git (een scriptbare Git-klasse), de Claude-CLI en GitHub. De orkestratie in job.ts is echt.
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
      throw new Error("onbekend git-commando in test: " + args.join(" "));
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

describe("runJob: een gewone review", () => {
  it("plaatst één review met een marker, draait basis- en skillpasses en ruimt alles op", async () => {
    await run();
    expect(gh.createReview).toHaveBeenCalledTimes(1);
    const review = (gh.createReview.mock.calls[0] as any[])[3];
    expect(review.commitId).toBe(HEAD);
    expect(parseMarker(review.body)).toMatchObject({ type: "code", sha: HEAD, verdict: "approved" });
    expect(calls()).toHaveLength(3); // basis + secrets-detectie + design-drift (dependency-audit: geen manifest)
    expect(readdirSync(workDir)).toEqual([]);
    expect(gh.unreact).toHaveBeenCalledWith(1, "o/r", "issue", 9, 77);
  });

  it("geeft Claude alleen ws/ als werkmap; HOME van Claude en van git liggen daarbuiten", async () => {
    await run();
    const [opts, , cwd] = calls()[0]!;
    expect(cwd.endsWith("/ws")).toBe(true);
    expect(opts.homeDir.startsWith(cwd + "/")).toBe(false);
    expect(opts.homeDir.startsWith(cwd)).toBe(false);
    expect(h.gitHomes[0]).toBeDefined();
    expect(String(h.gitHomes[0]).startsWith(cwd)).toBe(false);
  });

  it("geeft elke pass de juiste systeemprompt: de basis het type, een skill alleen zijn eigen tekst", async () => {
    await run();
    const systems = calls().map((c) => c[3] as string);
    const base = systems[0]!;
    expect(base).toContain(agents.instructions);
    expect(base).toContain("CODE-PROMPT");
    expect(base).toContain("ONBETROUWBARE invoer");
    const secrets = skills.find((s) => s.name === "secrets-detectie")!;
    const skillSystem = systems.find((s) => s.includes(secrets.body.slice(0, 80)))!;
    expect(skillSystem).not.toContain("CODE-PROMPT");
    expect(skillSystem).toContain("ONBETROUWBARE invoer");
  });

  it("meldt een skill die niet draaide omdat geen bestand bij zijn paden past, en draait hem wel als er een manifest wijzigt", async () => {
    await run();
    expect((gh.createReview.mock.calls[0] as any[])[3].body).toMatch(/Niet gedraaid[^\n]*dependency-audit/);
    gh.createReview.mockClear(); h.runClaude.mockClear();
    h.files = h.all = ["src/a.ts", "package.json"];
    await run();
    expect(calls()).toHaveLength(4);
    expect((gh.createReview.mock.calls[0] as any[])[3].body).not.toMatch(/Niet gedraaid[^\n]*dependency-audit/);
  });

  it("blokkeert een skill-pass met een limiet niet voor de rest: de fallback-lock geldt per job", async () => {
    h.files = h.all = ["src/a.ts", "db/migrations/1.sql"];
    h.runClaude.mockImplementation(async (_o: any, spec: any) => (spec.model === "claude-fable-5-2" ? { ok: false, reason: "limit", detail: "x" } : okOut));
    await run({ type: "security" });
    const models = calls().map((c) => c[1].model as string);
    expect(models.filter((m) => m === "claude-fable-5-2")).toHaveLength(1); // rls erft fable, maar slaat het over
    expect((gh.createReview.mock.calls[0] as any[])[3].body).toMatch(/fallback gebruikt/);
    // een volgende job begint weer met het standaardmodel
    h.runClaude.mockClear();
    await run({ type: "security", id: 2 });
    expect(calls()[0]![1].model).toBe("claude-fable-5-2");
  });
});

describe("runJob: wanneer er niet gereviewd wordt", () => {
  it("meldt een gesloten PR zonder te checken uit", async () => {
    gh.getPull.mockResolvedValue({ state: "closed", headSha: HEAD, baseRef: "main", title: "", body: "" });
    await run();
    expect(said().join()).toMatch(/gesloten/);
    expect(h.checkoutPull).not.toHaveBeenCalled();
    expect(readdirSync(workDir)).toEqual([]);
    expect(gh.unreact).toHaveBeenCalled();
  });

  it("meldt 'geen nieuwe commits' zonder pass; met een override draait de review opnieuw over hetzelfde bereik", async () => {
    gh.listReviews.mockResolvedValue([{ author: "sentinel[bot]", body: formatMarker({ type: "code", sha: HEAD, base: "b".repeat(40), verdict: "approved" }), submittedAt: "2026-01-01" }]);
    await run();
    expect(said().join()).toMatch(/geen nieuwe commits/);
    expect(h.runClaude).not.toHaveBeenCalled();
    expect(readdirSync(workDir)).toEqual([]);
    await run({ effort: "high" });
    expect(h.runClaude).toHaveBeenCalled();
    expect(h.gitCalls.some((a) => a.includes(`${"b".repeat(40)}..${HEAD}`))).toBe(true);
  });

  it("weigert een onbekend model-alias met een duidelijke melding", async () => {
    await expect(run({ modelAlias: "bestaat_niet" })).rejects.toBeInstanceOf(UserFacingError);
    expect(said().join()).toMatch(/onbekend model-alias/);
    expect(h.runClaude).not.toHaveBeenCalled();
  });
});

describe("runJob: grootte", () => {
  it("weigert te veel bestanden vóórdat de volledige diff wordt opgehaald", async () => {
    h.files = h.all = Array.from({ length: agents.limits.maxFiles + 1 }, (_, i) => `f${i}.ts`);
    await expect(run()).rejects.toBeInstanceOf(UserFacingError);
    expect(said().join()).toMatch(/te groot/);
    expect(h.gitCalls.some((a) => a[0] === "diff" && !a.includes("--name-only"))).toBe(false);
    expect(h.runClaude).not.toHaveBeenCalled();
  });

  it("blijft snel bij tienduizenden bestanden (geen kwadratisch filter)", async () => {
    h.all = Array.from({ length: 50_000 }, (_, i) => `gen/f${i}.ts`);
    h.files = h.all.slice(0, 10);
    const t0 = Date.now();
    await run();
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("vertaalt een te grote diff (maxBuffer) naar een gebruikersmelding", async () => {
    h.diffError = Object.assign(new Error("maxBuffer length exceeded"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
    await expect(run()).rejects.toBeInstanceOf(UserFacingError);
    expect(said().join()).toMatch(/te groot/);
  });
});

describe("runJob: fouten en opruimen", () => {
  it("meldt een onverwachte fout, ruimt de werkmap op en haalt de reactie weg", async () => {
    h.runClaude.mockRejectedValue(new Error("boom"));
    await expect(run()).rejects.toThrow("boom");
    expect(said().join()).toMatch(/er ging iets mis/);
    expect(readdirSync(workDir)).toEqual([]);
    expect(gh.unreact).toHaveBeenCalledWith(1, "o/r", "issue", 9, 77);
    expect(gh.createReview).not.toHaveBeenCalled();
  });

  it("meldt een timeout van Claude", async () => {
    h.runClaude.mockRejectedValue(new TimeoutError("timeout"));
    await expect(run()).rejects.toBeInstanceOf(TimeoutError);
    expect(said().join()).toMatch(/timeout/);
  });

  it("meldt een bereikte gebruikslimiet zonder fallback als limiet", async () => {
    h.runClaude.mockImplementation(async () => ({ ok: false, reason: "limit", detail: "x" }));
    await expect(run()).rejects.toThrow();
    expect(said().join()).toMatch(/gebruikslimiet/);
  });

  it("telt de tijd van checkout en context mee in de tijdslimiet van de job", async () => {
    const slow = { ...agents, limits: { ...agents.limits, jobTimeoutMs: 50 } };
    h.gitDelayMs = 40;
    await expect(run({}, { agents: slow })).rejects.toBeInstanceOf(TimeoutError);
    expect(h.runClaude).not.toHaveBeenCalled();
    expect(said().join()).toMatch(/timeout/);
  });

  it("meldt ook een fout bij het aanmaken van de werkmap en haalt de reactie weg", async () => {
    await expect(run({}, { workDir: join(workDir, "bestaat-niet") })).rejects.toThrow();
    expect(said().join()).toMatch(/er ging iets mis/);
    expect(gh.unreact).toHaveBeenCalled();
  });
});
