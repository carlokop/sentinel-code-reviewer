import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ReviewType } from "../types.js";
import { globMatch } from "./glob.js";
import { isEffort, resolveRef, splitFrontmatter, type AgentConfig, type ModelRef } from "./agents.js";

export interface Skill {
  name: string;
  description: string;
  types: ReviewType[];
  model?: string; // full ID
  effort?: ModelRef["effort"];
  fallback?: ModelRef;
  paths?: string[]; // run only when the change touches a matching file
  body: string;
}

/** A skill without `paths` always runs; otherwise only if any changed file matches one of the globs. */
export function skillApplies(skill: Pick<Skill, "paths">, changedFiles: string[]): boolean {
  if (!skill.paths?.length) return true;
  return changedFiles.some((f) => skill.paths!.some((g) => globMatch(f, g)));
}

export function parseSkill(text: string, models: Record<string, string>, dir: string): Skill {
  const { data, body } = splitFrontmatter(text);
  const where = `skill ${dir}`;
  if (typeof data.name !== "string" || !data.name) throw new Error(`${where}: 'name' ontbreekt`);
  if (typeof data.description !== "string") throw new Error(`${where}: 'description' ontbreekt`);
  const types = data.types;
  if (!Array.isArray(types) || !types.length || types.some((x) => x !== "code" && x !== "security"))
    throw new Error(`${where}: 'types' moet een lijst van code en/of security zijn`);
  const skill: Skill = { name: data.name, description: data.description, types: types as ReviewType[], body: body.trim() };
  if (data.model !== undefined) {
    const id = typeof data.model === "string" && Object.hasOwn(models, data.model) ? models[data.model] : undefined;
    if (!id) throw new Error(`${where}: onbekend model-alias '${data.model}'`);
    skill.model = id;
  }
  if (data.effort !== undefined) {
    if (!isEffort(data.effort)) throw new Error(`${where}: ongeldige effort '${data.effort}'`);
    skill.effort = data.effort;
  }
  if (data.paths !== undefined) {
    if (!Array.isArray(data.paths) || !data.paths.length || data.paths.some((p) => typeof p !== "string"))
      throw new Error(`${where}: 'paths' moet een lijst met glob-patronen zijn`);
    skill.paths = data.paths as string[];
  }
  if (data.fallback !== undefined) skill.fallback = resolveRef(data.fallback, models, `${where}.fallback`);
  return skill;
}

/** Loads every skills/<name>/SKILL.md. Invalid skills are a startup error, not silently skipped. */
export function loadSkills(dir: string, cfg: AgentConfig): Skill[] {
  if (!existsSync(dir)) return [];
  const skills: Skill[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    let isDir = false;
    try { isDir = statSync(join(dir, entry.name)).isDirectory(); } catch { /* kapotte symlink */ }
    if (!isDir) continue;
    const file = join(dir, entry.name, "SKILL.md");
    if (!existsSync(file)) throw new Error(`skill ${entry.name}: SKILL.md ontbreekt (typfout in de bestandsnaam?)`);
    skills.push(parseSkill(readFileSync(file, "utf8"), cfg.models, entry.name));
  }
  const names = new Set<string>();
  for (const s of skills) {
    if (names.has(s.name)) throw new Error(`dubbele skill-naam '${s.name}'`);
    names.add(s.name);
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}
