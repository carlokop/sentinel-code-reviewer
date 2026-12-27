import Database from "better-sqlite3";
import type { Effort, ReviewType } from "../types.js";

export interface Job {
  id: number;
  repo: string; // owner/name
  pr: number;
  installation: number;
  type: ReviewType;
  modelAlias: string | null;
  effort: Effort | null;
  parts: number | null; // maxParts override of this job; null = the configured maxParts
  prOnly: boolean; // see Command
  exclude: string[];
  headSha: string | null; // head the job reviews; set once the job has read the PR (for the restart notice)
  commentId: number;
  commentKind: "issue" | "review";
  reactionId: number | null;
}

export class JobStore {
  readonly db: Database.Database;
  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo TEXT NOT NULL, pr INTEGER NOT NULL, installation INTEGER NOT NULL,
        type TEXT NOT NULL, model_alias TEXT, effort TEXT,
        comment_id INTEGER NOT NULL, comment_kind TEXT NOT NULL, reaction_id INTEGER,
        status TEXT NOT NULL DEFAULT 'queued', created_at INTEGER NOT NULL, error TEXT
      );
    `);
    // Databases from before these columns lack them: add each once (existing jobs get NULL).
    const have = (this.db.pragma("table_info(jobs)") as { name: string }[]).map((c) => c.name);
    for (const [col, type] of [["parts", "INTEGER"], ["head_sha", "TEXT"], ["range_opts", "TEXT"]] as const)
      if (!have.includes(col)) this.db.exec(`ALTER TABLE jobs ADD COLUMN ${col} ${type}`);
  }

  /** true if this delivery is new; false if it was seen before (dedupe on X-GitHub-Delivery). */
  markDelivery(id: string, now = Date.now()): boolean {
    return this.db.prepare("INSERT OR IGNORE INTO deliveries (id, at) VALUES (?, ?)").run(id, now).changes === 1;
  }
  pruneDeliveries(olderThanMs: number, now = Date.now()): void {
    this.db.prepare("DELETE FROM deliveries WHERE at < ?").run(now - olderThanMs);
  }

  /** Same repo/pr/type/model/effort/parts/range options already queued or running -> null (dedupe). */
  enqueue(j: Omit<Job, "id" | "reactionId" | "parts" | "headSha" | "prOnly" | "exclude"> & { parts?: number | null; prOnly?: boolean; exclude?: string[] }, now = Date.now()): number | null {
    const opts = j.prOnly || j.exclude?.length ? JSON.stringify({ prOnly: !!j.prOnly, exclude: j.exclude ?? [] }) : null;
    const dup = this.db.prepare(
      `SELECT id FROM jobs WHERE status IN ('queued','running') AND repo=? AND pr=? AND type=?
         AND model_alias IS ? AND effort IS ? AND parts IS ? AND range_opts IS ?`,
    ).get(j.repo, j.pr, j.type, j.modelAlias, j.effort, j.parts ?? null, opts);
    if (dup) return null;
    const r = this.db.prepare(
      `INSERT INTO jobs (repo, pr, installation, type, model_alias, effort, parts, range_opts, comment_id, comment_kind, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(j.repo, j.pr, j.installation, j.type, j.modelAlias, j.effort, j.parts ?? null, opts, j.commentId, j.commentKind, now);
    return Number(r.lastInsertRowid);
  }

  setHead(id: number, sha: string): void {
    this.db.prepare("UPDATE jobs SET head_sha=? WHERE id=?").run(sha, id);
  }

  setReaction(id: number, reactionId: number | null): void {
    this.db.prepare("UPDATE jobs SET reaction_id=? WHERE id=?").run(reactionId, id);
  }

  reactionOf(id: number): number | null {
    return ((this.db.prepare("SELECT reaction_id r FROM jobs WHERE id=?").get(id) as any)?.r ?? null);
  }
  statusOf(id: number): string | null {
    return ((this.db.prepare("SELECT status s FROM jobs WHERE id=?").get(id) as any)?.s ?? null);
  }

  /** Claims the oldest queued job whose PR has no running job (lock per PR and type: a code and a security review of one PR may run side by side). */
  claim(): Job | null {
    const row = this.db.prepare(
      `SELECT * FROM jobs q WHERE status='queued'
         AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.status='running' AND r.repo=q.repo AND r.pr=q.pr AND r.type=q.type)
       ORDER BY id LIMIT 1`,
    ).get() as any;
    if (!row) return null;
    this.db.prepare("UPDATE jobs SET status='running' WHERE id=?").run(row.id);
    return toJob(row);
  }

  finish(id: number, status: "done" | "failed", error?: string): void {
    this.db.prepare("UPDATE jobs SET status=?, error=? WHERE id=?").run(status, error ?? null, id);
  }

  /** On startup: running jobs died with the old process -> failed (returned so an error comment can be posted). */
  failRunning(): Job[] {
    const rows = this.db.prepare("SELECT * FROM jobs WHERE status='running'").all() as any[];
    this.db.prepare("UPDATE jobs SET status='failed', error='restart' WHERE status='running'").run();
    return rows.map(toJob);
  }

  prune(olderThanMs: number, now = Date.now()): void {
    this.db.prepare("DELETE FROM jobs WHERE status IN ('done','failed') AND created_at < ?").run(now - olderThanMs);
  }
}

function toJob(r: any): Job {
  const opts = r.range_opts ? JSON.parse(r.range_opts) : null;
  return {
    prOnly: opts?.prOnly ?? false, exclude: opts?.exclude ?? [],
    id: r.id, repo: r.repo, pr: r.pr, installation: r.installation, type: r.type,
    modelAlias: r.model_alias, effort: r.effort, parts: r.parts ?? null, headSha: r.head_sha ?? null, commentId: r.comment_id,
    commentKind: r.comment_kind, reactionId: r.reaction_id,
  };
}
