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

## Stand na de bouw (aanvullingen op bovenstaande lijst)
8. Dedupe werkt op repo+PR+type+model+effort bij een *actieve* job; de "nieuwe head-SHA vervangt wachtende job"-regel uit Q7 is niet gebouwd (de SHA is pas bij uitvoering bekend; de job reviewt altijd de dan actuele head). Gevolg: een tweede identiek commando terwijl de eerste wacht of draait, wordt genegeerd.
9. Skill-tekst gaat in de systeemprompt van een pass (`--append-system-prompt`), niet als `.claude/skills`-bestand: betrouwbaarder in `--restricted` en laat de repo onaangeroerd. Er is geen apart `--append-system-prompt-file` in deze CLI-versie.
10. Symlinks in de gereviewde checkout worden verwijderd zodat Claude geen servicebestanden (bijv. secrets) kan lezen.
11. `no-new-privileges` staat nu AAN in de compose (setuid-bits zijn ook uit de image gestript, geverifieerd met `find / -perm /6000`). Op de ontwikkelmachine startte eerder geen enkele container met deze optie: test op de server en haal de regel alleen weg als de host het niet toelaat, met vermelding hier.
12. Egress-beperking (alleen github.com, api.github.com, Anthropic) is niet in de container af te dwingen; dat moet op host- of netwerkniveau. Besluit: sentinel hangt aan een eigen uitgaand netwerk (`sentinel-egress`) zodat host-regels alleen voor sentinel gelden, en aan `sentinel-proxy` (alleen Caddy en sentinel). De egress-filter zelf is een aparte taak; eigenaar: nog te benoemen (open risico tot die er is).
13. De detectie van een gebruikslimiet en refusal is een aanname (niet reproduceerbaar uit te lokken); onbekende fouten worden gelogd zonder PR-inhoud. Eerste echte limiet-/refusal-gebeurtenis: controleer de log en stel `src/claude/adapter.ts` bij.
14. Niet getest met echte GitHub (webhook-levering, reacties, review-API) en niet met het OAuth-token; de rooktest hierboven is de eerste echte controle.
15. Skills (secrets-detectie, dependency-audit, rls-isolation-reviewer, design-drift) zijn herschreven uit de Sentinel-plugin voor een read-only pass: geen Bash/gh/scanner/netwerk, besluit en rapport doet de service, ernst P0-P3 is `critical|high|medium|low|info`. `sentinel-review` is geen skill meer maar is opgegaan in AGENTS.md en de type-prompts. De basis-pass draait altijd; `paths` laat een skill alleen draaien bij een passende diff. `design-drift` heeft bewust geen `paths` en draait dus bij elke code review (zonder ontwerp in de repo meldt hij "niet te toetsen"); voeg `paths` toe of verwijder de map als dat te veel kost.
16. `dependency-audit` kan geen kwetsbaarheden opzoeken (geen netwerk); dat staat per review in "Niet of beperkt gecontroleerd". Voor echte CVE-dekking blijft Dependabot of een dependency-review-workflow nodig.
