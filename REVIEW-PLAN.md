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
| 1 | 🔒 Webhook-ingang en server | 244 | Gedaan, bevindingen open: ONVOLLEDIG (inhoudelijk OPMERKINGEN), P2 ×1, P3 ×7 ([rapport](docs/reviews/stap-01.md)) |
| 2 | 🔒 Wachtrij en GitHub-client | 196 | Gedaan, bevindingen open: OPMERKINGEN, P3 ×9 ([rapport](docs/reviews/stap-02.md)) |
| 3 | 🔒 Claude-aanroep (runner, adapter, fallback) | 190 | Gedaan, bevindingen open: OPMERKINGEN, P2 ×5, P3 ×5 ([rapport](docs/reviews/stap-03.md)) |
| 4 | 🔒 Reviewpipeline (checkout, range, diff, marker, verdict, format, context) | 295 | Gedaan, bevindingen open: WIJZIGINGEN GEVRAAGD, P1 ×1, P2 ×5, P3 ×4 ([rapport](docs/reviews/stap-04.md)) |
| 5 | Job-orkestratie | 137 | Gedaan, bevindingen open: OPMERKINGEN, P2 ×2, P3 ×4 ([rapport](docs/reviews/stap-05.md)) |
| 6 | Configuratie laden en instructies (AGENTS.md, prompts) | 234 | Gedaan, bevindingen open: OPMERKINGEN, P2 ×4, P3 ×6 ([rapport](docs/reviews/stap-06.md)) |
| 7 | Skills (4 × SKILL.md) | 190 | Gedaan, bevindingen open: OPMERKINGEN, P2 ×1, P3 ×7 ([rapport](docs/reviews/stap-07.md)) |
| 8 | 🔒 Container en deployment | 137 | Gedaan, bevindingen open: ONVOLLEDIG (inhoudelijk OPMERKINGEN), P2 ×1, P3 ×8 ([rapport](docs/reviews/stap-08.md)) |
| 9 | Documentatie | 183 | Overgeslagen (geen codereview) |
| 10 | Testsuite zelf | 391 | Gedaan, bevindingen open: OPMERKINGEN, P2 ×2, P3 ×8 ([rapport](docs/reviews/stap-10.md)) |

Totaal: ca. 2200 regels in 10 stappen, geen stap boven 400.

**Herhalingsreview na de fixes** (`c86b705..ba02aa6`): OPMERKINGEN, P0 0 · P1 0 · P2 2 · P3 7 ([rapport](docs/reviews/stap-herhaling.md)). De P1 van stap 4 is opgelost.

---

## Stap 1 — 🔒 Webhook-ingang en server (244 regels)

Status: **Gedaan, bevindingen open** (2026-12-11), zie [docs/reviews/stap-01.md](docs/reviews/stap-01.md)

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

Bevindingen: zie het rapport hierboven.

---

## Stap 2 — 🔒 Wachtrij en GitHub-client (196 regels)

Status: **Gedaan, bevindingen open** (2026-12-11), zie [docs/reviews/stap-02.md](docs/reviews/stap-02.md)

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/queue/db.ts` | 101 | `JobStore`: `markDelivery`, `pruneDeliveries`, `enqueue` (dedupe op repo+pr+type+model+effort), `claim` (lock per PR), `finish`, `failRunning`, `setReaction`, `reactionOf`, `statusOf`, `prune` | `test/queue.test.ts` |
| `src/queue/worker.ts` | 27 | `Worker.kick` (concurrency, geen dubbele start, fouten in een job) | **Geen** |
| `src/github/client.ts` | 68 | `createGithubClient`: installatietoken, reactie plaatsen en verwijderen, reviews ophalen, review plaatsen, 422-terugval naar body, PR-gegevens | **Geen** |

Aandachtspunten: SQL met parameters, atomair claimen, geen token in logs of fouttekst, rechten per aanroep.

Bevindingen: zie het rapport hierboven.

---

## Stap 3 — 🔒 Claude-aanroep (190 regels)

Status: **Gedaan, bevindingen open** (2026-12-11), zie [docs/reviews/stap-03.md](docs/reviews/stap-03.md)

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/claude/runner.ts` | 57 | `runClaude`: argumenten (alleen Read/Grep/Glob, `--restricted`), minimale omgeving (geen `ANTHROPIC_API_KEY`, geen GitHub-token), timeout met SIGKILL, ongeldige JSON | **Geen** |
| `src/claude/adapter.ts` | 74 | `OUTPUT_SCHEMA`, `classifyResult` (succes, limiet, weigering, overig), `validateOutput` (status, questions, limitations, maxima) | `test/claude.test.ts` |
| `src/claude/fallback.ts` | 59 | `planPass` (override, skill, type), `runWithFallback` (limiet, weigering, geen terugval bij expliciet model), `PassError` | `test/claude.test.ts` |

Aandachtspunten: detectie van limiet en weigering is een aanname (zie `docs/plan.md`), proces kan niet buiten de werkmap lezen.

Besluit: **OPMERKINGEN** · P0 0 · P1 0 · P2 5 · P3 5

| Ernst | Bevinding | Plek |
|---|---|---|
| P2 | Securitygrenzen van de runner (vlaggen, env, timeout) zonder test | `runner.ts:22-56` |
| P2 | HOME van Claude ligt in de leesbare werkmap | `job.ts:114`, `runner.ts:37` |
| P2 | `--safe-mode` en `--strict-mcp-config` ontbreken: `CLAUDE.md` uit de PR wordt geladen | `runner.ts:22-33` |
| P2 | Secrets (App-key, OAuth-token) alleen afgeschermd door `--restricted`, niet geverifieerd (OV-1) | `runner.ts:26-42` |
| P2 | Diagnose van onbekende fouten te mager (stderr, exitcode, `stop_reason`) | `runner.ts:45-53`, `adapter.ts:49-52` |
| P3 | `overloaded` telt als limiet | `adapter.ts:47` |
| P3 | Refusal gaat boven geldige uitvoer | `adapter.ts:44` |
| P3 | Lock na refusal voor alle passes, label altijd "limit" | `fallback.ts:44,48` |
| P3 | Geen maxima op findings en stringlengtes | `adapter.ts:57-73` |
| P3 | UTF-8 over chunkgrens, SIGKILL raakt kleinkinderen niet | `runner.ts:44,46` |

Open vragen: OV-1 (tweede laag voor secrets?), OV-2 (HOME in `cwd`), SV-1 (overloaded), SV-2 (effort-override bij fallback), SV-3 (lock na refusal).



---

## Stap 4 — 🔒 Reviewpipeline (295 regels)

Status: **Gedaan, bevindingen open** (2026-12-11), zie [docs/reviews/stap-04.md](docs/reviews/stap-04.md)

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

Besluit: **WIJZIGINGEN GEVRAAGD** · P0 0 · P1 1 · P2 5 · P3 4

| Ernst | Bevinding | Plek |
|---|---|---|
| P1 | Marker te vervalsen via bestandsnamen (`excluded`, `f.file`, `c.path`) die niet gesaneerd zijn; eerste marker wint | `format.ts:54,63`, `marker.ts:10`, `client.ts:43` |
| P2 | Ontdubbelen houdt de eerste, niet de hoogste ernst: `high` valt weg, verdict `approved` | `verdict.ts:15-20` |
| P2 | Diffinhoud te verbergen via `.gitattributes` en HOME in de checkout | `checkout.ts:14`, `context.ts:20,26` |
| P2 | Geen timeout of omvang op git, deadline start na checkout | `checkout.ts:30-32`, `job.ts:116` |
| P2 | Afkapping en uitsluiting tellen niet mee in verdict of beperkingen (OV-4) | `context.ts:13-26`, `format.ts:63` |
| P2 | Securitycontroles zonder test (`removeSymlinks`, `Git.env`, `capText`, `parseDiffLines`) | `checkout.ts`, `context.ts`, `diff.ts` |
| P3 | Inline-plaatsing breekt op paden met spatie of niet-ASCII, en multi-line over hunks | `diff.ts:11`, `format.ts:42` |
| P3 | `git log -p` toont geen merge-diffs | `context.ts:20` |
| P3 | Body zonder maximum | `format.ts:50-66` |
| P3 | `DEPENDENCY_GLOBS` en `paths` van dependency-audit lopen uiteen | `context.ts:4-9` |

Open vragen: OV-4 (onvolledig = geen goedkeuring?), OV-5 (`excludeGlobs` voor `commits.patch`), SV-4 (bereik na merge basisbranch), SV-5 (padvorm `file`).



---

## Stap 5 — Job-orkestratie (137 regels)

Status: **Gedaan, bevindingen open** (2026-12-11), zie [docs/reviews/stap-05.md](docs/reviews/stap-05.md)

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/review/job.ts` | 137 | `runJob` (reactie, foutcommentaar, opruimen), `execute` (checkout, contextbestanden, passes `[basis, ...skills]`, `skillApplies`, merge, review plaatsen), `passErrorText`, `UserFacingError` | **Geen** |

Aandachtspunten: werkmap altijd verwijderd (ook bij fout), tijdslimiet per job, lege range met en zonder override, fallback-lock per job, juiste systeemprompt per pass.

Besluit: **OPMERKINGEN** · P0 0 · P1 0 · P2 2 · P3 4

| Ernst | Bevinding | Plek |
|---|---|---|
| P2 | Groottegrens pas na volledige diff en O(n²)-filter: 50.000 bestanden blokkeren de event loop 15 s (webhook en healthz staan stil) | `job.ts:93-98` |
| P2 | Geen tests voor `runJob` en `execute` | `job.ts:36-137` |
| P3 | `mkdtemp` buiten `try`: geen foutcomment, 👀 blijft staan | `job.ts:39` |
| P3 | Opruimfout stil ingeslikt | `job.ts:51` |
| P3 | `commits.txt` zonder limiet | `job.ts:103` |
| P3 | GLOSSARY en `plan.md` wijken af van de code (OV-6) | docs |

Raakt aan eerdere stappen: de deadline start pas na checkout en context (stap 4), `excluded` gaat ongesaneerd naar `buildReview` (stap 4 P1), HOME onder de cwd van Claude (stap 3).



---

## Stap 6 — Configuratie laden en instructies (234 regels)

Status: **Gedaan, bevindingen open** (2026-12-11), zie [docs/reviews/stap-06.md](docs/reviews/stap-06.md)

| Bestand | Regels | Functies / onderdelen om te testen | Test |
|---|---|---|---|
| `src/config/agents.ts` | 68 | `splitFrontmatter`, `isEffort`, `resolveRef`, `parseAgents`, `loadAgents` (onbekend alias, ongeldige effort, ontbrekende velden) | `test/config.test.ts` |
| `src/config/skills.ts` | 66 | `skillApplies`, `parseSkill` (`paths`, types, model), `loadSkills` | `test/config.test.ts` |
| `config/AGENTS.md` | 60 | Inhoud: modellen, fallback, limieten, instructies (onbetrouwbare invoer, bewijs, ernst) | `test/config.test.ts` (alleen laden) |
| `config/prompts/code.md` | 19 | Inhoud en vorm | — |
| `config/prompts/security.md` | 21 | Inhoud en vorm | — |

Besluit: **OPMERKINGEN** · P0 0 · P1 0 · P2 4 · P3 6

| Ernst | Bevinding | Plek |
|---|---|---|
| P2 | Code review belooft secrets/dependencies/RLS-controle, maar die skills draaien alleen bij security: een gecommit secret geeft `approved` (OV-8) | `prompts/code.md:1,27` |
| P2 | AGENTS.md verbiedt bevindingen buiten de nieuwe versie, botst met secrets-detectie (verwijderd secret) | `AGENTS.md:49` |
| P2 | De norm (CLAUDE.md, ADR's) komt uit de PR zelf en kan in dezelfde PR versoepeld worden (OV-7) | `AGENTS.md:37,41,43` |
| P2 | `high` mist "breekt belangrijke functionaliteit" (SV-6) | `AGENTS.md:57-58` |
| P3 | Status en blokkeren tegenstrijdig | `security.md:29`, `verdict.ts:7` |
| P3 | `limits` en aliassen niet gevalideerd (NaN-timeout, grens valt weg) | `agents.ts:43-62` |
| P3 | Skills vallen stil weg (symlink, typo `skill.md`) | `skills.ts:55,57` |
| P3 | `paths` te omzeilen: punt-mappen, gequote paden, hoofdletters | `skills.ts:20`, `checkout.ts:30` |
| P3 | Testgaten in `config.test.ts` | `test/config.test.ts` |
| P3 | Injectiepogingen worden niet zelf gemeld | `AGENTS.md:37` |

Het laden zelf is veilig (geen path traversal, allowlist voor aliassen).



---

## Stap 7 — Skills (190 regels)

Status: **Gedaan, bevindingen open** (2026-12-11), zie [docs/reviews/stap-07.md](docs/reviews/stap-07.md)

| Bestand | Regels | Om te controleren | Test |
|---|---|---|---|
| `config/skills/secrets-detectie/SKILL.md` | 32 | Frontmatter (type, model, effort), patronen, geen letterlijke secrets in rapport | `test/config.test.ts` (laden, model) |
| `config/skills/dependency-audit/SKILL.md` | 52 | `paths` voor manifesten, geen CVE-opzoeking, `limitations` | `test/config.test.ts` |
| `config/skills/rls-isolation-reviewer/SKILL.md` | 67 | `paths`, controles A–F, ernstmapping | `test/config.test.ts` |
| `config/skills/design-drift/SKILL.md` | 39 | Draait op elke code-review, "niet te toetsen" zonder ontwerp | `test/config.test.ts` |

Er is geen test die een skill echt met een model draait. Een proefrun is een aparte, bewuste stap omdat die tokens van het abonnement kost.

Besluit: **OPMERKINGEN** · P0 0 · P1 0 · P2 1 · P3 7 (het rapport telt zelf 6, er staan er 7 uitgeschreven)

| Ernst | Bevinding | Plek |
|---|---|---|
| P2 | `paths` van rls-isolation-reviewer dekken controllers, tenantcontext, jobs en Prisma niet: de skill draait niet op de code waar zijn controles C, D en E over gaan (OV-9) | `rls-isolation-reviewer/SKILL.md:5-11` |
| P3 | Gepinde skills zonder fallback: een sonnet-limiet laat de hele securityreview falen | `secrets-detectie`, `dependency-audit` `SKILL.md:5` |
| P3 | "Publiek zichtbare repo" niet toetsbaar, `meta.json` bevat geen zichtbaarheid | `secrets-detectie/SKILL.md:19,27` |
| P3 | Patroonlijst mist gangbare formaten (Stripe, `github_pat_`, `glpat-`, JWT, PGP) | `secrets-detectie/SKILL.md:17` |
| P3 | Installatiescripts: `hasInstallScript` en `resolved` in lockfile niet benut | `dependency-audit/SKILL.md:41` |
| P3 | Bekende critical blokkeert nooit (plafond `medium`, SV-7) | `dependency-audit/SKILL.md:43` |
| P3 | Weglatingen t.o.v. de originelen (rollback-context, DoD niet leesbaar) | `rls/SKILL.md:40-53`, `design-drift/SKILL.md:19-21` |
| P3 | Redactie noemt `suggestion` en `summary` niet | `secrets-detectie/SKILL.md:22` |

Raakt aan eerdere stappen: `design-drift/SKILL.md:8` maakt de PR-beschrijving tot goedkeuringsbron voor een ontwerpwijziging (stap 6 OV-7); skills die door `paths`-omzeiling niet draaien worden niet gemeld (stap 6). Geen letterlijke secrets in de skills. Er is geen modelrun gedaan.



---

## Stap 8 — 🔒 Container en deployment (137 regels)

Status: **Gedaan, bevindingen open** (2026-12-11), zie [docs/reviews/stap-08.md](docs/reviews/stap-08.md)

| Bestand | Regels | Om te controleren | Test |
|---|---|---|---|
| `Dockerfile` | 26 | Niet-root, vaste CLI-versie, eigenaar van `/data` en `/work`, healthcheck | Handmatig gebouwd (vóór de skills-wijzigingen) |
| `docker-compose.yml` | 39 | Secrets, `read_only`, tmpfs, `cap_drop`, geheugenlimiet, netwerk, `no-new-privileges` uit (zie opmerking) | Handmatig gedraaid |
| `deploy/Caddyfile.snippet` | 18 | Alleen `/webhooks/github` (en eventueel `/healthz`) naar buiten, rest 404 | **Niet getest** |
| `package.json` | 27 | Afhankelijkheden, scripts, versies | — |
| `tsconfig.json`, `tsconfig.build.json` | 15 | Strikte opties, outDir | — |
| `.dockerignore`, `.gitignore` | 12 | `secrets/`, `.env`, `data/` niet in image of git | — |

Aandachtspunten: image is niet opnieuw gebouwd na de skills-wijzigingen. OAuth-token in de container is niet getest.

Besluit: **ONVOLLEDIG** (inhoudelijk OPMERKINGEN) · P0 0 · P1 0 · P2 1 · P3 8. Niet uitgevoerd: inhoud `.env.example`, `tsc`, `caddy validate`; er is niets gebouwd of gestart.

| Ernst | Bevinding | Plek |
|---|---|---|
| P2 | Basis-image 7 maanden oud en niet gepind; `up --build` pullt niet opnieuw | `Dockerfile:2,10`, `README.md:60` |
| P3 | `no-new-privileges` uit, onderbouwing alleen van de ontwikkelhost | `docker-compose.yml:22-23` |
| P3 | Geen `init`, geen SIGTERM-handler: zombies na SIGKILL, `docker stop` 10 s | `docker-compose.yml`, `Dockerfile:26` |
| P3 | Geen `pids_limit` en `memswap_limit` | `docker-compose.yml:24-25` |
| P3 | Open egress en gedeeld extern netwerk, risico door niemand aanvaard | `docker-compose.yml:27,37-39` |
| P3 | Build-supply-chain: install-scripts, native binary buiten lockfile, CLI zonder lockfile | `Dockerfile:5,13,15` |
| P3 | Caddy-snippet: ongeldige syntax in commentaarregel, geen body-limiet | `deploy/Caddyfile.snippet:12-13` |
| P3 | Ignore-bestanden onvolledig, gitleaks-allowlist sluit een skill-bestand uit | `.gitignore`, `.dockerignore`, `.gitleaks.toml:7` |
| P3 | vitest 3.2.7 met advisories (alleen dev, niet bereikbaar) | `package.json:29` |

Open vragen: egress-eigenaar, `no-new-privileges` op de server, OV-1 (aparte runner-container). Correctie op stap 5: Docker herstart een unhealthy container niet, dus de healthcheck leidt niet tot herstart.



---

## Stap 9 — Documentatie (183 regels)

Status: **Overgeslagen** (geen codereview)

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

Status: **Gedaan, bevindingen open** (2026-12-11), zie [docs/reviews/stap-10.md](docs/reviews/stap-10.md)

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

Besluit: **OPMERKINGEN** · P0 0 · P1 0 (de P1 van stap 4 staat nog open) · P2 2 · P3 8. 69/69 tests slagen via `npm test`; geen coverage en geen echte mutatietest.

| Ernst | Bevinding | Plek |
|---|---|---|
| P2 | Lege `WEBHOOK_SECRET` wordt geaccepteerd: iedereen kan dan een geldige handtekening maken | `server.ts:13-22,35` |
| P2 | Markersanering alleen op `f.body` getest; `sanitize` weghalen bij `summary` laat de suite groen | `test/format.test.ts:48-52` |
| P3 | Volgorde allowlist en reactie niet vastgelegd; MEMBER/COLLABORATOR en Bot niet getest | `test/auth-decide.test.ts:31-43` |
| P3 | Delivery-dedupe-test leunt op timing | `test/server.test.ts:191-200` |
| P3 | HMAC over ruwe bytes niet op serverniveau getest | `test/server.test.ts:61-65` |
| P3 | Mutaties in bereikskeuze overleven (`latestPassing`-sort, `isAncestor`) | `marker-verdict.test.ts:15-20`, `range.test.ts:12,15` |
| P3 | `pruneDeliveries`, `prune` en dedupe-sleutel alleen positief getest | `test/queue.test.ts:11-20` |
| P3 | Worker-foutpad nooit geraakt | `worker.ts:20-24` |
| P3 | Misleidende testnaam "does not fall back on timeouts" | `test/claude.test.ts:56-59` |
| P3 | Hygiëne `server.test.ts`: tmp-map, open server op `0.0.0.0`, vaste sleeps | `test/server.test.ts` |

Het rapport bevat een geprioriteerde lijst van 14 voor te stellen tests. Bovenaan: markervervalsing, runnergrenzen met een nep-`bin`, checkout met een tijdelijke git-repo en verdict-ontdubbelen.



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
