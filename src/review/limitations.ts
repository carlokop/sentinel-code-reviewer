import { matchesGlob } from "node:path";
import { DEPENDENCY_GLOBS, isTruncated } from "./context.js";

/** Lockfiles are left out of diff.patch on purpose: dependencies.patch covers them, so they are not a gap. */
const coveredByDependencies = (file: string) => DEPENDENCY_GLOBS.some((g) => matchesGlob(file, g.includes("/") ? g : `**/${g}`) || matchesGlob(file, g));

/**
 * What the service itself knows was not (fully) reviewed. Added to the model's own limitations,
 * so the review says so; the verdict is not changed by it.
 */
export function serviceLimitations(a: { excluded: string[]; texts: Record<string, string>; skippedSkills: string[] }): string[] {
  const out: string[] = [];
  for (const [name, text] of Object.entries(a.texts))
    if (isTruncated(text)) out.push(`${name} is afgekapt omdat het te groot was; wat daarna kwam is niet beoordeeld.`);
  const gap = a.excluded.filter((f) => !coveredByDependencies(f));
  if (gap.length) out.push(`${gap.length} bestand(en) zijn uitgesloten van de diff (gegenereerd of geminimaliseerd) en niet beoordeeld.`);
  if (a.skippedSkills.length) out.push(`Niet gedraaid omdat geen gewijzigd bestand bij hun paden past: ${a.skippedSkills.join(", ")}.`);
  return out;
}
