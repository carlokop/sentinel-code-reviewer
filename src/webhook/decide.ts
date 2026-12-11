import { isAllowedUser } from "../auth.js";
import type { Command } from "./command.js";
import { parseCommand } from "./command.js";

export interface DecideConfig {
  botName: string; // app slug, used in the @mention
  allowlist: string[];
  aliases: string[];
}

export type Decision =
  | { kind: "ignore" }
  | { kind: "reply"; repo: string; pr: number; installation: number; text: string }
  | {
      kind: "enqueue";
      repo: string; pr: number; installation: number;
      command: Command; commentId: number; commentKind: "issue" | "review";
    };

/** Pure: webhook event name + payload -> what to do. Anything unexpected is ignored. */
export function decide(event: string, payload: any, cfg: DecideConfig): Decision {
  const ignore: Decision = { kind: "ignore" };
  let commentKind: "issue" | "review";
  let pr: number | undefined;
  let state: string | undefined;
  if (event === "issue_comment") {
    if (payload?.action !== "created" || !payload.issue?.pull_request) return ignore;
    commentKind = "issue"; pr = payload.issue.number; state = payload.issue.state;
  } else if (event === "pull_request_review_comment") {
    if (payload?.action !== "created") return ignore;
    commentKind = "review"; pr = payload.pull_request?.number; state = payload.pull_request?.state;
  } else return ignore;

  const c = payload.comment;
  const repo = payload.repository?.full_name;
  const installation = payload.installation?.id;
  if (!c || typeof c.body !== "string" || !repo || !installation || !pr) return ignore;
  if (payload.sender?.type === "Bot" || c.user?.type === "Bot") return ignore;
  if (!isAllowedUser(c.user?.login, c.author_association, cfg.allowlist)) return ignore;

  const parsed = parseCommand(c.body, cfg.botName, cfg.aliases);
  if (!parsed) return ignore;
  const target = { repo, pr, installation };
  if (parsed.kind === "invalid") return { kind: "reply", ...target, text: `Sentinel: ${parsed.reason}` };
  if (state && state !== "open") return { kind: "reply", ...target, text: "Sentinel: deze pull request is gesloten; er wordt niet gereviewd." };
  return { kind: "enqueue", ...target, command: parsed.command, commentId: c.id, commentKind };
}
