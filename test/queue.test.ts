import Database from "better-sqlite3";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JobStore } from "../src/queue/db.js";
import { Worker } from "../src/queue/worker.js";

const job = (o: any = {}) => ({ repo: "o/r", pr: 1, installation: 9, type: "code" as const, modelAlias: null, effort: null, commentId: 5, commentKind: "issue" as const, ...o });

describe("JobStore", () => {
  it("dedupes deliveries", () => {
    const s = new JobStore(":memory:");
    expect(s.markDelivery("d1")).toBe(true);
    expect(s.markDelivery("d1")).toBe(false);
    s.pruneDeliveries(1000, Date.now() + 5000);
    expect(s.markDelivery("d1")).toBe(true);
  });
  it("dedupes the same active job but not a different override", () => {
    const s = new JobStore(":memory:");
    expect(s.enqueue(job())).not.toBeNull();
    expect(s.enqueue(job())).toBeNull();
    expect(s.enqueue(job({ modelAlias: "sonnet_55" }))).not.toBeNull();
    expect(s.enqueue(job({ type: "security" }))).not.toBeNull();
  });
  it("allows the same job again once the earlier one finished", () => {
    const s = new JobStore(":memory:");
    const id = s.enqueue(job())!;
    s.claim();
    s.finish(id, "done");
    expect(s.enqueue(job())).not.toBeNull();
  });
  it("locks per PR and type: code and security of one PR run side by side", () => {
    const s = new JobStore(":memory:");
    s.enqueue(job());
    s.enqueue(job({ type: "security" }));
    s.enqueue(job({ pr: 2 }));
    expect(s.claim()).toMatchObject({ pr: 1, type: "code" });
    expect(s.claim()).toMatchObject({ pr: 1, type: "security" });
    expect(s.claim()).toMatchObject({ pr: 2 });
    expect(s.claim()).toBeNull();
  });
  it("does not start a second job of the same type for one PR", () => {
    const s = new JobStore(":memory:");
    s.enqueue(job());
    s.enqueue(job({ modelAlias: "sonnet_55" }));
    s.claim();
    expect(s.claim()).toBeNull();
  });
  it("fails running jobs on recovery and keeps queued ones", () => {
    const s = new JobStore(":memory:");
    s.enqueue(job());
    s.enqueue(job({ pr: 2 }));
    s.claim();
    expect(s.failRunning()).toHaveLength(1);
    expect(s.claim()).toMatchObject({ pr: 2 });
  });
});

describe("JobStore: parts override", () => {
  it("stores the range options and does not dedupe a request with other ones", () => {
    const s = new JobStore(":memory:");
    expect(s.enqueue(job({ prOnly: true, exclude: ["a/**"] }))).not.toBeNull();
    expect(s.enqueue(job({ prOnly: true, exclude: ["a/**"] }))).toBeNull();
    expect(s.enqueue(job())).not.toBeNull();
    expect(s.claim()).toMatchObject({ prOnly: true, exclude: ["a/**"] });
  });
  it("stores parts on the job and null without it", () => {
    const s = new JobStore(":memory:");
    s.enqueue(job({ parts: 4 }));
    s.enqueue(job({ pr: 2 }));
    expect(s.claim()).toMatchObject({ pr: 1, parts: 4 });
    expect(s.claim()).toMatchObject({ pr: 2, parts: null });
  });
  it("does not dedupe a request with another parts value", () => {
    const s = new JobStore(":memory:");
    expect(s.enqueue(job({ parts: 4 }))).not.toBeNull();
    expect(s.enqueue(job({ parts: 4 }))).toBeNull();
    expect(s.enqueue(job({ parts: 5 }))).not.toBeNull();
    expect(s.enqueue(job())).not.toBeNull();
  });
  it("migrates a database from before the parts column without losing jobs", () => {
    const dir = mkdtempSync(join(tmpdir(), "mig-"));
    const path = join(dir, "old.db");
    const old = new Database(path);
    old.exec(`CREATE TABLE jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, repo TEXT NOT NULL, pr INTEGER NOT NULL, installation INTEGER NOT NULL,
      type TEXT NOT NULL, model_alias TEXT, effort TEXT, comment_id INTEGER NOT NULL, comment_kind TEXT NOT NULL, reaction_id INTEGER,
      status TEXT NOT NULL DEFAULT 'queued', created_at INTEGER NOT NULL, error TEXT);
      INSERT INTO jobs (repo, pr, installation, type, comment_id, comment_kind, created_at) VALUES ('o/r', 3, 1, 'code', 5, 'issue', 1);`);
    old.close();
    const s = new JobStore(path);
    expect(s.claim()).toMatchObject({ pr: 3, parts: null });
    s.db.close();
    expect(() => new JobStore(path).db.close()).not.toThrow(); // a second start does not try to add the column again
  });
});

describe("JobStore: reviewed head", () => {
  it("keeps the head sha set by the job and returns it when a running job is failed", () => {
    const s = new JobStore(":memory:");
    const a = s.enqueue(job())!;
    s.enqueue(job({ pr: 2 }));
    s.claim(); s.claim();
    s.setHead(a, "abc1234");
    const failed = s.failRunning();
    expect(failed.find((j) => j.pr === 1)!.headSha).toBe("abc1234");
    expect(failed.find((j) => j.pr === 2)!.headSha).toBeNull();
  });
  it("adds head_sha to a database that has parts but not head_sha", () => {
    const dir = mkdtempSync(join(tmpdir(), "mig2-"));
    const path = join(dir, "old.db");
    const old = new Database(path);
    old.exec(`CREATE TABLE jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, repo TEXT NOT NULL, pr INTEGER NOT NULL, installation INTEGER NOT NULL,
      type TEXT NOT NULL, model_alias TEXT, effort TEXT, comment_id INTEGER NOT NULL, comment_kind TEXT NOT NULL, reaction_id INTEGER,
      status TEXT NOT NULL DEFAULT 'queued', created_at INTEGER NOT NULL, error TEXT, parts INTEGER);
      INSERT INTO jobs (repo, pr, installation, type, comment_id, comment_kind, created_at, parts) VALUES ('o/r', 3, 1, 'code', 5, 'issue', 1, 4);`);
    old.close();
    const s = new JobStore(path);
    expect(s.claim()).toMatchObject({ pr: 3, parts: 4, headSha: null });
    s.db.close();
  });
});

describe("JobStore housekeeping and dedupe key", () => {
  it("keeps recent deliveries when pruning, so a replay is still refused", () => {
    const s = new JobStore(":memory:");
    s.markDelivery("old", 1000);
    s.markDelivery("new", 9000);
    s.pruneDeliveries(5000, 10_000);
    expect(s.markDelivery("new")).toBe(false);
    expect(s.markDelivery("old")).toBe(true);
  });
  it("prunes only finished jobs that are old enough", () => {
    const s = new JobStore(":memory:");
    const done = s.enqueue(job({ pr: 1 }), 1000)!;
    s.enqueue(job({ pr: 2 }), 1000); // queued, old
    const running = s.enqueue(job({ pr: 3 }), 1000)!;
    s.enqueue(job({ pr: 4 }), 9000);
    s.claim(); s.finish(done, "done"); // pr 1
    s.claim(); // pr 2 running now
    s.prune(5000, 10_000);
    const ids = (s.db.prepare("SELECT id FROM jobs ORDER BY id").all() as any[]).map((r) => r.id);
    expect(ids).not.toContain(done);
    expect(ids).toContain(running); // queued or running jobs are never pruned
    expect(ids).toHaveLength(3);
  });
  it("treats another repo or another effort as a different job", () => {
    const s = new JobStore(":memory:");
    expect(s.enqueue(job())).not.toBeNull();
    expect(s.enqueue(job({ repo: "o/other" }))).not.toBeNull();
    expect(s.enqueue(job({ effort: "high" }))).not.toBeNull();
    expect(s.enqueue(job({ effort: "high" }))).toBeNull();
  });
});

describe("Worker", () => {
  const settle = () => new Promise((r) => setTimeout(r, 20));
  it("marks a failing job failed with its message and carries on with the next", async () => {
    const s = new JobStore(":memory:");
    const a = s.enqueue(job({ pr: 1 }))!;
    const b = s.enqueue(job({ pr: 2 }))!;
    const logs: string[] = [];
    const w = new Worker(s, 1, async (j) => { if (j.pr === 1) throw new Error("broken"); }, (m) => logs.push(m));
    w.kick();
    await settle();
    expect(s.statusOf(a)).toBe("failed");
    expect((s.db.prepare("SELECT error FROM jobs WHERE id=?").get(a) as any).error).toBe("broken");
    expect(s.statusOf(b)).toBe("done");
    expect(logs.join()).toMatch(/broken/);
  });
  it("never runs more jobs at once than the concurrency", async () => {
    const s = new JobStore(":memory:");
    for (let pr = 1; pr <= 4; pr++) s.enqueue(job({ pr }));
    let now = 0, max = 0;
    const w = new Worker(s, 2, async () => { now++; max = Math.max(max, now); await new Promise((r) => setTimeout(r, 10)); now--; });
    w.kick(); w.kick();
    await new Promise((r) => setTimeout(r, 100));
    expect(max).toBe(2);
    expect(s.statusOf(4)).toBe("done");
  });
  it("waits for running jobs on drain", async () => {
    const s = new JobStore(":memory:");
    const id = s.enqueue(job())!;
    let finished = false;
    const w = new Worker(s, 1, async () => { await new Promise((r) => setTimeout(r, 50)); finished = true; });
    w.kick();
    await w.drain();
    expect(finished).toBe(true);
    expect(s.statusOf(id)).toBe("done");
  });
});
