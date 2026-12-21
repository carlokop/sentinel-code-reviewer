import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Git } from "../src/review/checkout.js";
import { capText, isTruncated, normFiles } from "../src/review/context.js";

describe("capText", () => {
  it("keeps short text and marks cut text", () => {
    expect(capText("abc", 10)).toBe("abc");
    expect(isTruncated(capText("abc", 10))).toBe(false);
    const cut = capText("x".repeat(100), 10);
    expect(isTruncated(cut)).toBe(true);
    expect(cut.length).toBeLessThan(100);
  });
});

describe("normFiles", () => {
  let git: Git;
  beforeAll(() => {
    const dir = mkdtempSync(join(tmpdir(), "norm-"));
    const sh = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "ignore" });
    sh("init", "-q");
    mkdirSync(join(dir, "docs/adr"), { recursive: true });
    mkdirSync(join(dir, "docs/slices"), { recursive: true });
    writeFileSync(join(dir, "docs/slices/SL-1.md"), "spec");
    writeFileSync(join(dir, "CLAUDE.md"), "rule: BASE");
    writeFileSync(join(dir, "GLOSSARY.md"), "term");
    writeFileSync(join(dir, "docs/adr/0001-x.md"), "decision");
    writeFileSync(join(dir, "README.md"), "no norm");
    sh("add", "-A"); sh("commit", "-q", "-m", "base");
    sh("update-ref", "refs/remotes/origin/base", "HEAD");
    // the PR head weakens the rule: the norm must still come from the base
    writeFileSync(join(dir, "CLAUDE.md"), "rule: SOFTENED");
    sh("commit", "-qam", "pr");
    git = new Git(dir);
  });
  it("reads the rule files from the base branch, not from the PR head", async () => {
    const n = await normFiles(git);
    expect(n["CLAUDE.md"]).toBe("rule: BASE");
    expect(n["GLOSSARY.md"]).toBe("term");
    expect(n["docs/adr/0001-x.md"]).toBe("decision");
    expect(n["docs/slices/SL-1.md"]).toBe("spec"); // the slice spec is part of the norm
  });
  it("skips files that do not exist and files that are no norm", async () => {
    const n = await normFiles(git);
    expect(n["AGENTS.md"]).toBeUndefined();
    expect(n["README.md"]).toBeUndefined();
  });
});
