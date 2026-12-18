import { execFile } from "node:child_process";
import { lstat, mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { TimeoutError } from "../claude/runner.js";

const run = promisify(execFile);

export interface GitOptions {
  /** HOME for git: keep it outside the (untrusted) checkout, so git never reads config or credentials from the PR. */
  home?: string;
  timeoutMs?: number;
}

export class Git {
  readonly home: string;
  /** Epoch ms after which no call may still run (the setup block): each call gets min(own timeout, time left). */
  deadline?: number;
  private readonly timeoutMs: number;
  constructor(readonly cwd: string, private token?: string, opts: GitOptions = {}) {
    this.home = opts.home ?? cwd;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  private env() {
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? "",
      HOME: this.home,
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_ATTR_NOSYSTEM: "1",
    };
    if (this.token) {
      // Via env, not argv/.git/config: the token is never written to disk or visible in `ps`.
      const basic = Buffer.from(`x-access-token:${this.token}`).toString("base64");
      env.GIT_CONFIG_COUNT = "1";
      env.GIT_CONFIG_KEY_0 = "http.extraheader";
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basic}`;
    }
    return env;
  }

  async git(...args: string[]): Promise<string> {
    const left = this.deadline === undefined ? Infinity : this.deadline - Date.now();
    if (left <= 0) throw new TimeoutError("setup-timeout");
    try {
      const { stdout } = await run(
        "git",
        ["-c", "core.hooksPath=/dev/null", "-c", "core.attributesFile=/dev/null", "-c", "core.quotePath=false", ...args],
        { cwd: this.cwd, env: this.env(), maxBuffer: 64 * 1024 * 1024, timeout: Math.min(this.timeoutMs, left), killSignal: "SIGKILL" },
      );
      return stdout;
    } catch (e) {
      if (this.deadline !== undefined && Date.now() >= this.deadline) throw new TimeoutError("setup-timeout");
      throw e;
    }
  }

  async ok(...args: string[]): Promise<boolean> {
    try { await this.git(...args); return true; } catch (e) { if (e instanceof TimeoutError) throw e; return false; }
  }
}

/** Partial clone of the base repo + refs/pull/N/head (works for forks too); detached checkout of the head. */
export async function checkoutPull(g: Git, repoUrl: string, baseRef: string, pr: number, head: string): Promise<void> {
  // A sha1 repo cannot fetch from a sha256 one ("mismatched algorithms"); the head's length tells which the source uses.
  await g.git("init", "-q", `--object-format=${head.length === 64 ? "sha256" : "sha1"}`);
  await g.git("remote", "add", "origin", repoUrl);
  await g.git("fetch", "-q", "--filter=blob:none", "origin",
    `+refs/heads/${baseRef}:refs/remotes/origin/base`, `+refs/pull/${pr}/head:refs/remotes/origin/pr`);
  await g.git("checkout", "-q", "--detach", head);
  await removeSymlinks(g.cwd);
  await hardenAttributes(g);
}

/**
 * A PR can ship a .gitattributes that marks files `-diff` or `binary`, so `git diff` shows only "Binary files differ"
 * (and a removed secret stays invisible). `.git/info/attributes` outranks every .gitattributes: reset `diff` to
 * "unspecified" there, so git falls back to its own binary detection.
 */
export async function hardenAttributes(g: Git): Promise<void> {
  await mkdir(join(g.cwd, ".git", "info"), { recursive: true });
  await writeFile(join(g.cwd, ".git", "info", "attributes"), "* !diff\n");
}

/** Symlinks in an untrusted repo could point at service files (e.g. secrets); drop them all. */
export async function removeSymlinks(dir: string): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === ".git") continue;
    const p = join(dir, e.name);
    if ((await lstat(p)).isSymbolicLink()) await unlink(p);
    else if (e.isDirectory()) await removeSymlinks(p);
  }
}

export function excludePathspecs(globs: string[]): string[] {
  return globs.map((g) => `:(exclude,glob)${g.includes("/") ? g : `**/${g}`}`);
}
