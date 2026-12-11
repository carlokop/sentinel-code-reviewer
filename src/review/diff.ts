/** Parses a unified diff into, per file, the set of new-side (RIGHT) line numbers that GitHub accepts for inline comments. */
export function parseDiffLines(patch: string): Map<string, Set<number>> {
  const result = new Map<string, Set<number>>();
  let file: string | null = null;
  let newLine = 0;
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) { file = null; inHunk = false; continue; }
    if (!inHunk && line.startsWith("+++ ")) {
      const p = line.slice(4);
      file = p === "/dev/null" ? null : p.replace(/\t.*$/, "").replace(/^b\//, ""); // git appends a tab after paths with a space
      if (file && !result.has(file)) result.set(file, new Set());
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) { newLine = Number(h[1]); inHunk = true; continue; }
    if (!inHunk || !file) continue;
    if (line.startsWith("+") || line.startsWith(" ")) { result.get(file)!.add(newLine); newLine++; }
    else if (line.startsWith("-") || line.startsWith("\\")) { /* old side / no-newline marker */ }
    else if (line === "") { /* trailing */ }
  }
  return result;
}
