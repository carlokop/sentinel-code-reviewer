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
  const id = models[raw?.model];
  if (!id) throw new Error(`${where}: onbekend model-alias '${raw?.model}'`);
  if (!isEffort(raw?.effort)) throw new Error(`${where}: ongeldige effort '${raw?.effort}'`);
  return { model: id, effort: raw.effort };
}

export function parseAgents(text: string): AgentConfig {
  const { data, body } = splitFrontmatter(text);
  const models = data.models as Record<string, string> | undefined;
  if (!models || !Object.keys(models).length) throw new Error("AGENTS.md: 'models' ontbreekt");
  const t = data.types as any;
  const types = {} as Record<ReviewType, TypeConfig>;
  for (const key of ["code", "security"] as const) {
    if (!t?.[key]) throw new Error(`AGENTS.md: types.${key} ontbreekt`);
    const base = resolveRef(t[key], models, `types.${key}`);
    types[key] = t[key].fallback
      ? { ...base, fallback: resolveRef(t[key].fallback, models, `types.${key}.fallback`) }
      : base;
  }
  const limits = { ...DEFAULT_LIMITS, ...(data.limits as object | undefined) } as Limits;
  return { models, types, limits, instructions: body.trim() };
}

export function loadAgents(path: string): AgentConfig {
  return parseAgents(readFileSync(path, "utf8"));
}
