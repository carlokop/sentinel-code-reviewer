import { EFFORTS, type Effort, type ReviewType } from "../types.js";

export interface Command {
  type: ReviewType;
  modelAlias?: string;
  effort?: Effort;
  parts?: number; // override of maxParts for this review (any whole number from 1)
  prOnly?: boolean; // since a passing review: only files the PR itself changes
  exclude?: string[]; // extra exclude globs for this review
}
export type ParseResult =
  | { kind: "command"; command: Command }
  | { kind: "invalid"; reason: string }
  | null;

/**
 * Finds the first `@<bot> <type> [model] [effort] [parts=<n>] [pr-only] [exclude=<glob>]...` line outside quotes and code fences.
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
        if (!/^\d{1,4}$/.test(v) || Number(v) < 1)
          return { kind: "invalid", reason: `\`parts=\` needs a whole number of 1 or more, at most 4 digits (got \`${raw.slice(0, 40)}\`).` };
        command.parts = Number(v);
      } else if (tok === "pr-only") {
        command.prOnly = true;
      } else if (tok.startsWith("exclude=")) {
        const glob = raw.slice(8); // as typed: paths are case-sensitive
        if (!/^[\w.*/-]{1,200}$/.test(glob) || (command.exclude?.length ?? 0) >= 10)
          return { kind: "invalid", reason: "`exclude=` takes a path glob of letters, digits, `_ . * / -` (at most 200 characters, at most 10 times)." };
        (command.exclude ??= []).push(glob);
      } else if (aliases.includes(tok)) {
        if (command.modelAlias) return { kind: "invalid", reason: `model given twice (\`${raw}\`)` };
        command.modelAlias = tok;
      } else {
        return {
          kind: "invalid",
          reason: `unknown option \`${raw.slice(0, 40)}\`. Models: ${aliases.map((a) => `\`${a}\``).join(", ")}. Effort: ${EFFORTS.map((e) => `\`${e}\``).join(", ")}. Parts: \`parts=<n>\` with n a whole number of 1 or more. Range: \`pr-only\`, \`exclude=<glob>\`.`,
        };
      }
    }
    return { kind: "command", command };
  }
  return null;
}
