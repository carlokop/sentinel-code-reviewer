import { readFileSync } from "node:fs";
import YAML from "yaml";
import { EFFORTS, type Effort, type ReviewType } from "../types.js";

export interface ModelRef { model: string; effort: Effort }
export interface TypeConfig extends ModelRef { fallback?: ModelRef }
export interface Limits {
  maxDiffBytes: number;
  maxFiles: number;
  maxInlineComments: number;
  jobTimeoutMs: number;
  excludeGlobs: string[];
}
export interface AgentConfig {
  models: Record<string, string>; // alias -> full model ID
  types: Record<ReviewType, TypeConfig>;
  limits: Limits;
  instructions: string; // AGENTS.md body (frontmatter removed)
}

const DEFAULT_LIMITS: Limits = {
  maxDiffBytes: 1_000_000,
  maxFiles: 300,
  maxInlineComments: 30,
  jobTimeoutMs: 15 * 60_000,
  excludeGlobs: ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "*.min.js", "*.min.css", "dist/**"],
};

const NUMERIC_LIMITS = ["maxDiffBytes", "maxFiles", "maxInlineComments", "jobTimeoutMs"] as const;

/** A wrong limit must stop the service at startup, not silently switch a safeguard off (a string compares as NaN). */
function parseLimits(raw: unknown): Limits {
  if (raw === undefined) return { ...DEFAULT_LIMITS };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("AGENTS.md: limits moet een object zijn");
  const r = raw as Record<string, unknown>;
  const known = [...NUMERIC_LIMITS, "excludeGlobs"];
  for (const k of Object.keys(r)) if (!known.includes(k)) throw new Error(`AGENTS.md: limits.${k} is onbekend`);
  const out: Limits = { ...DEFAULT_LIMITS };
  for (const k of NUMERIC_LIMITS) {
    if (r[k] === undefined) continue;
    if (typeof r[k] !== "number" || !Number.isInteger(r[k]) || (r[k] as number) < 1)
      throw new Error(`AGENTS.md: limits.${k} moet een positief geheel getal zijn`);
    out[k] = r[k] as number;
  }
  if (r.excludeGlobs !== undefined) {
    if (!Array.isArray(r.excludeGlobs) || r.excludeGlobs.some((g) => typeof g !== "string" || !g))
      throw new Error("AGENTS.md: limits.excludeGlobs moet een lijst met glob-patronen zijn");
    out.excludeGlobs = r.excludeGlobs as string[];
  }
  return out;
}

export function splitFrontmatter(text: string): { data: Record<string, unknown>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error("frontmatter ontbreekt (--- ... ---)");
  const data = YAML.parse(m[1] ?? "");
  if (!data || typeof data !== "object") throw new Error("frontmatter is geen object");
  return { data: data as Record<string, unknown>, body: m[2] ?? "" };
}

export function isEffort(v: unknown): v is Effort {
  return typeof v === "string" && (EFFORTS as readonly string[]).includes(v);
}

/** Resolves `{model: alias|fullId, effort}`; throws on unknown alias or bad effort. */
export function resolveRef(raw: any, models: Record<string, string>, where: string): ModelRef {
  const id = typeof raw?.model === "string" && Object.hasOwn(models, raw.model) ? models[raw.model] : undefined;
  if (!id) throw new Error(`${where}: onbekend model-alias '${raw?.model}'`);
  if (!isEffort(raw?.effort)) throw new Error(`${where}: ongeldige effort '${raw?.effort}'`);
  return { model: id, effort: raw.effort };
}

export function parseAgents(text: string): AgentConfig {
  const { data, body } = splitFrontmatter(text);
  const models = data.models as Record<string, string> | undefined;
  if (!models || !Object.keys(models).length) throw new Error("AGENTS.md: 'models' ontbreekt");
  for (const [alias, id] of Object.entries(models)) {
    // Aliases are typed in comments: lowercase only, and not a word that is also an effort ("high").
    if (!/^[a-z][a-z0-9_]*$/.test(alias) || (EFFORTS as readonly string[]).includes(alias))
      throw new Error(`AGENTS.md: ongeldige model-alias '${alias}' (kleine letters, cijfers en _; geen effort-naam)`);
    if (typeof id !== "string" || !id) throw new Error(`AGENTS.md: model-alias '${alias}' moet een model-ID zijn`);
  }
  const t = data.types as any;
  const types = {} as Record<ReviewType, TypeConfig>;
  for (const key of ["code", "security"] as const) {
    if (!t?.[key]) throw new Error(`AGENTS.md: types.${key} ontbreekt`);
    const base = resolveRef(t[key], models, `types.${key}`);
    types[key] = t[key].fallback
      ? { ...base, fallback: resolveRef(t[key].fallback, models, `types.${key}.fallback`) }
      : base;
  }
  const limits = parseLimits(data.limits);
  return { models, types, limits, instructions: body.trim() };
}

export function loadAgents(path: string): AgentConfig {
  return parseAgents(readFileSync(path, "utf8"));
}
