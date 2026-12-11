import { excludePathspecs, type Git } from "./checkout.js";

/** Manifests and lockfiles: excluded from diff.patch (noise) but needed by the dependency-audit skill. */
export const DEPENDENCY_GLOBS = [
  "package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", ".npmrc",
  "composer.json", "composer.lock", "requirements*.txt", "Pipfile", "Pipfile.lock", "poetry.lock", "pyproject.toml",
  "go.mod", "go.sum", "Cargo.toml", "Cargo.lock", "Gemfile", "Gemfile.lock",
  "*.csproj", "packages.lock.json", "Directory.Packages.props", "Directory.Build.props", "pom.xml", "build.gradle", "build.gradle.kts",
];

const MAX_CONTEXT_BYTES = 2_000_000;

export function capText(text: string, max = MAX_CONTEXT_BYTES): string {
  if (Buffer.byteLength(text) <= max) return text;
  return Buffer.from(text).subarray(0, max).toString("utf8") + "\n\n[... afgekapt: te groot ...]\n";
}

/** Per-commit patches (so a secret removed in a later commit is still visible). */
export async function commitsPatch(git: Git, spec: string, excludeGlobs: string[]): Promise<string> {
  return capText(await git.git("log", "-p", "--no-color", "--format=commit %H%n%an: %s", spec, "--", ".", ...excludePathspecs(excludeGlobs)));
}

/** Diff of manifests and lockfiles only. */
export async function dependenciesPatch(git: Git, spec: string): Promise<string> {
  const only = DEPENDENCY_GLOBS.map((g) => `:(glob)${g.includes("/") ? g : `**/${g}`}`);
  return capText(await git.git("diff", "--no-color", spec, "--", ...only), 500_000);
}
