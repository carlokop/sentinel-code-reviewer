import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { loadAgents } from "./config/agents.js";
import { loadSkills } from "./config/skills.js";
import { createGithubClient } from "./github/client.js";
import { JobStore } from "./queue/db.js";
import { Worker } from "./queue/worker.js";
import { runJob } from "./review/job.js";
import { formatErrorMarker } from "./review/marker.js";
import { readSecret } from "./secret.js";
import { decide } from "./webhook/decide.js";
import { verifySignature } from "./webhook/signature.js";

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`env ${k} is missing`);
  return v;
};
const secret = (k: string, opts?: { minLength?: number }) => readSecret(k, process.env, opts);

const configDir = env("CONFIG_DIR", "/config");
const agents = loadAgents(join(configDir, "AGENTS.md"));
const skills = loadSkills(join(configDir, "skills"), agents);
const prompts = {
  code: readFileSync(join(configDir, "prompts", "code.md"), "utf8"),
  security: readFileSync(join(configDir, "prompts", "security.md"), "utf8"),
};
const slug = env("APP_SLUG");
const botLogin = `${slug}[bot]`;
const allowlist = env("ALLOWED_USERS").split(",").map((s) => s.trim()).filter(Boolean);
if (!allowlist.length) throw new Error("ALLOWED_USERS is empty");
const webhookSecret = secret("WEBHOOK_SECRET", { minLength: 16 });
const gh = createGithubClient(env("APP_ID"), secret("APP_PRIVATE_KEY"));
const store = new JobStore(env("DB_PATH", "/data/sentinel.db"));
// Clean up work directories of an earlier, hard-stopped process.
const workDir = env("WORK_DIR", "/work");
try { for (const n of readdirSync(workDir)) if (n.startsWith("job-")) rmSync(join(workDir, n), { recursive: true, force: true }); } catch { /* no work directory */ }
const log = (m: string) => console.log(JSON.stringify({ t: new Date().toISOString(), m }));

const worker = new Worker(store, Number(env("CONCURRENCY", "1")), (job) =>
  runJob(job, {
    gh, agents, skills, prompts, botLogin, log, reactionOf: (id) => store.reactionOf(id), onHead: (id, sha) => store.setHead(id, sha),
    workDir: env("WORK_DIR", "/work"),
    runner: { bin: env("CLAUDE_BIN", "claude"), oauthToken: secret("CLAUDE_CODE_OAUTH_TOKEN"), homeDir: "" },
  }), log);

// Startup: jobs that were running died with the old process; queued ones continue.
for (const j of store.failRunning()) {
  const text = "Sentinel: the service restarted during this review; please request it again.";
  // The marker carries the head the job stored; a job that died before it read the PR sends the plain text.
  const mark = j.headSha ? `\n\n${formatErrorMarker({ error: "restart", type: j.type, sha: j.headSha })}` : "";
  gh.comment(j.installation, j.repo, j.pr, text + mark).catch(() => {});
}
store.pruneDeliveries(7 * 86_400_000);
store.prune(30 * 86_400_000);

const app = Fastify({ bodyLimit: 1_000_000, logger: false });
app.removeAllContentTypeParsers();
app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

// The webhook endpoint is public: limit requests per IP (behind a proxy: the proxy IP; generous enough for GitHub).
await app.register(rateLimit, { max: Number(env("RATE_LIMIT_PER_MIN", "300")), timeWindow: 60_000 });

app.get("/healthz", { config: { rateLimit: false } }, async () => ({ ok: true }));

app.post("/webhooks/github", async (req, reply) => {
  const raw = req.body as Buffer;
  if (!Buffer.isBuffer(raw) || !verifySignature(webhookSecret, raw, req.headers["x-hub-signature-256"] as string | undefined))
    return reply.code(401).send();
  const delivery = String(req.headers["x-github-delivery"] ?? "");
  if (!delivery || !store.markDelivery(delivery)) return reply.code(202).send();
  reply.code(202).send();
  // Asynchronous from here on; never log payloads or tokens.
  void (async () => {
    try {
      const d = decide(String(req.headers["x-github-event"]), JSON.parse(raw.toString("utf8")), {
        botName: slug, allowlist, aliases: Object.keys(agents.models),
      });
      if (d.kind === "reply") return await gh.comment(d.installation, d.repo, d.pr, d.text);
      if (d.kind !== "enqueue") return;
      const id = store.enqueue({
        repo: d.repo, pr: d.pr, installation: d.installation, type: d.command.type,
        modelAlias: d.command.modelAlias ?? null, effort: d.command.effort ?? null, parts: d.command.parts ?? null, prOnly: d.command.prOnly, exclude: d.command.exclude,
        commentId: d.commentId, commentKind: d.commentKind,
      });
      if (id === null) return;
      const rid = await gh.react(d.installation, d.repo, d.commentKind, d.commentId).catch(() => null);
      store.setReaction(id, rid);
      // The job may already have finished before the reaction existed: clean it up ourselves.
      const st = store.statusOf(id);
      if (rid && (st === "done" || st === "failed")) await gh.unreact(d.installation, d.repo, d.commentKind, d.commentId, rid).catch(() => {});
      worker.kick();
    } catch (e) {
      // A JSON parse error message quotes part of the payload: log only the error type for those.
      log(`webhook processing failed: ${e instanceof SyntaxError ? "invalid JSON" : e instanceof Error ? e.message : "unknown"}`);
    }
  })();
});

worker.kick();

// docker stop: stop accepting, give running jobs a short while, then exit (whatever still runs is failed on the next start).
let stopping = false;
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    log(`${sig}: shutting down`);
    void (async () => {
      await app.close().catch(() => {});
      await Promise.race([worker.drain(), new Promise((r) => setTimeout(r, 20_000))]);
      store.db.close();
      process.exit(0);
    })();
  });

await app.listen({ host: "0.0.0.0", port: Number(env("PORT", "8080")) });
log(`sentinel listening; skills=${skills.map((s) => s.name).join(",") || "-"}`);
