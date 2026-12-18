import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JobStore, type Job } from "../src/queue/db.js";

// server.ts runs everything on import, so we set up the environment first and mock only
// the outside world (GitHub and the Claude job). Router, signature, dedupe and queue are real.
const h = vi.hoisted(() => ({
  gh: {
    token: vi.fn(),
    getPull: vi.fn(),
    listReviews: vi.fn(),
    createReview: vi.fn(),
    comment: vi.fn(async () => {}),
    react: vi.fn(async () => 99 as number | null),
    unreact: vi.fn(async () => {}),
  },
  runJob: vi.fn(async (_job: unknown) => {}),
}));
vi.mock("../src/github/client.js", () => ({ createGithubClient: () => h.gh }));
vi.mock("../src/review/job.js", () => ({ runJob: h.runJob }));

const SECRET = "test-webhook-secret";
let base: string;
let dbPath: string;
let workDir: string;
let inspect: JobStore;
let startupComments: unknown[][] = [];

const sign = (raw: string, secret = SECRET) => "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");

const freePort = () =>
  new Promise<number>((res, rej) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
    s.on("error", rej);
  });

const payload = (o: { pr?: number; body?: string; commentId?: number; login?: string } = {}) => ({
  action: "created",
  issue: { number: o.pr ?? 5, state: "open", pull_request: {} },
  comment: {
    id: o.commentId ?? 1000,
    body: o.body ?? "@sentinel code review",
    user: { login: o.login ?? "carlokop", type: "User" },
    author_association: "OWNER",
  },
  repository: { full_name: "carlokop/demo" },
  installation: { id: 7 },
  sender: { type: "User" },
});

let n = 0;
async function post(body: unknown, opts: { signature?: string | null; delivery?: string | null; event?: string } = {}) {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { "content-type": "application/json", "x-github-event": opts.event ?? "issue_comment" };
  if (opts.delivery !== null) headers["x-github-delivery"] = opts.delivery ?? `d-${++n}`;
  if (opts.signature !== null) headers["x-hub-signature-256"] = opts.signature ?? sign(raw);
  return fetch(`${base}/webhooks/github`, { method: "POST", headers, body: raw });
}

const waitFor = async (cond: () => boolean, ms = 2000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("waitFor: timeout");
    await new Promise((r) => setTimeout(r, 10));
  }
};
const jobs = () => inspect.db.prepare("SELECT * FROM jobs ORDER BY id").all() as any[];
const deferred = <T = void>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), "sentinel-server-"));
  dbPath = join(root, "test.db");
  workDir = join(root, "work");
  mkdirSync(join(workDir, "job-stale"), { recursive: true });
  mkdirSync(join(workDir, "keep-me"));

  // A job that was "running" when the previous process died: must become failed on startup, with a notice.
  const seed = new JobStore(dbPath);
  seed.enqueue({ repo: "carlokop/old", pr: 1, installation: 7, type: "code", modelAlias: null, effort: null, commentId: 1, commentKind: "issue" });
  seed.claim();
  const withHead = seed.enqueue({ repo: "carlokop/old2", pr: 2, installation: 7, type: "security", modelAlias: null, effort: null, commentId: 2, commentKind: "issue" })!;
  seed.claim();
  seed.setHead(withHead, "b".repeat(40));
  seed.db.close();

  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  Object.assign(process.env, {
    CONFIG_DIR: resolve(import.meta.dirname, "../config"),
    APP_SLUG: "sentinel",
    APP_ID: "1",
    ALLOWED_USERS: "carlokop",
    WEBHOOK_SECRET: SECRET,
    APP_PRIVATE_KEY: "x",
    CLAUDE_CODE_OAUTH_TOKEN: "x",
    DB_PATH: dbPath,
    WORK_DIR: workDir,
    PORT: String(port),
    CONCURRENCY: "1",
    RATE_LIMIT_PER_MIN: "200",
  });
  await import("../src/server.js");
  inspect = new JobStore(dbPath);
  startupComments = [...h.gh.comment.mock.calls];
});

afterAll(() => inspect?.db.close());

beforeEach(() => {
  h.gh.comment.mockClear();
  h.gh.react.mockClear().mockImplementation(async () => 99);
  h.gh.unreact.mockClear();
  h.runJob.mockClear().mockImplementation(async () => {});
});

describe("startup", () => {
  it("cleans up old job directories and leaves other directories alone", () => {
    expect(existsSync(join(workDir, "job-stale"))).toBe(false);
    expect(existsSync(join(workDir, "keep-me"))).toBe(true);
  });

  it("marks a job that was running as failed and reports that in the PR", () => {
    const old = jobs().find((j) => j.repo === "carlokop/old");
    expect(old.status).toBe("failed");
    expect(startupComments).toEqual([
      [7, "carlokop/old", 1, expect.stringContaining("restarted")],
      [7, "carlokop/old2", 2, expect.stringContaining("restarted")],
    ]);
    // the sha the job stored; without a stored sha the plain text goes out (no lookup of the current head)
    expect(String(startupComments[0]![3])).not.toContain("<!--");
    expect(String(startupComments[1]![3]).endsWith(`<!-- sentinel:error=restart;type=security;sha=${"b".repeat(40)} -->`)).toBe(true);
    expect(h.gh.getPull).not.toHaveBeenCalled();
  });
});

describe("GET /healthz", () => {
  it("returns 200", async () => {
    const r = await fetch(`${base}/healthz`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });
});

describe("POST /webhooks/github: signature", () => {
  const before = () => jobs().length;

  it.each([
    ["is missing", null],
    ["is wrong", "sha256=" + "0".repeat(64)],
    ["was made with a different key", sign(JSON.stringify(payload()), "other-key")],
    ["has no sha256= prefix", "abc"],
  ])("returns 401 and does nothing when the signature %s", async (_n, signature) => {
    const count = before();
    const r = await post(payload(), { signature });
    expect(r.status).toBe(401);
    await new Promise((res) => setTimeout(res, 50));
    expect(jobs().length).toBe(count);
    expect(h.gh.react).not.toHaveBeenCalled();
    expect(h.gh.comment).not.toHaveBeenCalled();
  });

  it("does not consume the delivery ID on a wrong signature", async () => {
    const d = "reuse-after-401";
    expect((await post(payload({ pr: 30 }), { delivery: d, signature: "sha256=" + "0".repeat(64) })).status).toBe(401);
    expect((await post(payload({ pr: 30 }), { delivery: d })).status).toBe(202);
    await waitFor(() => jobs().some((j) => j.pr === 30));
  });

  it("returns 202 and does nothing without a delivery header", async () => {
    const count = before();
    const r = await post(payload({ pr: 31 }), { delivery: null });
    expect(r.status).toBe(202);
    await new Promise((res) => setTimeout(res, 50));
    expect(jobs().length).toBe(count);
  });
});

describe("POST /webhooks/github: processing", () => {
  it("queues a valid command, reacts with 👀 and starts the job", async () => {
    const r = await post(payload({ pr: 10, commentId: 1010 }));
    expect(r.status).toBe(202);
    await waitFor(() => h.runJob.mock.calls.length === 1);
    const job = h.runJob.mock.calls[0]![0] as Job;
    expect(job).toMatchObject({ repo: "carlokop/demo", pr: 10, type: "code", installation: 7, commentId: 1010, commentKind: "issue" });
    expect(h.gh.react).toHaveBeenCalledWith(7, "carlokop/demo", "issue", 1010);
    await waitFor(() => jobs().find((j) => j.pr === 10)?.status === "done");
    expect(jobs().find((j) => j.pr === 10).reaction_id).toBe(99);
  });

  it("hands parts=<n> from the command to the job, and null without it", async () => {
    await post(payload({ pr: 40, commentId: 1040, body: "@sentinel code review parts=5" }));
    await waitFor(() => h.runJob.mock.calls.length === 1);
    expect(h.runJob.mock.calls[0]![0]).toMatchObject({ pr: 40, parts: 5 });
    await waitFor(() => jobs().find((j) => j.pr === 40)?.status === "done");
    h.runJob.mockClear();
    await post(payload({ pr: 41, commentId: 1041 }));
    await waitFor(() => h.runJob.mock.calls.length === 1);
    expect(h.runJob.mock.calls[0]![0]).toMatchObject({ pr: 41, parts: null });
  });

  it("processes the same delivery only once", async () => {
    const body = payload({ pr: 11, commentId: 1011 });
    const first = await post(body, { delivery: "dup-1" });
    const second = await post(body, { delivery: "dup-1" });
    expect([first.status, second.status]).toEqual([202, 202]);
    await waitFor(() => jobs().some((j) => j.pr === 11 && j.status === "done"));
    await new Promise((res) => setTimeout(res, 50));
    expect(jobs().filter((j) => j.pr === 11)).toHaveLength(1);
    expect(h.runJob).toHaveBeenCalledTimes(1);
  });

  it("replies in the PR on an invalid option and queues nothing", async () => {
    const r = await post(payload({ pr: 12, body: "@sentinel code review nonsense" }));
    expect(r.status).toBe(202);
    await waitFor(() => h.gh.comment.mock.calls.length === 1);
    expect(h.gh.comment).toHaveBeenCalledWith(7, "carlokop/demo", 12, expect.stringContaining("unknown option"));
    expect(jobs().some((j) => j.pr === 12)).toBe(false);
  });

  it("ignores a user who is not on the allowlist", async () => {
    const count = jobs().length;
    const r = await post(payload({ pr: 13, login: "outsider" }));
    expect(r.status).toBe(202);
    await new Promise((res) => setTimeout(res, 50));
    expect(jobs().length).toBe(count);
    expect(h.gh.react).not.toHaveBeenCalled();
  });

  it("ignores an unknown event type", async () => {
    const count = jobs().length;
    expect((await post(payload({ pr: 14 }), { event: "push" })).status).toBe(202);
    await new Promise((res) => setTimeout(res, 50));
    expect(jobs().length).toBe(count);
  });

  it("skips a malformed JSON body without crashing", async () => {
    const raw = "{not-json";
    const r = await fetch(`${base}/webhooks/github`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "issue_comment", "x-github-delivery": "bad-json", "x-hub-signature-256": sign(raw) },
      body: raw,
    });
    expect(r.status).toBe(202);
    await new Promise((res) => setTimeout(res, 50));
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });

  it("rejects a content type other than application/json", async () => {
    const raw = JSON.stringify(payload());
    const r = await fetch(`${base}/webhooks/github`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-hub-signature-256": sign(raw) },
      body: raw,
    });
    expect(r.status).toBe(415);
  });

  it("carries on when the 👀 reaction fails", async () => {
    h.gh.react.mockImplementation(async () => { throw new Error("403"); });
    expect((await post(payload({ pr: 15, commentId: 1015 }))).status).toBe(202);
    await waitFor(() => jobs().some((j) => j.pr === 15 && j.status === "done"));
    expect(jobs().find((j) => j.pr === 15).reaction_id).toBeNull();
    expect(h.gh.unreact).not.toHaveBeenCalled();
  });

  it("cleans up the 👀 itself when the job had already finished before the reaction existed (race)", async () => {
    // J1 keeps the only worker busy. J2 is queued, but its react() is still in flight.
    const hold = deferred();
    h.runJob.mockImplementationOnce(async () => { await hold.promise; });
    expect((await post(payload({ pr: 20, commentId: 2020 }))).status).toBe(202);
    await waitFor(() => h.runJob.mock.calls.length === 1);

    const reactDone = deferred<number>();
    h.gh.react.mockImplementationOnce(() => reactDone.promise);
    expect((await post(payload({ pr: 21, commentId: 2021 }))).status).toBe(202);
    await waitFor(() => jobs().some((j) => j.pr === 21));
    expect(jobs().find((j) => j.pr === 21).status).toBe("queued");

    // J1 ends, the worker picks up J2 and finishes it, before the reaction exists.
    hold.resolve();
    await waitFor(() => jobs().find((j) => j.pr === 21)?.status === "done");
    expect(h.gh.unreact).not.toHaveBeenCalled();

    reactDone.resolve(555);
    await waitFor(() => h.gh.unreact.mock.calls.length === 1);
    expect(h.gh.unreact).toHaveBeenCalledWith(7, "carlokop/demo", "issue", 2021, 555);
  });
});

describe("POST /webhooks/github: limits", () => {
  const postRaw = (raw: string, signature: string, delivery: string) =>
    fetch(`${base}/webhooks/github`, { method: "POST", headers: { "content-type": "application/json", "x-github-event": "issue_comment", "x-github-delivery": delivery, "x-hub-signature-256": signature }, body: raw });

  it("computes the signature over the raw bytes, not over re-serialised JSON", async () => {
    // Different whitespace, an escaped slash and a non-ASCII character: JSON.stringify(JSON.parse(raw)) would come out differently here.
    const raw = JSON.stringify({ ...payload({ pr: 40 }), extra: "é" }, null, 3).replace("carlokop/demo", "carlokop\\/demo");
    expect((await postRaw(raw, sign(raw), "raw-1")).status).toBe(202);
    await waitFor(() => jobs().some((j) => j.pr === 40));
  });

  it("returns 401 when a single byte of the body has changed", async () => {
    const raw = JSON.stringify(payload({ pr: 41 }));
    const tampered = raw.replace('"number":41', '"number":42');
    expect(tampered).not.toBe(raw);
    const count = jobs().length;
    expect((await postRaw(tampered, sign(raw), "raw-2")).status).toBe(401);
    await new Promise((res) => setTimeout(res, 50));
    expect(jobs().length).toBe(count);
  });

  it("rejects a body larger than 1 MB with 413 and does nothing", async () => {
    const raw = JSON.stringify({ ...payload({ pr: 42 }), padding: "x".repeat(1_100_000) });
    const count = jobs().length;
    expect((await postRaw(raw, sign(raw), "big-1")).status).toBe(413);
    await new Promise((res) => setTimeout(res, 50));
    expect(jobs().length).toBe(count);
  });

  it("uses the delivery ID independently of the job dedupe: the same ID with another PR gives no second job", async () => {
    expect((await post(payload({ pr: 43 }), { delivery: "same-id" })).status).toBe(202);
    await waitFor(() => jobs().some((j) => j.pr === 43 && j.status === "done"));
    expect((await post(payload({ pr: 44 }), { delivery: "same-id" })).status).toBe(202);
    await new Promise((res) => setTimeout(res, 50));
    expect(jobs().some((j) => j.pr === 44)).toBe(false);
  });

  it("logs no payload content on a processing error", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a) => { lines.push(a.join(" ")); });
    try {
      const raw = "ZEBRA-CANARY-not-json";
      expect((await postRaw(raw, sign(raw), "log-1")).status).toBe(202);
      await waitFor(() => lines.some((l) => l.includes("failed")));
    } finally { spy.mockRestore(); }
    expect(lines.join("\n")).not.toMatch(/ZEBRA/);
    expect(lines.join("\n")).not.toContain(SECRET);
  });
});

// Must be last: after the limit every request from this IP gets 429 for a minute.
describe("rate limiting", () => {
  it("returns 429 after too many requests and leaves /healthz out", async () => {
    const post = (delivery: string) =>
      fetch(`${base}/webhooks/github`, { method: "POST", headers: { "content-type": "application/json", "x-github-event": "issue_comment", "x-github-delivery": delivery, "x-hub-signature-256": "sha256=00" }, body: "{}" });
    const statuses: number[] = [];
    for (let i = 0; i < 230; i++) statuses.push((await post(`rl-${i}`)).status);
    expect(statuses).toContain(429);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });
});
