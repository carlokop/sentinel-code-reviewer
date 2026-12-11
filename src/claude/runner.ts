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
    "--safe-mode",           // no CLAUDE.md, skills, hooks, MCP or agents from the (untrusted) repo
    "--strict-mcp-config",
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
  const MAX_OUT = 5_000_000;
  return new Promise((resolve, reject) => {
    // Own process group, so a timeout also kills what the CLI started (e.g. ripgrep).
    const child = spawn(opts.bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const killGroup = () => {
      try { process.kill(-child.pid!, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    };
    let out = "", err = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => { if (out.length < MAX_OUT) out += d; });
    child.stderr.on("data", (d: string) => { if (err.length < 2000) err += d; });
    const timer = setTimeout(() => { killGroup(); reject(new TimeoutError("timeout")); }, opts.timeoutMs);
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      killGroup(); // leftovers of a finished run
      try {
        resolve(classifyResult(JSON.parse(out)));
      } catch {
        const stderr = err.replace(/\s+/g, " ").trim().slice(0, 300);
        resolve({ ok: false, reason: "other", detail: `uitvoer was geen JSON (exit=${code ?? "?"} signal=${signal ?? "-"}${stderr ? ` stderr=${stderr}` : ""})` });
      }
    });
  });
}
