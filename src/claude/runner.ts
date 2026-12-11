import { spawn } from "node:child_process";
import type { ModelSpec } from "../types.js";
import { OUTPUT_SCHEMA, classifyResult, type Outcome } from "./adapter.js";

export interface RunnerOptions {
  bin: string;
  oauthToken: string;
  homeDir: string;
  timeoutMs: number;
}

export class TimeoutError extends Error {}

/** Runs one headless pass. Claude gets NO GitHub token and only Read/Grep/Glob. */
export function runClaude(
  opts: RunnerOptions,
  spec: ModelSpec,
  cwd: string,
  systemPrompt: string,
  userPrompt: string,
): Promise<Outcome> {
  const args = [
    "-p", userPrompt,
    "--model", spec.model,
    "--effort", spec.effort,
    "--restricted",
    "--tools", "Read,Grep,Glob",
    "--allowedTools", "Read,Grep,Glob",
    "--append-system-prompt", systemPrompt,
    "--json-schema", JSON.stringify(OUTPUT_SCHEMA),
    "--output-format", "json",
    "--no-session-persistence",
  ];
  // Minimal environment: no ANTHROPIC_API_KEY, no GitHub credentials.
  const env = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: opts.homeDir,
    CLAUDE_CODE_OAUTH_TOKEN: opts.oauthToken,
    DISABLE_AUTOUPDATER: "1",
  };
  return new Promise((resolve, reject) => {
    const child = spawn(opts.bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { if (out.length < 5_000_000) out += d; });
    child.stderr.resume();
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new TimeoutError("timeout")); }, opts.timeoutMs);
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", () => {
      clearTimeout(timer);
      try {
        resolve(classifyResult(JSON.parse(out)));
      } catch {
        resolve({ ok: false, reason: "other", detail: "uitvoer was geen JSON" });
      }
    });
  });
}
