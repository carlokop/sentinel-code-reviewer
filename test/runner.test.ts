import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runClaude, TimeoutError } from "../src/claude/runner.js";

// A fake "claude": writes out its argv, env and cwd and behaves according to the prompt (MODE:...).
const FAKE = `#!/usr/bin/env node
const fs = require("fs"), cp = require("child_process"), path = require("path");
const args = process.argv.slice(2);
const prompt = args[args.indexOf("-p") + 1];
fs.writeFileSync(path.join(__dirname, "seen.json"), JSON.stringify({ args, env: process.env, cwd: process.cwd() }));
fs.writeFileSync(path.join(__dirname, "pid.txt"), String(process.pid));
const good = { is_error: false, structured_output: { summary: "é".repeat(1000), findings: [], questions: [], limitations: [] } };
if (prompt === "MODE:ok") process.stdout.write(JSON.stringify(good));
else if (prompt === "MODE:sleep") { const g = cp.spawn("sleep", ["30"], { stdio: "ignore" }); fs.writeFileSync(path.join(__dirname, "grandchild.txt"), String(g.pid)); setTimeout(() => {}, 30000); }
else if (prompt === "MODE:garbage") process.stdout.write("this is not json");
else if (prompt === "MODE:big") process.stdout.write("x".repeat(6_000_000));
else if (prompt === "MODE:fail") { process.stderr.write("broken\\nline2"); process.exit(3); }
else if (prompt === "MODE:utf8") { const b = Buffer.from(JSON.stringify(good)); const cut = b.indexOf(0xc3) + 1; process.stdout.write(b.subarray(0, cut)); setTimeout(() => process.stdout.write(b.subarray(cut)), 30); }
`;

let dir: string;
let bin: string;
const spec = { model: "m", effort: "medium" as const };
const opts = (o: Partial<Parameters<typeof runClaude>[0]> = {}) => ({ bin, oauthToken: "tok", homeDir: "/some/home", timeoutMs: 5000, ...o });
const seen = () => JSON.parse(readFileSync(join(dir, "seen.json"), "utf8"));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "fake-claude-"));
  bin = join(dir, "claude");
  writeFileSync(bin, FAKE);
  chmodSync(bin, 0o755);
  for (const k of ["GITHUB_TOKEN", "ANTHROPIC_API_KEY", "APP_PRIVATE_KEY_FILE", "WEBHOOK_SECRET"]) saved[k] = process.env[k];
  Object.assign(process.env, { GITHUB_TOKEN: "ghs_x", ANTHROPIC_API_KEY: "sk-x", APP_PRIVATE_KEY_FILE: "/run/secrets/k", WEBHOOK_SECRET: "w" });
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
});

describe("runClaude: what Claude may do", () => {
  it("grants only Read, Grep and Glob, in restricted and safe mode", async () => {
    await runClaude(opts(), spec, dir, "SYS", "MODE:ok");
    const { args } = seen();
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(args).toContain("--restricted");
    expect(args).toContain("--safe-mode");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
    expect(after("--tools")).toBe("Read,Grep,Glob");
    expect(after("--allowedTools")).toBe("Read,Grep,Glob");
    expect(args.join(" ")).not.toMatch(/Bash|WebFetch|WebSearch|Write|Edit/);
    expect(after("--append-system-prompt")).toBe("SYS");
    expect(after("--model")).toBe("m");
  });

  it("provides a minimal environment: no API key, no GitHub token, no service secrets", async () => {
    await runClaude(opts(), spec, dir, "SYS", "MODE:ok");
    const { env } = seen();
    expect(Object.keys(env).sort()).toEqual(["CLAUDE_CODE_OAUTH_TOKEN", "DISABLE_AUTOUPDATER", "HOME", "PATH"]);
    expect(env.HOME).toBe("/some/home");
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe("tok");
  });

  it("runs in the given working directory", async () => {
    await runClaude(opts(), spec, dir, "SYS", "MODE:ok");
    expect(seen().cwd).toBe(dir);
  });
});

describe("runClaude: outcome", () => {
  it("reads the structured output, even when a UTF-8 character spans two chunks", async () => {
    const r: any = await runClaude(opts(), spec, dir, "SYS", "MODE:utf8");
    expect(r.ok).toBe(true);
    expect(r.output.summary).toBe("é".repeat(1000));
  });

  it("returns 'other' on non-JSON, with exit code and stderr in the diagnostics", async () => {
    const r: any = await runClaude(opts(), spec, dir, "SYS", "MODE:garbage");
    expect(r).toMatchObject({ ok: false, reason: "other" });
    expect(r.detail).toMatch(/not JSON/);
    const f: any = await runClaude(opts(), spec, dir, "SYS", "MODE:fail");
    expect(f.detail).toMatch(/exit=3/);
    expect(f.detail).toMatch(/broken line2/);
  });

  it("truncates oversized output instead of filling memory", async () => {
    const r: any = await runClaude(opts(), spec, dir, "SYS", "MODE:big");
    expect(r).toMatchObject({ ok: false, reason: "other" });
  });
});

describe("runClaude: timeout", () => {
  it("aborts with TimeoutError and kills the process and its children", async () => {
    await expect(runClaude(opts({ timeoutMs: 400 }), spec, dir, "SYS", "MODE:sleep")).rejects.toBeInstanceOf(TimeoutError);
    await new Promise((r) => setTimeout(r, 200));
    const pid = Number(readFileSync(join(dir, "pid.txt"), "utf8"));
    const grandchild = Number(readFileSync(join(dir, "grandchild.txt"), "utf8"));
    expect(existsSync(join(dir, "grandchild.txt"))).toBe(true);
    expect(alive(pid)).toBe(false);
    expect(alive(grandchild)).toBe(false);
  });
});
