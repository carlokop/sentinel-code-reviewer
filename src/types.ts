export type ReviewType = "code" | "security";
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low", "info"];

export interface Finding {
  file: string;
  line: number;
  end_line?: number;
  severity: Severity;
  title: string;
  body: string;
  suggestion?: string;
  status?: "verified" | "probable" | "open";
}

export type Verdict = "approved" | "changes" | "incomplete";

export interface PassOutput {
  summary: string;
  findings: Finding[];
  questions: string[]; // design/spec questions for the human
  limitations: string[]; // checks that could not be performed
}

export interface ModelSpec {
  model: string; // full model ID
  effort: Effort;
}

/** Most parts a review may have (the largest value a `parts=` override can ask for). */
export const MAX_PARTS_HARD = 24;
