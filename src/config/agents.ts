import { readFileSync } from "node:fs";
import YAML from "yaml";
import { EFFORTS, MAX_PARTS_HARD, type Effort, type ReviewType } from "../types.js";

export interface ModelRef { model: string; effort: Effort }
export interface TypeConfig extends ModelRef { fallback?: ModelRef }
export interface Limits {
  maxDiffBytes: number; // safety net per part
  maxInlineComments: number;
  partLines: number; // changed lines per part (at most)
  minPartLines: number; // ... and at least, unless a part is a single hunk
  maxParts: number; // more parts than this: the review is refused (too_big)
  partConcurrency: number; // parts reviewed at the same time
  partTimeoutMs: number; // per part (and the integration pass), with its skills
  rangeTimeoutMs: number; // secrets-detection and dependency-audit together
  setupTimeoutMs: number; // checkout and context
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
  maxInlineComments: 30,
  partLines: 400,
  minPartLines: 200,
  maxParts: 10,
  partConcurrency: 3,
  partTimeoutMs: 12 * 60_000,
  rangeTimeoutMs: 10 * 60_000,
  setupTimeoutMs: 5 * 60_000,
  excludeGlobs: ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "*.min.js", "*.min.css", "dist/**"],
};

const NUMERIC_LIMITS = ["maxDiffBytes", "maxInlineComments", "partLines", "minPartLines", "maxParts", "partConcurrency", "partTimeoutMs", "rangeTimeoutMs", "setupTimeoutMs"] as const;

/** A wrong limit must stop the service at startup, not silently switch a safeguard off (a string compares as NaN). */
function parseLimits(raw: unknown): Limits {
  if (raw === undefined) return { ...DEFAULT_LIMITS };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("AGENTS.md: limits must be an object");
  const r = raw as Record<string, unknown>;
  const known = [...NUMERIC_LIMITS, "excludeGlobs"];
  for (const k of Object.keys(r)) if (!known.includes(k)) throw new Error(`AGENTS.md: limits.${k} is unknown`);
  const out: Limits = { ...DEFAULT_LIMITS };
  for (const k of NUMERIC_LIMITS) {
    if (r[k] === undefined) continue;
    if (typeof r[k] !== "number" || !Number.isInteger(r[k]) || (r[k] as number) < 1)
      throw new Error(`AGENTS.md: limits.${k} must be a positive integer`);
    out[k] = r[k] as number;
  }
  // Every change above partLines must be cuttable into parts of at least minPartLines: ceil(N / partLines) parts need min <= partLines / 2.
  // The caller (review-poll) waits 180 minutes. The longest job: setup + range + (override maximum parts in rounds of partConcurrency + integration) x part time.
  if (out.maxParts > MAX_PARTS_HARD) throw new Error(`AGENTS.md: limits.maxParts may be at most ${MAX_PARTS_HARD} (the largest value a parts= override can ask for)`);
  const rounds = Math.ceil(MAX_PARTS_HARD / out.partConcurrency) + 1;
  if (out.setupTimeoutMs + out.rangeTimeoutMs + rounds * out.partTimeoutMs > 180 * 60_000)
    throw new Error(`AGENTS.md: limits.setupTimeoutMs + rangeTimeoutMs + ${rounds} x partTimeoutMs must stay within 180 minutes (the longest job, with parts=${MAX_PARTS_HARD}, partConcurrency=${out.partConcurrency} and the integration pass)`);
  if (out.minPartLines * 2 > out.partLines) throw new Error("AGENTS.md: limits.minPartLines may be at most half of limits.partLines");
  if (r.excludeGlobs !== undefined) {
    if (!Array.isArray(r.excludeGlobs) || r.excludeGlobs.some((g) => typeof g !== "string" || !g))
      throw new Error("AGENTS.md: limits.excludeGlobs must be a list of glob patterns");
    out.excludeGlobs = r.excludeGlobs as string[];
  }
  return out;
}

export function splitFrontmatter(text: string): { data: Record<string, unknown>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error("frontmatter is missing (--- ... ---)");
  const data = YAML.parse(m[1] ?? "");
  if (!data || typeof data !== "object") throw new Error("frontmatter is not an object");
  return { data: data as Record<string, unknown>, body: m[2] ?? "" };
}

export function isEffort(v: unknown): v is Effort {
  return typeof v === "string" && (EFFORTS as readonly string[]).includes(v);
}

/** Resolves `{model: alias|fullId, effort}`; throws on unknown alias or bad effort. */
export function resolveRef(raw: any, models: Record<string, string>, where: string): ModelRef {
  const id = typeof raw?.model === "string" && Object.hasOwn(models, raw.model) ? models[raw.model] : undefined;
  if (!id) throw new Error(`${where}: onbekend model-alias '${raw?.model}'`);
  if (!isEffort(raw?.effort)) throw new Error(`${where}: invalid effort '${raw?.effort}'`);
  return { model: id, effort: raw.effort };
}

export function parseAgents(text: string): AgentConfig {
  const { data, body } = splitFrontmatter(text);
  const models = data.models as Record<string, string> | undefined;
  if (!models || !Object.keys(models).length) throw new Error("AGENTS.md: 'models' is missing");
  for (const [alias, id] of Object.entries(models)) {
    // Aliases are typed in comments: lowercase only, and not a word that is also an effort ("high").
    if (!/^[a-z][a-z0-9_]*$/.test(alias) || (EFFORTS as readonly string[]).includes(alias))
      throw new Error(`AGENTS.md: invalid model alias '${alias}' (lowercase letters, digits and _; not an effort name)`);
    if (typeof id !== "string" || !id) throw new Error(`AGENTS.md: model-alias '${alias}' must be a model ID`);
  }
  const t = data.types as any;
  const types = {} as Record<ReviewType, TypeConfig>;
  for (const key of ["code", "security"] as const) {
    if (!t?.[key]) throw new Error(`AGENTS.md: types.${key} is missing`);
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
