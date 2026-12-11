# Sentinel – plan (ter akkoord, nog geen code)

## Architectuur
Fastify ontvangt `POST /webhooks/github` → signatuur (timing-safe, ruwe body, body-limit) → dedupe op `X-GitHub-Delivery` → parse + allowlist → 202. Daarna asynchroon: SQLite-queue → lock per PR → job: 👀, checkout, range bepalen, passes draaien, review plaatsen, 👀 weg. State komt altijd uit GitHub (markers van `<slug>[bot]`); SQLite is cache/queue/dedupe.

## Mappenstructuur
src/
  server.ts            Fastify, /webhooks/github, /healthz
  webhook/             signature.ts, dedupe.ts, command.ts (grammatica + override)
  auth.ts              allowlist + author_association
  queue/               db.ts (SQLite), queue.ts, locks.ts, recovery.ts
  github/              app.ts, reactions.ts, review.ts (inline mapping), history.ts (markers)
  review/              range.ts, checkout.ts, context.ts (diff.patch e.d.), merge.ts, verdict.ts
  claude/              runner.ts, adapter.ts (CLI-uitvoer → fout/limiet/refusal), fallback.ts
  handlers/            interface.ts, code-review.ts, security-review.ts
  config/              agents.ts (frontmatter), skills.ts, schema.ts
config/                AGENTS.md, prompts/*.md, skills/<naam>/SKILL.md (read-only mount)
test/                vitest (CLI gemockt)
Dockerfile, docker-compose.yml, .env.example, README.md, docs/adr/, GLOSSARY.md

## Open punten / aannames om te bevestigen
1. Permissies: Contents r, Metadata r, Pull requests w, Issues w (voor 👀; docs noemen Issues:write voor issue-comment reacties; of PR:write volstaat wordt in de eerste run getoetst).
2. Fallback-detectie (limiet/refusal) is niet gedocumenteerd: eerste taak is een spike met een echte `claude -p`-run, daarna vastgelegd in adapter.ts + tests op opgeslagen uitvoer.
3. Effort-waarden (`low|medium|high|xhigh|max`) en `--restricted` worden in de spike tegen de CLI geverifieerd.
4. Hostnaam `sentinel.carlokop.nl`, Caddy-snippet; Caddyfile op de NAS is bron van waarheid.
5. Review altijd als `COMMENT`, nooit formele approve.
6. Tmpfs 1 GB, mem 3 GB, 2 cpu's, timeout 15 min, max 30 inline comments, diff-limiet 1 MB / 300 bestanden.
7. Geen automatische retry; bij herstart: running → mislukt + foutcomment, queued → hervat.
