import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync, lstatSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TimeoutError } from "../src/claude/runner.js";
import { checkoutPull, excludePathspecs, Git, hardenAttributes, removeSymlinks } from "../src/review/checkout.js";
import { commitsPatch } from "../src/review/context.js";

const tmp = () => mkdtempSync(join(tmpdir(), "checkout-"));
const sh = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, stdio: "ignore" });
const repo = () => { const d = tmp(); sh(d, "init", "-q", "-b", "main"); return d; };

describe("removeSymlinks", () => {
  it("removes nested links to files and directories, leaves real files and .git alone", async () => {
    const outside = tmp();
    writeFileSync(join(outside, "secret"), "secret");
    const d = tmp();
    mkdirSync(join(d, ".git"));
    mkdirSync(join(d, "a/b"), { recursive: true });
    writeFileSync(join(d, "a/real.txt"), "ok");
    symlinkSync(join(outside, "secret"), join(d, "top-link"));
    symlinkSync(join(outside, "secret"), join(d, "a/b/deep-link"));
    symlinkSync(outside, join(d, "dir-link"));
    symlinkSync(outside, join(d, ".git/keep-link"));
    await removeSymlinks(d);
    for (const p of ["top-link", "a/b/deep-link", "dir-link"]) expect(existsSync(join(d, p)), p).toBe(false);
    expect(readFileSync(join(d, "a/real.txt"), "utf8")).toBe("ok");
    expect(lstatSync(join(d, ".git/keep-link")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(outside, "secret"), "utf8")).toBe("secret");
  });
});

describe("Git", () => {
  it("passes the token only through the environment: not in .git/config, not in the remote", async () => {
    const d = repo();
    const git = new Git(d, "ghs_SUPERSECRET");
    await git.git("remote", "add", "origin", "https://github.com/o/r.git");
    expect(await git.git("config", "http.extraheader")).toMatch(/^Authorization: Basic /);
    expect(readFileSync(join(d, ".git/config"), "utf8")).not.toMatch(/SUPERSECRET|Authorization|x-access-token/);
    expect(await git.git("remote", "get-url", "origin")).not.toMatch(/SUPERSECRET/);
    // without a token there is no extra header at all
    await expect(new Git(d).git("config", "http.extraheader")).rejects.toThrow();
  });

  it("gives up on a hanging git command", async () => {
    const git = new Git(repo(), undefined, { timeoutMs: 300 });
    await expect(git.git("hash-object", "--stdin")).rejects.toThrow();
  });

  it("never lets a call run past the deadline: a slow call is cut at the deadline, not after its own timeout", async () => {
    const git = new Git(repo(), undefined, { timeoutMs: 60_000 });
    git.deadline = Date.now() + 300;
    const t0 = Date.now();
    await expect(git.git("hash-object", "--stdin")).rejects.toBeInstanceOf(TimeoutError);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
  it("fails at once when the deadline has passed, without running git, also through ok()", async () => {
    const git = new Git(repo(), undefined);
    git.deadline = Date.now() - 1;
    await expect(git.git("--version")).rejects.toBeInstanceOf(TimeoutError);
    await expect(git.ok("--version")).rejects.toBeInstanceOf(TimeoutError);
  });

  it("uses a home outside the checkout when asked", () => {
    const d = repo();
    expect(new Git(d, undefined, { home: "/elsewhere" }).home).toBe("/elsewhere");
    expect(new Git(d).home).toBe(d);
  });
});

describe("excludePathspecs", () => {
  it("excludes by name anywhere, and by path when the glob has a slash", () => {
    expect(excludePathspecs(["*.min.js", "dist/**"])).toEqual([":(exclude,glob)**/*.min.js", ":(exclude,glob)dist/**"]);
  });
});

describe("hardenAttributes", () => {
  it("keeps the diff visible when the PR marks files as -diff or binary", async () => {
    const d = repo();
    writeFileSync(join(d, "a.txt"), "hello\n");
    sh(d, "add", "-A"); sh(d, "commit", "-qm", "base");
    sh(d, "branch", "base0");
    writeFileSync(join(d, ".gitattributes"), "* -diff\n*.txt binary\n");
    writeFileSync(join(d, "a.txt"), "password=SECRET123\n");
    sh(d, "add", "-A"); sh(d, "commit", "-qm", "pr");
    const git = new Git(d);
    expect(await git.git("diff", "base0..HEAD", "--", "a.txt")).toMatch(/Binary files/); // the attack works without the fix
    await hardenAttributes(git);
    expect(await git.git("diff", "base0..HEAD", "--", "a.txt")).toMatch(/\+password=SECRET123/);
    expect(await commitsPatch(git, "base0..HEAD", [])).toMatch(/\+password=SECRET123/);
  });

  it("still treats real binary files as binary", async () => {
    const d = repo();
    writeFileSync(join(d, "a.txt"), "x\n");
    sh(d, "add", "-A"); sh(d, "commit", "-qm", "base"); sh(d, "branch", "base0");
    writeFileSync(join(d, "b.bin"), Buffer.from([0, 1, 2, 0, 255, 0, 3]));
    sh(d, "add", "-A"); sh(d, "commit", "-qm", "bin");
    const git = new Git(d);
    await hardenAttributes(git);
    expect(await git.git("diff", "base0..HEAD", "--", "b.bin")).toMatch(/Binary files/);
  });
});

describe("commitsPatch", () => {
  it("shows what only a merge commit changed", async () => {
    const d = repo();
    writeFileSync(join(d, "f.txt"), "a\n"); sh(d, "add", "-A"); sh(d, "commit", "-qm", "base"); sh(d, "branch", "base0");
    sh(d, "checkout", "-q", "-b", "x"); writeFileSync(join(d, "f.txt"), "b\n"); sh(d, "commit", "-qam", "x");
    sh(d, "checkout", "-q", "main"); writeFileSync(join(d, "g.txt"), "g\n"); sh(d, "add", "-A"); sh(d, "commit", "-qm", "main");
    sh(d, "merge", "--no-commit", "--no-ff", "-q", "x");
    writeFileSync(join(d, "f.txt"), "EVIL-ONLY-IN-MERGE\n");
    sh(d, "commit", "-qam", "merge");
    expect(await commitsPatch(new Git(d), "base0..HEAD", [])).toMatch(/EVIL-ONLY-IN-MERGE/);
  });
});

describe("checkoutPull", () => {
  // A sha1 checkout cannot fetch from a sha256 repo ("mismatched algorithms"): the checkout must follow the source.
  for (const format of ["sha1", "sha256"] as const) {
    it(`checks out the PR head of a ${format} repo`, async () => {
      const src = tmp();
      sh(src, "init", "-q", "-b", "main", `--object-format=${format}`);
      writeFileSync(join(src, "a.txt"), "base\n");
      sh(src, "add", "-A"); sh(src, "commit", "-qm", "base");
      writeFileSync(join(src, "a.txt"), "pr\n");
      sh(src, "commit", "-qam", "pr");
      const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: src }).toString().trim();
      sh(src, "update-ref", "refs/pull/7/head", head);
      sh(src, "reset", "-q", "--hard", "HEAD~1");
      const dst = tmp();
      await checkoutPull(new Git(dst), `file://${src}`, "main", 7, head);
      expect(readFileSync(join(dst, "a.txt"), "utf8")).toBe("pr\n");
    });
  }
});
