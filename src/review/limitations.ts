import { globMatch } from "../config/glob.js";
import { DEPENDENCY_GLOBS, isTruncated } from "./context.js";

/** Lockfiles are left out of diff.patch on purpose: dependencies.patch covers them, so they are not a gap. */
const coveredByDependencies = (file: string) => DEPENDENCY_GLOBS.some((g) => globMatch(file, g.includes("/") ? g : `**/${g}`));

/**
 * What the service itself knows was not (fully) reviewed. Added to the model's own limitations,
 * so the review says so; the verdict is not changed by it.
 */
export function serviceLimitations(a: { excluded: string[]; texts: Record<string, string>; skippedSkills: string[] }): string[] {
  const out: string[] = [];
  for (const [name, text] of Object.entries(a.texts))
    if (isTruncated(text)) out.push(`${name} was truncated because it was too large; what came after it was not reviewed.`);
  const gap = a.excluded.filter((f) => !coveredByDependencies(f));
  if (gap.length) out.push(`${gap.length} file(s) were excluded from the diff (generated or minified) and not reviewed.`);
  if (a.skippedSkills.length) out.push(`Not run because no changed file matches their paths: ${a.skippedSkills.join(", ")}.`);
  return out;
}
