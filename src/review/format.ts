import { SEVERITIES, type Finding, type ReviewType, type Verdict } from "../types.js";
import { formatMarker, type MarkerCounts } from "./marker.js";
import type { Part } from "./parts.js";

export interface PassInfo { name: string; model: string; effort: string; fellBack?: "limit" | "refusal" }
export interface InlineComment { path: string; line: number; start_line?: number; side: "RIGHT"; start_side?: "RIGHT"; body: string }

/** Model output derives from untrusted PR content: no @mentions, no forged markers or HTML comments. */
export function sanitize(text: string): string {
  return text.replace(/<!--/g, "&lt;!--").replace(/@(?=[A-Za-z0-9_-])/g, "@​");
}

/** For file names (chosen by the PR author) shown in a code span: no markers, no mentions, no backtick breakout. */
export function safePath(text: string): string {
  return sanitize(text).replace(/`/g, "'");
}

/** GitHub caps a review body at 65 536 characters. */
const MAX_BODY = 60_000;

const ICON: Record<string, string> = { critical: "🔴", high: "🟠", medium: "🟡", low: "🔵", info: "⚪" };

function findingText(f: Finding): string {
  const status = f.status ? ` _(${{ verified: "verified", probable: "probable", open: "open question" }[f.status]})_` : "";
  let t = `${ICON[f.severity]} **${f.severity.toUpperCase()}: ${sanitize(f.title)}**${status}\n\n${sanitize(f.body)}`;
  if (f.suggestion) t += `\n\n**Suggestion:** ${sanitize(f.suggestion)}`;
  return t;
}

export function buildReview(a: {
  type: ReviewType;
  head: string;
  base: string;
  verdict: Verdict;
  summary: string;
  findings: Finding[];
  diffLines: Map<string, Set<number>>;
  maxInline: number;
  passes: PassInfo[];
  notes: string[];
  excluded: string[];
  questions?: string[];
  limitations?: string[];
  parts?: number; // K of a review in parts; 1 without parts
  header?: string; // notice at the top (the review in parts)
}): { body: string; comments: InlineComment[] } {
  const comments: InlineComment[] = [];
  const rest: Finding[] = [];
  for (const f of a.findings) {
    const lines = a.diffLines.get(f.file);
    if (lines?.has(f.line) && comments.length < a.maxInline) {
      const c: InlineComment = { path: f.file, line: f.line, side: "RIGHT", body: findingText(f) };
      if (f.end_line && f.end_line > f.line && lines.has(f.end_line)) {
        c.start_line = f.line; c.line = f.end_line; c.start_side = "RIGHT";
      }
      comments.push(c);
    } else rest.push(f);
  }
  const label = a.type === "code" ? "Code review" : "Security review";
  const verdictText = { approved: "✅ passed", changes: "⚠️ changes requested", incomplete: "⚠️ incomplete" }[a.verdict];
  const foot = [
    `Review range: \`${a.base.slice(0, 7)}..${a.head.slice(0, 7)}\``,
    ...a.passes.map((p) => `pass \`${p.name}\`: ${p.model} (${p.effort})${p.fellBack ? ` — fallback used (${p.fellBack === "limit" ? "limit" : "refusal"})` : ""}`),
  ];
  if (a.excluded.length) foot.push(`not included: ${a.excluded.slice(0, 15).map((e) => `\`${safePath(e)}\``).join(", ")}${a.excluded.length > 15 ? " …" : ""}`);
  const counts = { ...Object.fromEntries(SEVERITIES.map((s) => [s, a.findings.filter((f) => f.severity === s).length])),
    questions: a.questions?.length ?? 0, gaps: 0, parts: a.parts ?? 1 } as MarkerCounts; // gaps: 0 until S8
  if ((a.parts ?? 1) > 1) foot.push(`parts: ${a.parts}`);
  const marker = formatMarker({ type: a.type, sha: a.head, base: a.base, verdict: a.verdict, counts });
  const restItems = rest.map((f) => `- \`${safePath(f.file)}:${f.line}\`\n\n  ${findingText(f).replace(/\n/g, "\n  ")}`);

  // GitHub refuses a review body above ~65k characters. Keep the marker and the footer; drop the last
  // (least severe) findings that have no inline place, and say so.
  const compose = (shown: number): string => {
    const parts = [`## Sentinel ${label}: ${verdictText}`];
    if (a.header) parts.push(a.header);
    parts.push(sanitize(a.summary));
    for (const n of a.notes) parts.push(`> ${sanitize(n)}`);
    if (shown > 0) {
      parts.push(`### Findings${comments.length ? " without an inline place" : ""}`);
      parts.push(restItems.slice(0, shown).join("\n\n"));
    }
    if (restItems.length > shown) parts.push(`> ${restItems.length - shown} finding(s) not shown: too long for a single review. The verdict above does take them into account.`);
    if (!a.findings.length) parts.push("No findings.");
    if (a.questions?.length) parts.push(`### Open questions\n\n${a.questions.map((q) => `- ${sanitize(q)}`).join("\n")}`);
    if (a.limitations?.length) parts.push(`### Not or only partly checked\n\n${a.limitations.map((l) => `- ${sanitize(l)}`).join("\n")}`);
    parts.push(`<sub>${foot.join(" · ")}</sub>`);
    parts.push(marker);
    return parts.join("\n\n");
  };
  let shown = restItems.length;
  let body = compose(shown);
  while (body.length > MAX_BODY && shown > 0) body = compose(--shown);
  if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY - marker.length - 100)}\n\n> [... shortened: too long for a single review ...]\n\n${marker}`;
  return { body, comments };
}

/** Top-of-review notice for a change that was reviewed in parts. File names come from the PR: all through safePath. */
export function partsNotice(lines: number, files: number, parts: Pick<Part, "files" | "lines">[]): string {
  const out = [`> This change (${lines} lines in ${files} files) was reviewed in ${parts.length} parts. Each part was reviewed on its own, followed by an integration pass over the whole.`];
  parts.forEach((p, i) => {
    const names = [...new Set(p.files.map((f) => f.file.path))];
    const dirs = [...new Set(names.map((n) => n.slice(0, n.lastIndexOf("/") + 1)).filter(Boolean))];
    const list = (xs: string[], max: number) => xs.slice(0, max).map((x) => `\`${safePath(x)}\``).join(", ") + (xs.length > max ? ", …" : "");
    const shown = names.map((n) => n.slice(n.lastIndexOf("/") + 1));
    out.push(`> - Part ${i + 1}: ${p.lines} lines, ${names.length} file(s)${dirs.length ? `; directories ${list(dirs, 4)}` : ""}; files ${list(shown, 6)}`);
  });
  return out.join("\n");
}
