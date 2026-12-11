import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runClaude, TimeoutError } from "../src/claude/runner.js";

// Een nep-"claude": schrijft zijn argv, env en cwd weg en gedraagt zich naar de prompt (MODE:...).
const FAKE = `#!/usr/bin/env node
const fs = require("fs"), cp = require("child_process"), path = require("path");
const args = process.argv.slice(2);
const prompt = args[args.indexOf("-p") + 1];
fs.writeFileSync(path.join(__dirname, "seen.json"), JSON.stringify({ args, env: process.env, cwd: process.cwd() }));
fs.writeFileSync(path.join(__dirname, "pid.txt"), String(process.pid));
const good = { is_error: false, structured_output: { summary: "é".repeat(1000), findings: [], questions: [], limitations: [] } };
if (prompt === "MODE:ok") process.stdout.write(JSON.stringify(good));
else if (prompt === "MODE:sleep") { const g = cp.spawn("sleep", ["30"], { stdio: "ignore" }); fs.writeFileSync(path.join(__dirname, "grandchild.txt"), String(g.pid)); setTimeout(() => {}, 30000); }
else if (prompt === "MODE:garbage") process.stdout.write("dit is geen json");
else if (prompt === "MODE:big") process.stdout.write("x".repeat(6_000_000));
else if (prompt === "MODE:fail") { process.stderr.write("kapot\\nregel2"); process.exit(3); }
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

describe("runClaude: wat Claude mag", () => {
  it("geeft alleen Read, Grep en Glob, in restricted en safe mode", async () => {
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

  it("geeft een minimale omgeving: geen API-key, geen GitHub-token, geen geheimen van de service", async () => {
    await runClaude(opts(), spec, dir, "SYS", "MODE:ok");
    const { env } = seen();
    expect(Object.keys(env).sort()).toEqual(["CLAUDE_CODE_OAUTH_TOKEN", "DISABLE_AUTOUPDATER", "HOME", "PATH"]);
    expect(env.HOME).toBe("/some/home");
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe("tok");
  });

  it("draait in de opgegeven werkmap", async () => {
    await runClaude(opts(), spec, dir, "SYS", "MODE:ok");
    expect(seen().cwd).toBe(dir);
  });
});

describe("runClaude: uitkomst", () => {
  it("leest de gestructureerde uitvoer, ook als een UTF-8-teken over twee chunks valt", async () => {
    const r: any = await runClaude(opts(), spec, dir, "SYS", "MODE:utf8");
    expect(r.ok).toBe(true);
    expect(r.output.summary).toBe("é".repeat(1000));
  });

  it("geeft 'other' bij niet-JSON, met exitcode en stderr in de diagnose", async () => {
    const r: any = await runClaude(opts(), spec, dir, "SYS", "MODE:garbage");
    expect(r).toMatchObject({ ok: false, reason: "other" });
    expect(r.detail).toMatch(/geen JSON/);
    const f: any = await runClaude(opts(), spec, dir, "SYS", "MODE:fail");
    expect(f.detail).toMatch(/exit=3/);
    expect(f.detail).toMatch(/kapot regel2/);
  });

  it("kapt een te grote uitvoer af in plaats van het geheugen te vullen", async () => {
    const r: any = await runClaude(opts(), spec, dir, "SYS", "MODE:big");
    expect(r).toMatchObject({ ok: false, reason: "other" });
  });
});

describe("runClaude: timeout", () => {
  it("breekt af met TimeoutError en doodt het proces en zijn kinderen", async () => {
    await expect(runClaude(opts({ timeoutMs: 400 }), spec, dir, "SYS", "MODE:sleep")).rejects.toBeInstanceOf(TimeoutError);
    await new Promise((r) => setTimeout(r, 200));
    const pid = Number(readFileSync(join(dir, "pid.txt"), "utf8"));
    const grandchild = Number(readFileSync(join(dir, "grandchild.txt"), "utf8"));
    expect(existsSync(join(dir, "grandchild.txt"))).toBe(true);
    expect(alive(pid)).toBe(false);
    expect(alive(grandchild)).toBe(false);
  });
});
