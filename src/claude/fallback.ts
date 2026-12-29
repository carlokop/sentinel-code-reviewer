import type { ModelSpec } from "../types.js";
import type { ReviewType } from "../types.js";
import type { TypeConfig, ModelRef } from "../config/agents.js";
import type { Skill } from "../config/skills.js";
import type { Outcome } from "./adapter.js";
import type { PassOutput } from "../types.js";

export interface PassPlan {
  primary: ModelSpec;
  fallback?: ModelSpec;
}
export interface Override { model?: string; effort?: ModelSpec["effort"] } // model = full ID

/**
 * Model/effort precedence: command override > skill > type default.
 * Fallback exists only when the model was NOT chosen explicitly by the user (override or skill pin),
 * except that a skill may carry its own fallback.
 */
export function planPass(type: TypeConfig, skill: Skill | undefined, ov: Override): PassPlan {
  const model = ov.model ?? skill?.model ?? type.model;
  const effort = ov.effort ?? skill?.effort ?? type.effort;
  const primary = { model, effort };
  let fb: ModelRef | undefined;
  if (!ov.model) fb = skill?.model ? skill.fallback : (skill?.fallback ?? type.fallback);
  return fb && fb.model !== model ? { primary, fallback: fb } : { primary };
}

export interface PassRun {
  output: PassOutput;
  used: ModelSpec;
  costUsd?: number;
  outputTokens?: number;
  fellBack?: "limit" | "refusal";
}
export class PassError extends Error {
  constructor(message: string, readonly reason: "limit" | "refusal" | "other") { super(message); }
}

/** `locked` holds model IDs that already hit a limit/refusal in this job: later passes skip them. */
export async function runWithFallback(
  plan: PassPlan,
  locked: Set<string>,
  run: (spec: ModelSpec) => Promise<Outcome>,
): Promise<PassRun> {
  const fb = plan.fallback;
  if (fb && locked.has(plan.primary.model)) return fromOutcome(await run(fb), fb, "limit");
  const first = await run(plan.primary);
  if (first.ok) return { output: first.output, used: plan.primary, costUsd: first.costUsd, outputTokens: first.outputTokens };
  if (fb && (first.reason === "limit" || first.reason === "refusal")) {
    locked.add(plan.primary.model);
    return fromOutcome(await run(fb), fb, first.reason);
  }
  throw new PassError(first.detail, first.reason);
}

function fromOutcome(o: Outcome, used: ModelSpec, why: "limit" | "refusal"): PassRun {
  if (!o.ok) throw new PassError(`fallback failed: ${o.detail}`, o.reason);
  return { output: o.output, used, fellBack: why, costUsd: o.costUsd, outputTokens: o.outputTokens };
}

export type { ReviewType };
