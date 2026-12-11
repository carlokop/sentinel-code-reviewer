import type { ReviewType, Verdict } from "../types.js";

export interface Marker { type: ReviewType; sha: string; base: string; verdict: Verdict }

export function formatMarker(m: Marker): string {
  return `<!-- sentinel:type=${m.type};sha=${m.sha};base=${m.base};verdict=${m.verdict} -->`;
}

/** Only a marker at the very end of the body counts: Sentinel always appends its own last, so text earlier in the body cannot forge one. */
export function parseMarker(body: string): Marker | null {
  const m = /<!--\s*sentinel:type=(code|security);sha=([0-9a-f]{7,64});base=([0-9a-f]{7,64});verdict=(approved|changes)\s*-->\s*$/.exec(body);
  return m ? { type: m[1] as ReviewType, sha: m[2]!, base: m[3]!, verdict: m[4] as Verdict } : null;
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
