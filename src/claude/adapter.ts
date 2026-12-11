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
    if (status === 429 || /rate_limit|overloaded/i.test(errType) || /usage limit|rate limit|limit reached/i.test(text))
      return { ok: false, reason: "limit", detail: "gebruikslimiet bereikt" };
    return { ok: false, reason: "other", detail: `status=${status ?? "?"} type=${errType || "?"} terminal=${j.terminal_reason ?? "?"}` };
  }
  const out = validateOutput(j.structured_output);
  if (!out) return { ok: false, reason: "other", detail: "ongeldige of ontbrekende structured_output" };
  return { ok: true, output: out, costUsd: typeof j.total_cost_usd === "number" ? j.total_cost_usd : undefined };
}

export function validateOutput(o: any): PassOutput | null {
  if (!o || typeof o.summary !== "string" || !Array.isArray(o.findings)) return null;
  const findings: Finding[] = [];
  for (const f of o.findings) {
    if (!f || typeof f.file !== "string" || !Number.isInteger(f.line) || f.line < 1) return null;
    if (!SEVERITIES.includes(f.severity) || typeof f.title !== "string" || typeof f.body !== "string") return null;
    findings.push({
      file: f.file, line: f.line, severity: f.severity, title: f.title, body: f.body,
      ...(Number.isInteger(f.end_line) && f.end_line >= f.line ? { end_line: f.end_line } : {}),
      ...(typeof f.suggestion === "string" && f.suggestion ? { suggestion: f.suggestion } : {}),
      ...(["verified", "probable", "open"].includes(f.status) ? { status: f.status } : {}),
    });
  }
  const strings = (v: any): string[] | null =>
    v === undefined ? [] : Array.isArray(v) && v.every((x) => typeof x === "string") ? v.slice(0, 20) : null;
  const questions = strings(o.questions), limitations = strings(o.limitations);
  if (!questions || !limitations) return null;
  return { summary: o.summary, findings, questions, limitations };
}
