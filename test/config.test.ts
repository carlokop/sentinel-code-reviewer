import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAgents } from "../src/config/agents.js";
import { parseSkill } from "../src/config/skills.js";

const real = parseAgents(readFileSync("config/AGENTS.md", "utf8"));

describe("AGENTS.md", () => {
  it("resolves the shipped config as specified", () => {
    expect(real.types.code).toEqual({ model: "claude-opus-5-5", effort: "medium" });
    expect(real.types.security).toEqual({ model: "claude-fable-5-2", effort: "medium", fallback: { model: "claude-opus-5-5", effort: "high" } });
    expect(real.instructions).toMatch(/Sentinel/);
    expect(real.instructions).not.toMatch(/^---/);
  });
  it("tells the model where the norm comes from and how to name paths", () => {
    expect(real.instructions).toMatch(/context\/norm\//);
    expect(real.instructions).toMatch(/without `repo\/`/);
    expect(real.instructions).toMatch(/intermediate commit/);
  });
  it("rejects unknown aliases and bad efforts", () => {
    const t = (x: string) => `---\nmodels: {a: m1}\ntypes:\n  code: {model: ${x}, effort: medium}\n  security: {model: a, effort: medium}\n---\nbody`;
    expect(() => parseAgents(t("a"))).not.toThrow();
    expect(() => parseAgents(t("zz"))).toThrow(/alias/);
    expect(() => parseAgents(t("a").replace("effort: medium}\n  sec", "effort: turbo}\n  sec"))).toThrow(/effort/);
    expect(() => parseAgents("no frontmatter")).toThrow();
  });
});

describe("skills", () => {
  const md = (fm: string) => `---\n${fm}\n---\nDo X.`;
  it("inherits nothing explicitly and resolves model aliases", () => {
    const s = parseSkill(md("name: sql\ndescription: d\ntypes: [security]\nmodel: sonnet_55\neffort: high"), real.models, "sql");
    expect(s).toMatchObject({ name: "sql", types: ["security"], model: "claude-sonnet-5-5", effort: "high", body: "Do X." });
    expect(parseSkill(md("name: a\ndescription: d\ntypes: [code]"), real.models, "a").model).toBeUndefined();
  });
  it("rejects invalid skills", () => {
    for (const fm of ["description: d\ntypes: [code]", "name: a\ndescription: d\ntypes: []", "name: a\ndescription: d\ntypes: [other]",
      "name: a\ndescription: d\ntypes: [code]\nmodel: nope", "name: a\ndescription: d\ntypes: [code]\neffort: turbo"])
      expect(() => parseSkill(md(fm), real.models, "x")).toThrow();
  });
});

import { loadSkills, skillApplies } from "../src/config/skills.js";
import { planPass } from "../src/claude/fallback.js";

describe("shipped skills", () => {
  const skills = loadSkills("config/skills", real);
  const byName = Object.fromEntries(skills.map((s) => [s.name, s]));
  it("loads all four with the intended type, model and effort", () => {
    expect(Object.keys(byName).sort()).toEqual(["dependency-audit", "design-drift", "rls-isolation-reviewer", "secrets-detection"]);
    const sonnetFallback = { model: "claude-opus-5-5", effort: "medium" };
    expect(byName["secrets-detection"]).toMatchObject({ types: ["code", "security"], model: "claude-sonnet-5-5", effort: "medium", fallback: sonnetFallback });
    expect(byName["dependency-audit"]).toMatchObject({ types: ["code", "security"], model: "claude-sonnet-5-5", effort: "medium", fallback: sonnetFallback });
    expect(byName["rls-isolation-reviewer"]).toMatchObject({ types: ["security"] });
    expect(byName["rls-isolation-reviewer"]!.model).toBeUndefined(); // inherits the security default
    expect(byName["design-drift"]).toMatchObject({ types: ["code"] });
    for (const s of skills) expect(s.body.length).toBeGreaterThan(200);
  });
  it("runs secrets and dependency checks in both review types", () => {
    const names = (t: "code" | "security") => skills.filter((s) => s.types.includes(t)).map((s) => s.name).sort();
    expect(names("code")).toEqual(["dependency-audit", "design-drift", "secrets-detection"]);
    expect(names("security")).toEqual(["dependency-audit", "rls-isolation-reviewer", "secrets-detection"]);
  });
  it("lets a pinned skill fall back to another model on a limit", () => {
    for (const n of ["secrets-detection", "dependency-audit"]) {
      const plan = planPass(real.types.code, byName[n]!, {});
      expect(plan.primary.model).toBe("claude-sonnet-5-5");
      expect(plan.fallback).toEqual({ model: "claude-opus-5-5", effort: "medium" });
    }
  });
  it("runs rls on the code that sets the tenant context, not only on SQL", () => {
    const rls = byName["rls-isolation-reviewer"]!;
    for (const f of ["src/tenant/TenantContext.ts", "src/http/tenant-middleware.ts", "src/db/interceptors/rls.interceptor.ts", "src/jobs/export.ts", "Data/AppDbContext.cs"])
      expect(skillApplies(rls, [f]), f).toBe(true);
    expect(skillApplies(rls, ["src/components/Button.tsx"])).toBe(false);
  });
  it("runs path-gated skills only when the change matches", () => {
    expect(skillApplies(byName["dependency-audit"]!, ["src/a.ts"])).toBe(false);
    expect(skillApplies(byName["dependency-audit"]!, ["src/a.ts", "web/package-lock.json"])).toBe(true);
    expect(skillApplies(byName["dependency-audit"]!, ["package.json"])).toBe(true);
    expect(skillApplies(byName["rls-isolation-reviewer"]!, ["db/migrations/001_init.sql"])).toBe(true);
    expect(skillApplies(byName["rls-isolation-reviewer"]!, ["src/a.ts", "README.md"])).toBe(false);
    expect(skillApplies(byName["secrets-detection"]!, ["anything"])).toBe(true); // no paths = always
  });
  it("rejects bad paths", () => {
    expect(() => parseSkill("---\nname: a\ndescription: d\ntypes: [code]\npaths: []\n---\nx", real.models, "a")).toThrow(/paths/);
    expect(() => parseSkill("---\nname: a\ndescription: d\ntypes: [code]\npaths: 3\n---\nx", real.models, "a")).toThrow(/paths/);
  });
});

describe("config validation", () => {
  const withLimits = (limits: string) => `---\nmodels: {a: m1}\ntypes:\n  code: {model: a, effort: medium}\n  security: {model: a, effort: medium}\nlimits:\n${limits}\n---\nbody`;
  it("accepts valid limits and keeps the defaults for what is not set", () => {
    const c = parseAgents(withLimits("  maxParts: 4"));
    expect(c.limits.maxParts).toBe(4);
    expect(c.limits.maxDiffBytes).toBeGreaterThan(0);
  });
  it("has the defaults of the review in parts", () => {
    const { limits: l } = parseAgents(withLimits("  maxInlineComments: 5"));
    expect([l.partLines, l.minPartLines, l.maxParts, l.partTimeoutMs, l.rangeTimeoutMs, l.setupTimeoutMs]).toEqual([400, 200, 10, 720_000, 600_000, 300_000]);
    expect(l.partConcurrency).toBe(3);
  });
  it("refuses limits that can exceed the 180 minutes of the caller, and maxParts above the override maximum of 24", () => {
    expect(() => parseAgents(withLimits("  partTimeoutMs: 1500000"))).toThrow(/180 minutes/);
    expect(() => parseAgents(withLimits("  setupTimeoutMs: 5000000"))).toThrow(/180 minutes/);
    expect(() => parseAgents(withLimits("  maxParts: 25"))).toThrow(/maxParts/);
    expect(() => parseAgents(withLimits("  maxParts: 24"))).not.toThrow();
    expect(() => parseAgents(withLimits("  partTimeoutMs: 700000"))).not.toThrow();
    expect(() => parseAgents(withLimits("  partConcurrency: 1"))).toThrow(/180 minutes/); // 25 rounds of 12 minutes
    expect(() => parseAgents(withLimits("  partConcurrency: 0"))).toThrow(/positive integer/);
  });
  it("no longer knows maxFiles and jobTimeoutMs, and refuses a minimum above half the part size", () => {
    expect(() => parseAgents(withLimits("  maxFiles: 10"))).toThrow(/maxFiles is unknown/);
    expect(() => parseAgents(withLimits("  jobTimeoutMs: 900000"))).toThrow(/jobTimeoutMs is unknown/);
    expect(() => parseAgents(withLimits("  minPartLines: 201"))).toThrow(/minPartLines/);
    expect(() => parseAgents(withLimits("  partLines: 100"))).toThrow(/minPartLines/); // default minimum 200 no longer fits
  });
  it("rejects limits that would silently switch a safeguard off", () => {
    for (const l of ['  partTimeoutMs: "12m"', "  maxDiffBytes: -1", "  maxParts: 0", "  maxInlineComments: 1.5", '  excludeGlobs: "dist/**"', "  excludeGlobs: [1]", "  maxFile: 10"])
      expect(() => parseAgents(withLimits(l)), l).toThrow(/limits/);
  });
  it("rejects alias names that cannot be used or would be shadowed", () => {
    const t = (alias: string) => `---\nmodels: {${alias}: m1}\ntypes:\n  code: {model: ${alias}, effort: medium}\n  security: {model: ${alias}, effort: medium}\n---\nbody`;
    expect(() => parseAgents(t("opus_55"))).not.toThrow();
    for (const bad of ["Opus", "high", "max"]) expect(() => parseAgents(t(bad)), bad).toThrow(/alias/);
  });
  it("does not resolve a prototype property as a model alias", () => {
    expect(() => parseAgents(`---\nmodels: {a: m1}\ntypes:\n  code: {model: toString, effort: medium}\n  security: {model: a, effort: medium}\n---\nbody`)).toThrow(/alias/);
    expect(() => parseSkill("---\nname: a\ndescription: d\ntypes: [code]\nmodel: constructor\n---\nx", real.models, "a")).toThrow(/alias/);
  });
});

describe("loadSkills strictness", () => {
  const skill = (name: string) => `---\nname: ${name}\ndescription: d\ntypes: [code]\n---\nDo something.`;
  const mk = () => mkdtempSync(join(tmpdir(), "skills-"));
  it("fails on a skill directory without SKILL.md, e.g. a typo in the file name", () => {
    const d = mk();
    mkdirSync(join(d, "oops"));
    writeFileSync(join(d, "oops", "skill.md"), skill("oops"));
    expect(() => loadSkills(d, real)).toThrow(/SKILL\.md/);
  });
  it("follows a symlinked skill directory and ignores dot directories and plain files", () => {
    const d = mk(), elsewhere = mk();
    mkdirSync(join(elsewhere, "linked"));
    writeFileSync(join(elsewhere, "linked", "SKILL.md"), skill("linked"));
    symlinkSync(join(elsewhere, "linked"), join(d, "linked"));
    mkdirSync(join(d, ".git"));
    writeFileSync(join(d, "README.md"), "x");
    expect(loadSkills(d, real).map((s) => s.name)).toEqual(["linked"]);
  });
});
