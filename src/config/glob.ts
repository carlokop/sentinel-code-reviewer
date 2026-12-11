const esc = (s: string) => s.replace(/[.+^$()|\\/]/g, "\\$&");

/**
 * Glob to RegExp. Unlike `path.matchesGlob`, `**` and `*` also match dot directories and files
 * (`.github/`, `.config/`), and matching ignores case: a PR author must not be able to dodge a skill with a path.
 * Supports `**`, `*`, `?`, `[abc]` / `[!abc]` and `{a,b}`.
 */
const cache = new Map<string, RegExp>();

export function globToRegExp(glob: string): RegExp {
  const hit = cache.get(glob);
  if (hit) return hit;
  let re = "";
  for (let i = 0; i < glob.length; ) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") { re += "(?:.*/)?"; i += 3; } else { re += ".*"; i += 2; }
      } else { re += "[^/]*"; i++; }
    } else if (c === "?") { re += "[^/]"; i++; }
    else if (c === "[" && glob.indexOf("]", i + 2) > i) {
      const j = glob.indexOf("]", i + 2);
      re += "[" + glob.slice(i + 1, j).replace(/^!/, "^").replace(/\\/g, "\\\\") + "]";
      i = j + 1;
    } else if (c === "{" && glob.indexOf("}", i + 1) > i) {
      const j = glob.indexOf("}", i + 1);
      re += "(?:" + glob.slice(i + 1, j).split(",").map(esc).join("|") + ")";
      i = j + 1;
    } else { re += esc(c); i++; }
  }
  const compiled = new RegExp(`^${re}$`, "i");
  cache.set(glob, compiled);
  return compiled;
}

export const globMatch = (path: string, glob: string): boolean => globToRegExp(glob).test(path);
