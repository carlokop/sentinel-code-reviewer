import { SEVERITIES, type Finding, type PassOutput } from "../types.js";

export type Outcome =
  | { ok: true; output: PassOutput; costUsd?: number }
  | { ok: false; reason: "limit" | "refusal" | "other"; detail: string };

export const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          file: { type: "string" },
          line: { type: "integer", minimum: 1 },
          end_line: { type: "integer", minimum: 1 },
          severity: { type: "string", enum: SEVERITIES },
          title: { type: "string" },
          body: { type: "string" },
          suggestion: { type: "string" },
          status: { type: "string", enum: ["verified", "probable", "open"] },
        },
        required: ["file", "line", "severity", "title", "body"],
      },
    },
    questions: { type: "array", items: { type: "string" } },
    limitations: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "findings", "questions", "limitations"],
} as const;

/**
 * Classifies the JSON result of `claude -p --output-format json`.
 * See docs/spike.md: `subtype` stays "success" on API errors, so we rely on is_error/api_error_*.
 * Limit and refusal shapes are assumptions (not reproducible safely) and tested on fixtures.
 */
export function classifyResult(j: any): Outcome {
  if (!j || typeof j !== "object") return { ok: false, reason: "other", detail: "geen JSON-object" };
  const text = String(j.result ?? "");
  const status = j.api_error_status;
  const errType = String(j.api_error_type ?? "");
  if (j.stop_reason === "refusal" || (typeof j.safety_stops === "number" && j.safety_stops > 0))
    return { ok: false, reason: "refusal", detail: "model weigerde de taak" };
  if (j.is_error) {
    // A temporary overload (529) is not a usage limit: no fallback to a pricier model for that.
    if (status === 429 || /rate_limit/i.test(errType) || /usage limit|rate limit|limit reached/i.test(text))
      return { ok: false, reason: "limit", detail: "gebruikslimiet bereikt" };
    return { ok: false, reason: "other", detail: failureDetail(j) };
  }
  const out = validateOutput(j.structured_output);
  if (!out) return { ok: false, reason: "other", detail: `ongeldige of ontbrekende structured_output (${failureDetail(j)})` };
  return { ok: true, output: out, costUsd: typeof j.total_cost_usd === "number" ? j.total_cost_usd : undefined };
}

/** Diagnostic fields only (never PR content), so an unknown failure can be recognised and the detection tuned. */
function failureDetail(j: any): string {
  const f = (v: unknown) => (v === undefined || v === null || v === "" ? "?" : String(v).slice(0, 80));
  return `status=${f(j.api_error_status)} type=${f(j.api_error_type)} subtype=${f(j.subtype)} stop=${f(j.stop_reason)} terminal=${f(j.terminal_reason)} safety_stops=${f(j.safety_stops)}`;
}

const MAX_FINDINGS = 50;
const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);

export function validateOutput(o: any): PassOutput | null {
  if (!o || typeof o.summary !== "string" || !Array.isArray(o.findings)) return null;
  const findings: Finding[] = [];
  for (const f of o.findings) {
    if (!f || typeof f.file !== "string" || !Number.isInteger(f.line) || f.line < 1) return null;
    if (!SEVERITIES.includes(f.severity) || typeof f.title !== "string" || typeof f.body !== "string") return null;
    findings.push({
      // The model reads files under repo/, but paths in findings are relative to the repo root.
      file: clip(f.file.replace(/^(\.\/)?repo\//, ""), 500), line: f.line, severity: f.severity,
      title: clip(f.title, 300), body: clip(f.body, 4000),
      ...(Number.isInteger(f.end_line) && f.end_line >= f.line ? { end_line: f.end_line } : {}),
      ...(typeof f.suggestion === "string" && f.suggestion ? { suggestion: clip(f.suggestion, 2000) } : {}),
      ...(["verified", "probable", "open"].includes(f.status) ? { status: f.status } : {}),
    });
  }
  const strings = (v: any): string[] | null =>
    v === undefined ? [] : Array.isArray(v) && v.every((x) => typeof x === "string") ? v.slice(0, 20).map((x: string) => clip(x, 1000)) : null;
  const questions = strings(o.questions), limitations = strings(o.limitations);
  if (!questions || !limitations) return null;
  if (findings.length > MAX_FINDINGS) {
    limitations.push(`Het model gaf ${findings.length} bevindingen; alleen de eerste ${MAX_FINDINGS} zijn overgenomen.`);
    findings.length = MAX_FINDINGS;
  }
  return { summary: clip(o.summary, 4000), findings, questions, limitations };
}
