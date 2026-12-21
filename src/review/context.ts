import { TimeoutError } from "../claude/runner.js";
import { excludePathspecs, type Git } from "./checkout.js";

/** Manifests and lockfiles: excluded from diff.patch (noise) but needed by the dependency-audit skill. */
export const DEPENDENCY_GLOBS = [
  "package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", ".npmrc",
  "composer.json", "composer.lock", "requirements*.txt", "Pipfile", "Pipfile.lock", "poetry.lock", "pyproject.toml",
  "go.mod", "go.sum", "Cargo.toml", "Cargo.lock", "Gemfile", "Gemfile.lock",
  "*.csproj", "packages.lock.json", "Directory.Packages.props", "Directory.Build.props", "pom.xml", "build.gradle", "build.gradle.kts",
];

const MAX_CONTEXT_BYTES = 2_000_000;

export const TRUNCATION_MARK = "[... truncated: too large ...]";

export function capText(text: string, max = MAX_CONTEXT_BYTES): string {
  if (Buffer.byteLength(text) <= max) return text;
  return Buffer.from(text).subarray(0, max).toString("utf8") + `\n\n${TRUNCATION_MARK}\n`;
}

export const isTruncated = (text: string): boolean => text.includes(TRUNCATION_MARK);

/**
 * The project's own rules, read from the BASE branch: a PR must not be able to soften the rule it is reviewed against.
 * What the PR changes in these files is part of the diff and becomes a question.
 */
const NORM_FILES = ["CLAUDE.md", "AGENTS.md", "CONSTRAINTS.md", "CODE_REVIEW.md", "GLOSSARY.md"];
const NORM_DIRS = ["docs/adr", "docs/slices"];
const MAX_NORM_FILES = 40;
const MAX_NORM_BYTES = 100_000;

export async function normFiles(git: Git, baseRef = "refs/remotes/origin/base"): Promise<Record<string, string>> {
  const paths = [...NORM_FILES];
  for (const d of NORM_DIRS) {
    try {
      const out = await git.git("ls-tree", "-r", "--name-only", baseRef, "--", d);
      paths.push(...out.split("\n").filter((p) => p.endsWith(".md")));
    } catch (e) { if (e instanceof TimeoutError) throw e; /* no such directory */ }
  }
  const files: Record<string, string> = {};
  for (const p of paths.slice(0, MAX_NORM_FILES)) {
    try {
      files[p] = (await git.git("show", `${baseRef}:${p}`)).slice(0, MAX_NORM_BYTES);
    } catch (e) { if (e instanceof TimeoutError) throw e; /* does not exist on the base branch */ }
  }
  return files;
}

/** Per-commit patches (so a secret removed in a later commit is still visible). */
export async function commitsPatch(git: Git, spec: string, excludeGlobs: string[]): Promise<string> {
  return capText(await git.git("log", "-p", "--no-color", "--no-textconv", "--diff-merges=first-parent", "--format=commit %H%n%an: %s", spec, "--", ".", ...excludePathspecs(excludeGlobs)));
}

/** Diff of manifests and lockfiles only. */
export async function dependenciesPatch(git: Git, spec: string): Promise<string> {
  const only = DEPENDENCY_GLOBS.map((g) => `:(glob)${g.includes("/") ? g : `**/${g}`}`);
  return capText(await git.git("diff", "--no-color", "--no-textconv", spec, "--", ...only), 500_000);
}
