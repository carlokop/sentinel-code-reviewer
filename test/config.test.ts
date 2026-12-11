import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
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
    expect(real.instructions).toMatch(/zonder `repo\/`/);
    expect(real.instructions).toMatch(/tussencommit/);
  });
  it("rejects unknown aliases and bad efforts", () => {
    const t = (x: string) => `---\nmodels: {a: m1}\ntypes:\n  code: {model: ${x}, effort: medium}\n  security: {model: a, effort: medium}\n---\nbody`;
    expect(() => parseAgents(t("a"))).not.toThrow();
    expect(() => parseAgents(t("zz"))).toThrow(/alias/);
    expect(() => parseAgents(t("a").replace("effort: medium}\n  sec", "effort: turbo}\n  sec"))).toThrow(/effort/);
    expect(() => parseAgents("geen frontmatter")).toThrow();
  });
});

describe("skills", () => {
  const md = (fm: string) => `---\n${fm}\n---\nDoe X.`;
  it("inherits nothing explicitly and resolves model aliases", () => {
    const s = parseSkill(md("name: sql\ndescription: d\ntypes: [security]\nmodel: sonnet_55\neffort: high"), real.models, "sql");
    expect(s).toMatchObject({ name: "sql", types: ["security"], model: "claude-sonnet-5-5", effort: "high", body: "Doe X." });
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
    expect(Object.keys(byName).sort()).toEqual(["dependency-audit", "design-drift", "rls-isolation-reviewer", "secrets-detectie"]);
    const sonnetFallback = { model: "claude-opus-5-5", effort: "medium" };
    expect(byName["secrets-detectie"]).toMatchObject({ types: ["code", "security"], model: "claude-sonnet-5-5", effort: "medium", fallback: sonnetFallback });
    expect(byName["dependency-audit"]).toMatchObject({ types: ["code", "security"], model: "claude-sonnet-5-5", effort: "medium", fallback: sonnetFallback });
    expect(byName["rls-isolation-reviewer"]).toMatchObject({ types: ["security"] });
    expect(byName["rls-isolation-reviewer"]!.model).toBeUndefined(); // inherits the security default
    expect(byName["design-drift"]).toMatchObject({ types: ["code"] });
    for (const s of skills) expect(s.body.length).toBeGreaterThan(200);
  });
  it("runs secrets and dependency checks in both review types", () => {
    const names = (t: "code" | "security") => skills.filter((s) => s.types.includes(t)).map((s) => s.name).sort();
    expect(names("code")).toEqual(["dependency-audit", "design-drift", "secrets-detectie"]);
    expect(names("security")).toEqual(["dependency-audit", "rls-isolation-reviewer", "secrets-detectie"]);
  });
  it("lets a pinned skill fall back to another model on a limit", () => {
    for (const n of ["secrets-detectie", "dependency-audit"]) {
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
    expect(skillApplies(byName["secrets-detectie"]!, ["anything"])).toBe(true); // no paths = always
  });
  it("rejects bad paths", () => {
    expect(() => parseSkill("---\nname: a\ndescription: d\ntypes: [code]\npaths: []\n---\nx", real.models, "a")).toThrow(/paths/);
    expect(() => parseSkill("---\nname: a\ndescription: d\ntypes: [code]\npaths: 3\n---\nx", real.models, "a")).toThrow(/paths/);
  });
});
