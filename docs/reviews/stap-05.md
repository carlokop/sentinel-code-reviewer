# Sentinel-review stap 5: Job-orkestratie

Besluit: **OPMERKINGEN** · P0: 0 · P1: 0 · P2: 2 · P3: 4
Bereik: heel bestand `src/review/job.ts` op HEAD c86b705. Geen diff.
Verificatie: `tsc --noEmit` ok, vitest 69/69 (incl. nog niet gecommitte `test/server.test.ts`), gitleaks schoon; kwadratische filter in Node nagemeten. CI ontbreekt. Niet uitgevoerd: mutatietest, end-to-end run met echte git/GitHub/Claude.
(Rapport door Sentinel, ingekort en weggeschreven door de hoofdsessie.)

Werkt zoals README en `plan.md` §15: werkmap in `finally` opgeruimd, fallback-lock per job, systeemprompt per pass juist, lege range met en zonder override juist. Geen injectie in git-argv: alleen hex-sha's, GitHub-waarden of een vaste refspec; untrusted tekst alleen in bestanden.

## P2
1. **Groottegrens pas na volledige diff en kwadratische filter** — `job.ts:93-98`. `excluded = all.filter(f => !files.includes(f))` (r. 96) is O(n²) en draait vóór `files.length > lim.maxFiles` (r. 97); de volledige `git diff` (r. 93) wordt eerst geladen. Gemeten: 20.000 bestanden 1,8 s, 50.000 bestanden 15,3 s synchrone blokkade; 50k–200k lege bestanden passen nog in `maxBuffer` (64 MB). Het hele proces staat stil, ook `POST /webhooks/github` en `/healthz`: GitHub-deliveries lopen na 10 s in timeout en komen niet terug. (Correctie na stap 8: met `restart: unless-stopped` herstart Docker een unhealthy container niet, dus de healthcheck leidt niet tot een herstart of `failRunning`; een vastgelopen proces herstelt ook niet vanzelf.) Trigger: toegestane gebruiker start review op PR met tienduizenden bestanden. Een diff boven 64 MB geeft de algemene fout in plaats van `UserFacingError` "te groot". Fix: eerst `--name-only`/`--shortstat` tellen, `new Set(files)`, maxBuffer-fout vertalen. Test: 50k namen < 100 ms, "te groot" als melding.
2. **Geen tests voor `runJob`/`execute`** — `job.ts:36-137`. `test/server.test.ts` mockt `runJob`. Voorstel (`vi.mock` van `checkout`, `runner`, `context` + nep-`GithubClient`): werkmap weg na succes/fout/vroege return; `unreact` met `reactionOf` en terugval `job.reactionId`; `timeoutMs` neemt per pass af en `TimeoutError` → timeout-comment + rethrow; lege range zonder override → melding zonder pass, met override passes op `last.base`; `locked` gedeeld binnen een job, niet tussen jobs; systeemprompt basis = `instructions + prompts[type] + UNTRUSTED`, skill = `instructions + skill.body + UNTRUSTED`; `types`/`paths`-filter; `UserFacingError` bij onbekend alias en te grote wijziging; `PassError`-tekst.

## P3
- `job.ts:39`: `mkdtemp` buiten `try`; bij ENOSPC op de tmpfs geen foutcomment en blijft de 👀-reactie staan.
- `job.ts:51`: `rm(...).catch(() => {})` slikt fouten in; kleinkinderen overleven SIGKILL (stap 3, P3) en `job-*` blijft staan tot herstart. Log met job-id.
- `job.ts:103`: `commits.txt` zonder limiet (alleen `maxBuffer`); gebruik `capText` of begrens aantal commits.
- Documentatie wijkt af van de code (OV-6).

## Raakt aan eerdere bevindingen (niet opnieuw geteld)
- Stap 4 P1: `job.ts:96` geeft ongesaneerde bestandsnamen (`excluded`) aan `buildReview` (r. 133); `job.ts:83-87` gebruikt de vervalste marker voor range en "geen nieuwe commits".
- Stap 4 P2 (geen git-timeout): deadline (`job.ts:116`) begint pas na `getPull`, checkout, `listReviews`, diffs en `commitsPatch`/`dependenciesPatch` (r. 65-107); ook `createReview` (r. 136) valt erbuiten. "Tijdslimiet per job" geldt alleen voor de passes.
- Stap 4 P2 (git-attributen): `job.ts:93-95,104-105`. OV-4: uitgesloten bestanden (r. 96) niet in `meta.json` (r. 106) of beperkingen.
- Stap 3 P2 (HOME leesbaar): `job.ts:114-115`, cwd = `dir` (r. 124). SV-2: override met alleen effort (r. 80) houdt fallback actief en telt in r. 85 als override.

## Aandachtspunten uit het plan
| Aandachtspunt | Uitkomst |
|---|---|
| Werkmap altijd verwijderd | Ja, met twee P3's |
| Tijdslimiet per job | Alleen voor de passes |
| Lege range met en zonder override | Juist (README:17) |
| Fallback-lock per job | Juist (`new Set` per `execute`, r. 113) |
| Systeemprompt per pass | Juist (README:39) |
| Untrusted waarden in argv | `last.sha` (r. 84) is hex-gevalideerd (`marker.ts:10`) |

## Open vraag
- **OV-6**: GLOSSARY "Pass" zegt "base prompt when the type has no skills", de code draait de basis-pass altijd (`job.ts:111`, ook `plan.md` §15 en README:24). `docs/plan.md` mappenstructuur noemt `handlers/code-review.ts`, `security-review.ts`, `merge.ts`, `queue/locks.ts` die niet bestaan (`src/handlers/` is leeg). Inschatting Sentinel: documentatie bijwerken; besluit is aan de eigenaar.
