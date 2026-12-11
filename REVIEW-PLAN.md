# Reviewplan Sentinel

Doel: de hele app reviewen in stappen van maximaal 400 regels. Eén stap is één reviewsessie.
Regelaantallen komen uit `wc -l` (stand: nu, zonder `node_modules`, `dist` en `package-lock.json`).

**Statussen:** `Niet gedaan` · `Bezig` · `Gedaan` · `Gedaan, bevindingen open`

**Afspraken per stap**
- Review elk bestand op correctheid, regressies en security. Bij een security-gevoelige stap (markering 🔒) hoort ook de aanvalsvolgorde erbij: wat komt van buiten, wat mag het doen.
- De kolom "Test" zegt of er al een unittest is. Een lege dekking betekent dat de review een test moet voorstellen of schrijven.
- Zet na de stap de status, de datum en de bevindingen (P0–P3) in de tabel onderaan de stap.

## Overzicht

| Stap | Onderdeel | Regels | Status |
|---|---|---|---|
| 1 | 🔒 Webhook-ingang en server | 244 | Niet gedaan |
| 2 | 🔒 Wachtrij en GitHub-client | 196 | Niet gedaan |
| 3 | 🔒 Claude-aanroep (runner, adapter, fallback) | 190 | Niet gedaan |
| 4 | 🔒 Reviewpipeline (checkout, range, diff, marker, verdict, format, context) | 295 | Niet gedaan |
| 5 | Job-orkestratie | 137 | Niet gedaan |
| 6 | Configuratie laden en instructies (AGENTS.md, prompts) | 234 | Niet gedaan |
| 7 | Skills (4 × SKILL.md) | 190 | Niet gedaan |
| 8 | 🔒 Container en deployment | 137 | Niet gedaan |
| 9 | Documentatie | 183 | Niet gedaan |
| 10 | Testsuite zelf | 391 | Niet gedaan |

Totaal: ca. 2200 regels in 10 stappen, geen stap boven 400.

---

## Stap 1 — 🔒 Webhook-ingang en server (244 regels)

Status: **Niet gedaan**

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/webhook/signature.ts` | 9 | `verifySignature` (timing-safe, ontbrekende of foute header, rauwe body) | `test/signature.test.ts` |
| `src/webhook/command.ts` | 46 | `parseCommand` (alias, volgorde model/effort, onbekend token, meerdere mentions, code-blokken) | `test/command.test.ts` |
| `src/webhook/decide.ts` | 47 | `decide` (events, bot-comment, `author_association`, allowlist, alleen PR-comments) | `test/auth-decide.test.ts` |
| `src/auth.ts` | 7 | `isAllowedUser` (hoofdletters, lege allowlist) | `test/auth-decide.test.ts` |
| `src/types.ts` | 31 | Alleen typecheck | — |
| `src/server.ts` | 97 | Route `POST /webhooks/github` (raw body, 401/202), `GET /healthz`, dedupe op `X-GitHub-Delivery`, start-opruiming (`failRunning`, stale `job-*`), reactie-opruiming bij race | **Geen** |
| `.env.example` | 7 | Geen geheimen, juiste namen | — |

Aandachtspunten: handtekening vóór parsen, geen payload of token in logs, 202 vóór verwerking, alleen één publiek endpoint.

Bevindingen: nog niet gereviewd.

---

## Stap 2 — 🔒 Wachtrij en GitHub-client (196 regels)

Status: **Niet gedaan**

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/queue/db.ts` | 101 | `JobStore`: `markDelivery`, `pruneDeliveries`, `enqueue` (dedupe op repo+pr+type+model+effort), `claim` (lock per PR), `finish`, `failRunning`, `setReaction`, `reactionOf`, `statusOf`, `prune` | `test/queue.test.ts` |
| `src/queue/worker.ts` | 27 | `Worker.kick` (concurrency, geen dubbele start, fouten in een job) | **Geen** |
| `src/github/client.ts` | 68 | `createGithubClient`: installatietoken, reactie plaatsen en verwijderen, reviews ophalen, review plaatsen, 422-terugval naar body, PR-gegevens | **Geen** |

Aandachtspunten: SQL met parameters, atomair claimen, geen token in logs of fouttekst, rechten per aanroep.

Bevindingen: nog niet gereviewd.

---

## Stap 3 — 🔒 Claude-aanroep (190 regels)

Status: **Niet gedaan**

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/claude/runner.ts` | 57 | `runClaude`: argumenten (alleen Read/Grep/Glob, `--restricted`), minimale omgeving (geen `ANTHROPIC_API_KEY`, geen GitHub-token), timeout met SIGKILL, ongeldige JSON | **Geen** |
| `src/claude/adapter.ts` | 74 | `OUTPUT_SCHEMA`, `classifyResult` (succes, limiet, weigering, overig), `validateOutput` (status, questions, limitations, maxima) | `test/claude.test.ts` |
| `src/claude/fallback.ts` | 59 | `planPass` (override, skill, type), `runWithFallback` (limiet, weigering, geen terugval bij expliciet model), `PassError` | `test/claude.test.ts` |

Aandachtspunten: detectie van limiet en weigering is een aanname (zie `docs/plan.md`), proces kan niet buiten de werkmap lezen.

Bevindingen: nog niet gereviewd.

---

## Stap 4 — 🔒 Reviewpipeline (295 regels)

Status: **Niet gedaan**

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/review/checkout.ts` | 63 | `Git.git`/`Git.ok`, `checkoutPull` (partial clone, `refs/pull/N/head`, token via `GIT_CONFIG_*`), `removeSymlinks`, `excludePathspecs` | **Geen** |
| `src/review/range.ts` | 33 | `decideRange` (laatste geslaagde review, force-push, lege range, override) | `test/range.test.ts` |
| `src/review/diff.ts` | 23 | `parseDiffLines` (hunks, hernoemen, verwijderd bestand) | `test/format.test.ts` |
| `src/review/marker.ts` | 26 | `formatMarker`, `parseMarker`, `latestPassing` (alleen `<slug>[bot]`) | `test/marker-verdict.test.ts` |
| `src/review/verdict.ts` | 29 | `deriveVerdict`, `mergePasses` (ontdubbelen, questions, limitations) | `test/marker-verdict.test.ts` |
| `src/review/format.ts` | 67 | `sanitize` (@mentions, `<!--`), `buildReview` (max inline, status, open vragen, beperkingen) | `test/format.test.ts` |
| `src/review/context.ts` | 27 | `capText`, `commitsPatch`, `dependenciesPatch` | **Geen** |

Aandachtspunten: geen injectie via modeluitvoer, marker niet te vervalsen, symlinks weg, lockfiles uit de diff.

Bevindingen: nog niet gereviewd.

---

## Stap 5 — Job-orkestratie (137 regels)

Status: **Niet gedaan**

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/review/job.ts` | 137 | `runJob` (reactie, foutcommentaar, opruimen), `execute` (checkout, contextbestanden, passes `[basis, ...skills]`, `skillApplies`, merge, review plaatsen), `passErrorText`, `UserFacingError` | **Geen** |

Aandachtspunten: werkmap altijd verwijderd (ook bij fout), tijdslimiet per job, lege range met en zonder override, fallback-lock per job, juiste systeemprompt per pass.

Bevindingen: nog niet gereviewd.

---

## Stap 6 — Configuratie laden en instructies (234 regels)

Status: **Niet gedaan**

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/config/agents.ts` | 68 | `splitFrontmatter`, `isEffort`, `resolveRef`, `parseAgents`, `loadAgents` (onbekend alias, ongeldige effort, ontbrekende velden) | `test/config.test.ts` |
| `src/config/skills.ts` | 66 | `skillApplies`, `parseSkill` (`paths`, types, model), `loadSkills` | `test/config.test.ts` |
| `config/AGENTS.md` | 60 | Inhoud: modellen, fallback, limieten, instructies (onbetrouwbare invoer, bewijs, ernst) | `test/config.test.ts` (alleen laden) |
| `config/prompts/code.md` | 19 | Inhoud en vorm | — |
| `config/prompts/security.md` | 21 | Inhoud en vorm | — |

Bevindingen: nog niet gereviewd.

---

## Stap 7 — Skills (190 regels)

Status: **Niet gedaan**

| Bestand | Regels | Om te controleren | Test |
|---|---|---|---|
| `config/skills/secrets-detectie/SKILL.md` | 32 | Frontmatter (type, model, effort), patronen, geen letterlijke secrets in rapport | `test/config.test.ts` (laden, model) |
| `config/skills/dependency-audit/SKILL.md` | 52 | `paths` voor manifesten, geen CVE-opzoeking, `limitations` | `test/config.test.ts` |
| `config/skills/rls-isolation-reviewer/SKILL.md` | 67 | `paths`, controles A–F, ernstmapping | `test/config.test.ts` |
| `config/skills/design-drift/SKILL.md` | 39 | Draait op elke code-review, "niet te toetsen" zonder ontwerp | `test/config.test.ts` |

Er is geen test die een skill echt met een model draait. Een proefrun is een aparte, bewuste stap omdat die tokens van het abonnement kost.

Bevindingen: nog niet gereviewd.

---

## Stap 8 — 🔒 Container en deployment (137 regels)

Status: **Niet gedaan**

| Bestand | Regels | Om te controleren | Test |
|---|---|---|---|
| `Dockerfile` | 26 | Niet-root, vaste CLI-versie, eigenaar van `/data` en `/work`, healthcheck | Handmatig gebouwd (vóór de skills-wijzigingen) |
| `docker-compose.yml` | 39 | Secrets, `read_only`, tmpfs, `cap_drop`, geheugenlimiet, netwerk, `no-new-privileges` uit (zie opmerking) | Handmatig gedraaid |
| `deploy/Caddyfile.snippet` | 18 | Alleen `/webhooks/github` (en eventueel `/healthz`) naar buiten, rest 404 | **Niet getest** |
| `package.json` | 27 | Afhankelijkheden, scripts, versies | — |
| `tsconfig.json`, `tsconfig.build.json` | 15 | Strikte opties, outDir | — |
| `.dockerignore`, `.gitignore` | 12 | `secrets/`, `.env`, `data/` niet in image of git | — |

Aandachtspunten: image is niet opnieuw gebouwd na de skills-wijzigingen. OAuth-token in de container is niet getest.

Bevindingen: nog niet gereviewd.

---

## Stap 9 — Documentatie (183 regels)

Status: **Niet gedaan**

| Bestand | Regels | Om te controleren |
|---|---|---|
| `README.md` | 80 | Installatie, GitHub-App-rechten, token, Caddy, klopt met code en compose |
| `docs/plan.md` | 39 | Aannames 1–16 nog juist |
| `docs/adr/0001-pass-per-skill.md` | 5 | Besluit klopt met `job.ts` |
| `docs/adr/0002-no-shell-for-claude.md` | 3 | Besluit klopt met `runner.ts` |
| `docs/spike.md` | 13 | Bevindingen over de CLI |
| `GLOSSARY.md` | 43 | Termen komen overeen met de code |

Bevindingen: nog niet gereviewd.

---

## Stap 10 — Testsuite zelf (391 regels)

Status: **Niet gedaan**

| Bestand | Regels | Beoordelen |
|---|---|---|
| `test/signature.test.ts` | 18 | Dekt foute, ontbrekende en juiste handtekening |
| `test/command.test.ts` | 33 | Randgevallen van het commando |
| `test/auth-decide.test.ts` | 44 | Elke afwijsreden |
| `test/queue.test.ts` | 45 | Dedupe, lock, herstart |
| `test/range.test.ts` | 26 | Alle takken van `decideRange` |
| `test/marker-verdict.test.ts` | 44 | Marker-vervalsing, verdict |
| `test/format.test.ts` | 53 | Sanitize, inline-limiet, diff-regels |
| `test/claude.test.ts` | 64 | Limiet, weigering, schema |
| `test/config.test.ts` | 64 | Laden, `paths`, ongeldige invoer |

Ontbrekende tests (uit stappen 1–5): `server.ts`, `worker.ts`, `github/client.ts`, `claude/runner.ts`, `review/checkout.ts`, `review/context.ts`, `review/job.ts`.

Bevindingen: nog niet gereviewd.

---

## Niet door unittests gedekt (handmatig of integratie)

| Onderdeel | Status |
|---|---|
| Echte webhook van GitHub | Niet getest |
| Git-fetch met installatietoken vanuit de container | Niet getest |
| Review met inline comments via de GitHub-API | Niet getest |
| Reactie 👀 en benodigde rechten (Issues:write of Pull requests:write) | Niet getest |
| OAuth-token in de container | Niet getest |
| Detectie van limiet en weigering bij Fable | Aanname |
| Caddy-snippet tegen de echte proxy | Niet getest |
| Skills met een echt model | Niet getest |
| Containerbuild na de skills-wijzigingen | Niet opnieuw gebouwd |
