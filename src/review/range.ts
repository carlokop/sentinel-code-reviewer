import type { Marker } from "./marker.js";

export type RangeDecision =
  | { kind: "empty"; lastSha: string }
  | { kind: "range"; base: string; head: string; note?: string };

/**
 * Pure range decision. `isAncestor(sha)` tells whether `sha` is still an ancestor of head.
 * - no passing review          -> whole PR (merge-base..head)
 * - passing review, ancestor   -> lastSha..head
 * - passing review, force-push -> whole PR, with a note
 * - head == last passing sha   -> empty, unless an override asks to redo that same range
 */
export function decideRange(args: {
  last: Marker | null;
  head: string;
  mergeBase: string;
  isAncestor: (sha: string) => boolean;
  override: boolean;
}): RangeDecision {
  const { last, head, mergeBase, isAncestor, override } = args;
  if (!last) return { kind: "range", base: mergeBase, head };
  if (last.sha === head) {
    return override ? { kind: "range", base: last.base, head } : { kind: "empty", lastSha: last.sha };
  }
  if (isAncestor(last.sha)) return { kind: "range", base: last.sha, head };
  return {
    kind: "range",
    base: mergeBase,
    head,
    note: `Vorige geslaagde review (\`${last.sha.slice(0, 7)}\`) is geen voorouder meer van de huidige head (force-push); de volledige PR is opnieuw gereviewd.`,
  };
}
