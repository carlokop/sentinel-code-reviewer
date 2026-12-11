import type { Finding, PassOutput, Severity, Verdict } from "../types.js";

const ORDER: Severity[] = ["critical", "high", "medium", "low", "info"];

/** The service decides: `changes` iff any finding is critical or high. The model cannot soften this. */
export function deriveVerdict(findings: Finding[]): Verdict {
  return findings.some((f) => f.severity === "critical" || f.severity === "high") ? "changes" : "approved";
}

export function mergePasses(passes: PassOutput[]): {
  summary: string; findings: Finding[]; verdict: Verdict; questions: string[]; limitations: string[];
} {
  const seen = new Set<string>();
  const findings: Finding[] = [];
  for (const f of passes.flatMap((p) => p.findings)) {
    const key = `${f.file}:${f.line}:${f.title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push(f);
  }
  findings.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || a.file.localeCompare(b.file) || a.line - b.line);
  const summary = passes.map((p) => p.summary.trim()).filter(Boolean).join("\n\n");
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
  return {
    summary, findings, verdict: deriveVerdict(findings),
    questions: uniq(passes.flatMap((p) => p.questions)),
    limitations: uniq(passes.flatMap((p) => p.limitations)),
  };
}
