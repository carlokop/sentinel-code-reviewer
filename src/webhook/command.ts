import { EFFORTS, MAX_PARTS_HARD, type Effort, type ReviewType } from "../types.js";

export interface Command {
  type: ReviewType;
  modelAlias?: string;
  effort?: Effort;
  parts?: number; // override of maxParts for this review (1..24)
}
export const MAX_PARTS_OVERRIDE = MAX_PARTS_HARD;
export type ParseResult =
  | { kind: "command"; command: Command }
  | { kind: "invalid"; reason: string }
  | null;

/**
 * Finds the first `@<bot> <type> [model] [effort] [parts=<n>]` line outside quotes and code fences.
 * Anything that is not a recognisable command returns null (silently ignored).
 */
export function parseCommand(body: string, botName: string, aliases: string[]): ParseResult {
  const mention = botName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^\\s*@${mention}\\s+(code[\\s-]?review|security[\\s-]?review)\\b(.*)$`, "i");
  let inFence = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence || /^\s*>/.test(line)) continue;
    const m = re.exec(line);
    if (!m) continue;
    const type: ReviewType = m[1]!.toLowerCase().startsWith("code") ? "code" : "security";
    const command: Command = { type };
    for (const raw of (m[2] ?? "").trim().split(/\s+/).filter(Boolean)) {
      const tok = raw.toLowerCase();
      if ((EFFORTS as readonly string[]).includes(tok)) {
        if (command.effort) return { kind: "invalid", reason: `effort given twice (\`${raw}\`)` };
        command.effort = tok as Effort;
      } else if (tok.startsWith("parts=")) {
        if (command.parts !== undefined) return { kind: "invalid", reason: `parts given twice (\`${raw.slice(0, 40)}\`)` };
        const v = tok.slice(6);
        if (!/^\d{1,2}$/.test(v) || Number(v) < 1 || Number(v) > MAX_PARTS_OVERRIDE)
          return { kind: "invalid", reason: `\`parts=\` needs a whole number from 1 to ${MAX_PARTS_OVERRIDE} (got \`${raw.slice(0, 40)}\`).` };
        command.parts = Number(v);
      } else if (aliases.includes(tok)) {
        if (command.modelAlias) return { kind: "invalid", reason: `model given twice (\`${raw}\`)` };
        command.modelAlias = tok;
      } else {
        return {
          kind: "invalid",
          reason: `unknown option \`${raw.slice(0, 40)}\`. Models: ${aliases.map((a) => `\`${a}\``).join(", ")}. Effort: ${EFFORTS.map((e) => `\`${e}\``).join(", ")}. Parts: \`parts=1\` to \`parts=${MAX_PARTS_OVERRIDE}\`.`,
        };
      }
    }
    return { kind: "command", command };
  }
  return null;
}
