import { SEVERITIES, type ReviewType, type Verdict } from "../types.js";

const COUNT_KEYS = [...SEVERITIES, "questions", "gaps", "parts"] as const;
export type MarkerCounts = Record<(typeof COUNT_KEYS)[number], number>;
/** `counts` is absent in markers of the old form (up to and including the verdict). */
export interface Marker { type: ReviewType; sha: string; base: string; verdict: Verdict; counts?: MarkerCounts }

export function formatMarker(m: Marker): string {
  const counts = m.counts ? COUNT_KEYS.map((k) => `;${k}=${m.counts![k]}`).join("") : "";
  return `<!-- sentinel:type=${m.type};sha=${m.sha};base=${m.base};verdict=${m.verdict}${counts} -->`;
}

/** Only a marker at the very end of the body counts: Sentinel always appends its own last, so text earlier in the body cannot forge one. */
export function parseMarker(body: string): Marker | null {
  const tail = COUNT_KEYS.map((k) => `;${k}=(\\d{1,9})`).join("");
  const m = new RegExp(`<!--\\s*sentinel:type=(code|security);sha=([0-9a-f]{7,64});base=([0-9a-f]{7,64});verdict=(approved|changes|incomplete)(?:${tail})?\\s*-->\\s*$`).exec(body);
  if (!m) return null;
  const mk: Marker = { type: m[1] as ReviewType, sha: m[2]!, base: m[3]!, verdict: m[4] as Verdict };
  if (m[5] !== undefined) mk.counts = Object.fromEntries(COUNT_KEYS.map((k, i) => [k, Number(m[5 + i])])) as MarkerCounts;
  return mk;
}

export type ErrorCode = "timeout" | "limit" | "refusal" | "too_big" | "restart" | "closed" | "invalid" | "internal";

/** Machine-readable end of a failure message; the human text stays in front of it. `lines`/`parts` only for too_big. */
export function formatErrorMarker(m: { error: ErrorCode; type: ReviewType; sha: string; lines?: number; parts?: number }): string {
  const extra = m.lines !== undefined && m.parts !== undefined ? `;lines=${m.lines};parts=${m.parts}` : "";
  return `<!-- sentinel:error=${m.error};type=${m.type};sha=${m.sha}${extra} -->`;
}

export function formatSkipMarker(m: { type: ReviewType; sha: string }): string {
  return `<!-- sentinel:skip=no-new-commits;type=${m.type};sha=${m.sha} -->`;
}

/** Posted when the parts are planned, so the caller knows how long to wait (`budget` in minutes). Not a result: a review is finished by the verdict or error marker. */
export function formatStartMarker(m: { type: ReviewType; sha: string; parts: number; budget: number }): string {
  return `<!-- sentinel:start=1;type=${m.type};sha=${m.sha};parts=${m.parts};budget=${m.budget} -->`;
}

/** Expected duration in minutes: setup + range checks (when they run) + one round per `concurrency` parts, plus an integration round when there is more than one part. */
export function startBudgetMinutes(o: { parts: number; concurrency: number; setupMs: number; rangeMs: number; partMs: number }): number {
  const rounds = o.parts > 1 ? Math.ceil(o.parts / o.concurrency) + 1 : 1;
  return Math.ceil((o.setupMs + o.rangeMs + rounds * o.partMs) / 60_000);
}

export interface PastReview { author: string; body: string; submittedAt: string }

/** Latest passing review of `type`; only reviews written by Sentinel's own bot count. */
export function latestPassing(reviews: PastReview[], type: ReviewType, botLogin: string): Marker | null {
  const mine = reviews
    .filter((r) => r.author.toLowerCase() === botLogin.toLowerCase())
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  for (let i = mine.length - 1; i >= 0; i--) {
    const mk = parseMarker(mine[i]!.body);
    if (mk && mk.type === type && mk.verdict === "approved") return mk;
  }
  return null;
}
