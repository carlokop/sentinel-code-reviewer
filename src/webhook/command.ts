import { EFFORTS, type Effort, type ReviewType } from "../types.js";

export interface Command {
  type: ReviewType;
  modelAlias?: string;
  effort?: Effort;
}
export type ParseResult =
  | { kind: "command"; command: Command }
  | { kind: "invalid"; reason: string }
  | null;

/**
 * Finds the first `@<bot> <type> [model] [effort]` line outside quotes and code fences.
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
        if (command.effort) return { kind: "invalid", reason: `effort twee keer opgegeven (\`${raw}\`)` };
        command.effort = tok as Effort;
      } else if (aliases.includes(tok)) {
        if (command.modelAlias) return { kind: "invalid", reason: `model twee keer opgegeven (\`${raw}\`)` };
        command.modelAlias = tok;
      } else {
        return {
          kind: "invalid",
          reason: `onbekende optie \`${raw.slice(0, 40)}\`. Modellen: ${aliases.map((a) => `\`${a}\``).join(", ")}. Effort: ${EFFORTS.map((e) => `\`${e}\``).join(", ")}.`,
        };
      }
    }
    return { kind: "command", command };
  }
  return null;
}
