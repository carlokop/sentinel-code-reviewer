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
