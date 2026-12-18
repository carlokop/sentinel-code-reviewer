# Sentinel – plan (for approval, no code yet)

## Architecture
Fastify receives `POST /webhooks/github` → signature (timing-safe, raw body, body limit) → dedupe on `X-GitHub-Delivery` → parse + allowlist → 202. Then asynchronously: SQLite queue → lock per PR → job: 👀, checkout, determine range, run passes, post review, remove 👀. State always comes from GitHub (markers from `<slug>[bot]`); SQLite is cache/queue/dedupe.

## Directory structure
src/
  server.ts            Fastify, /webhooks/github, /healthz
  webhook/             signature.ts, dedupe.ts, command.ts (grammar + override)
  auth.ts              allowlist + author_association
  queue/               db.ts (SQLite), queue.ts, locks.ts, recovery.ts
  github/              app.ts, reactions.ts, review.ts (inline mapping), history.ts (markers)
  review/              range.ts, checkout.ts, context.ts (diff.patch etc.), merge.ts, verdict.ts
  claude/              runner.ts, adapter.ts (CLI output → error/limit/refusal), fallback.ts
  handlers/            interface.ts, code-review.ts, security-review.ts
  config/              agents.ts (frontmatter), skills.ts, schema.ts
config/                AGENTS.md, prompts/*.md, skills/<name>/SKILL.md (read-only mount)
test/                vitest (CLI mocked)
Dockerfile, docker-compose.yml, .env.example, README.md, docs/adr/, GLOSSARY.md

## Open points / assumptions to confirm
1. Permissions: Contents r, Metadata r, Pull requests w, Issues w (for 👀; the docs list Issues:write for issue-comment reactions; whether PR:write suffices will be tested in the first run).
2. Fallback detection (limit/refusal) is not documented: the first task is a spike with a real `claude -p` run, then recorded in adapter.ts + tests on saved output.
3. Effort values (`low|medium|high|xhigh|max`) and `--restricted` are verified against the CLI in the spike.
4. Hostname `sentinel.carlokop.nl`, Caddy snippet; the Caddyfile on the NAS is the source of truth.
5. Review always as `COMMENT`, never a formal approval.
6. Tmpfs 1 GB, mem 3 GB, 2 cpus, job time limits per block (setup 5 min, 12 min per part and for the integration pass, 10 min for the range checks), max 30 inline comments, diff limit 1 MB per part and a limit of 10 parts (400 changed lines each).
7. No automatic retry; on restart: running → failed + error comment, queued → resumed.

## State after the build (additions to the list above)
8. Dedupe works on repo+PR+type+model+effort for an *active* job; the "new head SHA replaces waiting job" rule from Q7 is not built (the SHA is only known at execution; the job always reviews the then-current head). Consequence: a second identical command while the first is waiting or running is ignored.
9. Skill text goes into the system prompt of a pass (`--append-system-prompt`), not as a `.claude/skills` file: more reliable in `--restricted` and leaves the repo untouched. There is no separate `--append-system-prompt-file` in this CLI version.
10. Symlinks in the reviewed checkout are removed so Claude cannot read service files (e.g. secrets).
11. `no-new-privileges` is now ON in the compose file (setuid bits are also stripped from the image, verified with `find / -perm /6000`). On the development machine no container used to start with this option: test on the server and only remove the line if the host does not allow it, noting that here.
12. Egress restriction (only github.com, api.github.com, Anthropic) cannot be enforced inside the container; it must happen at host or network level. Decision: sentinel is attached to its own outbound network (`sentinel-egress`) so host rules apply only to sentinel, and to `sentinel-proxy` (only Caddy and sentinel). The egress filter itself is a separate task; owner: to be named (open risk until it exists).
13. Detection of a usage limit and refusal is an assumption (cannot be reliably provoked); unknown errors are logged without PR content. On the first real limit/refusal event: check the log and adjust `src/claude/adapter.ts`.
14. Not tested with real GitHub (webhook delivery, reactions, review API) and not with the OAuth token; the smoke test above is the first real check.
15. Skills (secrets-detection, dependency-audit, rls-isolation-reviewer, design-drift) were rewritten from the Sentinel plugin for a read-only pass: no Bash/gh/scanner/network, the service decides the verdict and writes the report, severity P0-P3 is `critical|high|medium|low|info`. `sentinel-review` is no longer a skill but was absorbed into AGENTS.md and the type prompts. The base pass always runs; `paths` makes a skill run only on a matching diff. `design-drift` deliberately has no `paths` and so runs on every code review (without a design in the repo it reports "not assessable"); add `paths` or remove the directory if that costs too much.
16. `dependency-audit` cannot look up vulnerabilities (no network); that is stated per review under "Not or only partly checked". For real CVE coverage, Dependabot or a dependency-review workflow is still needed.
