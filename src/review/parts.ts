/**
 * Splits a large change into parts of 200-400 changed lines (S7). Pure logic: no git, no I/O.
 * Rules: files sorted by path (directories together); a test file goes with the file it tests; a directory that
 * does not fit is cut on a file boundary; a file that does not fit is cut on a hunk boundary; a part may leave
 * the 200-400 range only when it is one hunk.
 */

export interface Hunk { text: string; lines: number } // lines = added + deleted
export interface FilePatch { path: string; header: string; hunks: Hunk[]; lines: number }
export interface PartFile { file: FilePatch; from: number; to: number } // hunks [from, to)
export interface Part { files: PartFile[]; lines: number }

export const neededParts = (lines: number, partLines: number): number => Math.max(1, Math.ceil(lines / partLines));

function headerPath(head: string[]): string {
  const plus = head.find((l) => l.startsWith("+++ "));
  if (plus && plus !== "+++ /dev/null") return plus.slice(4).replace(/\t.*$/, "").replace(/^b\//, "");
  const minus = head.find((l) => l.startsWith("--- "));
  if (minus && minus !== "--- /dev/null") return minus.slice(4).replace(/\t.*$/, "").replace(/^a\//, "");
  const rename = head.find((l) => l.startsWith("rename to "));
  if (rename) return rename.slice(10);
  const rest = head[0]!.slice("diff --git ".length);
  const p = (rest.length - 5) / 2; // "a/P b/P" with the same path twice
  if (Number.isInteger(p) && rest === `a/${rest.slice(2, 2 + p)} b/${rest.slice(2, 2 + p)}`) return rest.slice(2, 2 + p);
  return rest.slice(rest.lastIndexOf(" b/") + 3);
}

/** Splits `git diff` output per file and hunk. The pieces joined again give the input back. */
export function splitPatch(patch: string): FilePatch[] {
  const lines = patch.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const raw: { head: string[]; hunks: string[][] }[] = [];
  for (const line of lines) {
    const cur = raw.at(-1);
    if (line.startsWith("diff --git ")) raw.push({ head: [line], hunks: [] });
    else if (!cur) continue;
    else if (line.startsWith("@@")) cur.hunks.push([line]);
    else (cur.hunks.at(-1) ?? cur.head).push(line);
  }
  return raw.map(({ head, hunks }) => {
    const hs = hunks.map((h) => ({ text: h.join("\n") + "\n", lines: h.slice(1).filter((l) => l[0] === "+" || l[0] === "-").length }));
    return { path: headerPath(head), header: head.join("\n") + "\n", hunks: hs, lines: hs.reduce((a, h) => a + h.lines, 0) };
  });
}

export function partPatch(part: Part): string {
  return part.files.map((f) => f.file.header + f.file.hunks.slice(f.from, f.to).map((h) => h.text).join("")).join("");
}

const isTest = (p: string) =>
  /(^|\/)(tests?|__tests__|spec)\//i.test(p) || /\.(test|spec)\.[^/.]+$/.test(p) || /_test\.[^/.]+$/.test(p) ||
  /(^|\/)test_[^/]+$/.test(p) || /Tests?\.[^/.]+$/.test(p);
const stem = (p: string) =>
  p.slice(p.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "").replace(/\.(test|spec)$/, "").replace(/(_test|Tests?)$/, "").replace(/^test_/, "").toLowerCase();
const dirOf = (p: string) => p.slice(0, p.lastIndexOf("/") + 1);

function cmpSegments(a: string, b: string): number {
  const x = a.split("/"), y = b.split("/");
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return x.length - y.length;
}

/** Sorted by path with each test file right behind the changed file it tests. `group` ties them together. */
function order(files: FilePatch[]): { file: FilePatch; group: string }[] {
  const sources = files.filter((f) => !isTest(f.path));
  const owner = (t: FilePatch): string => {
    const common = (p: string) => { let n = 0; while (n < Math.min(p.length, t.path.length) && p[n] === t.path[n]) n++; return n; };
    const c = sources.filter((s) => stem(s.path) === stem(t.path))
      .sort((a, b) => common(b.path) - common(a.path) || cmpSegments(a.path, b.path))[0];
    return c ? c.path : t.path;
  };
  return files
    .map((file) => ({ file, group: isTest(file.path) ? owner(file) : file.path, test: isTest(file.path) ? 1 : 0 }))
    .sort((a, b) => cmpSegments(a.group, b.group) || a.test - b.test || cmpSegments(a.file.path, b.file.path))
    .map(({ file, group }) => ({ file, group }));
}

interface Item { fi: number; h: number } // h = -1: file without hunks
interface Atom { items: Item[]; lines: number }

// Under the minimum: a part of several hunks must not happen when 200-400 is possible; a single hunk may, but only as a last resort.
const UNDER_MIN = 1e6, UNDER_SINGLE = 8, CUT_FILE = 300, CUT_GROUP = 200, CUT_DIR = 30, BALANCE = 0.01;

export function planParts(files: FilePatch[], opts: { partLines?: number; minPartLines?: number } = {}): Part[] {
  const maxL = opts.partLines ?? 400, minL = opts.minPartLines ?? 200;
  const ord = order(files);
  const total = files.reduce((a, f) => a + f.lines, 0);
  const whole = (): Part => ({ files: ord.map(({ file }) => ({ file, from: 0, to: file.hunks.length })), lines: total });
  if (total <= maxL) return [whole()];

  // Atoms: every hunk is one; lines without changed lines (binary, rename) stick to their neighbour.
  const atoms: Atom[] = [];
  const lead: Item[] = [];
  ord.forEach(({ file }, fi) => {
    const items: [Item, number][] = file.hunks.length ? file.hunks.map((h, i) => [{ fi, h: i }, h.lines]) : [[{ fi, h: -1 }, 0]];
    for (const [it, n] of items) {
      if (n > 0) atoms.push({ items: [it], lines: n });
      else if (atoms.length) atoms.at(-1)!.items.push(it);
      else lead.push(it);
    }
  });
  atoms[0]!.items.unshift(...lead);

  const n = atoms.length;
  const P = new Float64Array(n + 1);
  atoms.forEach((a, i) => (P[i + 1] = P[i]! + a.lines));
  // Penalty for cutting between atom j-1 and atom j.
  const cut = (j: number): number => {
    const a = ord[atoms[j - 1]!.items.at(-1)!.fi]!, b = ord[atoms[j]!.items[0]!.fi]!;
    return a.file === b.file ? CUT_FILE : a.group === b.group ? CUT_GROUP : dirOf(a.file.path) === dirOf(b.file.path) ? CUT_DIR : 0;
  };
  const cutCost = new Float64Array(n + 1);
  for (let j = 1; j < n; j++) cutCost[j] = cut(j);

  // The fewest parts that fit (greedy), at least ceil(N / max): a part above `max` is allowed only as one atom.
  let greedy = 0;
  for (let i = 0, s = 0; i < n; i++) {
    if (s > 0 && s + atoms[i]!.lines > maxL) { greedy++; s = 0; }
    s += atoms[i]!.lines;
    if (i === n - 1) greedy++;
  }
  const k = Math.min(n, Math.max(neededParts(total, maxL), greedy));
  const T = total / k;
  const best = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(Infinity));
  const prev = Array.from({ length: k + 1 }, () => new Int32Array(n + 1));
  best[0]![0] = 0;
  for (let p = 1; p <= k; p++) {
    for (let i = p; i <= n; i++) {
      for (let j = i - 1; j >= p - 1; j--) {
        const s = P[i]! - P[j]!;
        if (s > maxL && i - j > 1) break;
        const before = best[p - 1]![j]!;
        if (before === Infinity) continue;
        const cost = before + (j > 0 ? cutCost[j]! : 0) + (s < minL ? (minL - s) * (i - j > 1 ? UNDER_MIN : UNDER_SINGLE) : 0) + BALANCE * (s - T) ** 2;
        if (cost < best[p]![i]!) { best[p]![i] = cost; prev[p]![i] = j; }
      }
    }
  }
  const bounds: number[] = [];
  for (let p = k, i = n; p > 0; p--) { bounds.unshift(i); i = prev[p]![i]!; }

  const parts: Part[] = [];
  let from = 0;
  for (const to of bounds) {
    const items = atoms.slice(from, to).flatMap((a) => a.items);
    const out: PartFile[] = [];
    for (const it of items) {
      const last = out.at(-1);
      const file = ord[it.fi]!.file;
      if (last && last.file === file) last.to = Math.max(last.to, it.h + 1);
      else out.push({ file, from: Math.max(0, it.h), to: it.h + 1 });
    }
    parts.push({ files: out, lines: P[to]! - P[from]! });
    from = to;
  }
  return parts;
}
