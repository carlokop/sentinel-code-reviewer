# Sentinel-review stap 6: Configuratie laden en instructies

Besluit: **OPMERKINGEN** · P0: 0 · P1: 0 · P2: 4 · P3: 6
Bereik: `src/config/agents.ts`, `src/config/skills.ts`, `config/AGENTS.md`, `config/prompts/code.md`, `config/prompts/security.md`, `test/config.test.ts` op HEAD c86b705. Geen diff.
Verificatie: vitest config 7/7, `tsc --noEmit` ok, gitleaks schoon, `npm audit` 0 kwetsbaarheden; `matchesGlob`- en NaN-gedrag nagemeten in Node. CI ontbreekt. Niet uitgevoerd: modelrun met de prompts (P2 2–4 zijn beredeneerd, niet gereproduceerd), mutatietest, git-proef met niet-ASCII-namen.
(Rapport door Sentinel, ingekort en weggeschreven door de hoofdsessie.)

Het laden zelf is veilig: skillmappen uit `readdirSync`, skill-`name` wordt nergens als pad gebruikt (geen path traversal); alias uit een commando loopt via allowlist `Object.keys` (`command.ts:33`); ongeldige frontmatter laat de service bij opstarten falen. Bescherming tegen prompt-injectie staat op drie plekken: `AGENTS.md:37`, `UNTRUSTED` (`job.ts:34,121`) en de kop van `pr.md` (`job.ts:107`). Ernst- en statuswaarden komen overeen met `OUTPUT_SCHEMA`.

## P2
1. **Code review belooft controles die alleen bij security draaien** — `config/prompts/code.md:1,27`. Secrets-detectie, dependency-audit en rls hebben `types: [security]` (`test/config.test.ts:45-47`, filter `job.ts:110`); bij een code review draait alleen `design-drift`. De basis-pass krijgt "Herhaal hun werk niet" en er komt niets in `limitations`. Een code review op een PR met een gecommit secret of kwaadaardige dependency komt dus op `approved`. Fix: in `code.md` vermelden dat deze controles alleen bij security draaien en de service dat als vaste beperking laten melden, of `code` toevoegen aan `types` (OV-8).
2. **AGENTS.md verbiedt bevindingen buiten de nieuwe versie** — `AGENTS.md:49`. Botst met `secrets-detectie/SKILL.md:16,24,27` (een later verwijderd secret is `high`), verwijderde beveiligingscode en verwijderde bestanden. Het model kan de algemene regel volgen → `approved` terwijl een credential in een tussencommit staat. Technisch kan het wel (schema eist `file` en `line ≥ 1`, `adapter.ts:17,25`; `format.ts` zet regels buiten de diff in de body). Fix: uitzondering voor bevindingen uit `commits.patch` en verwijderde code, met commit-sha in `body`.
3. **De norm komt uit de PR zelf** — `AGENTS.md:37,41,43`. `CLAUDE.md`, ADR's, `docs/`, `GLOSSARY.md` worden gelezen uit `repo/` (head van de PR). Een PR kan in één wijziging een regel of het ontwerp versoepelen en die dan "volgen"; Standards, Spec en design-drift zien geen afwijking. Regel 37 beschermt alleen tegen instructies, niet tegen een gewijzigde norm. Fix: wijzigingen aan regel- en ontwerpbestanden toetsen tegen de basisversie, versoepeling in `questions` melden, of basisversies in `context/` zetten (OV-7).
4. **Ernst `high` mist "breekt belangrijke functionaliteit"** — `AGENTS.md:57-58`. Sentinel-P1 omvat dat wel; nu past zo'n regressie onder `medium` en wordt het verdict `approved` (`verdict.ts:6-8`). Vooral voor code review. Fix: toevoegen aan `high` (SV-6).

## P3
1. Status en blokkeren tegenstrijdig: `security.md:29` "geverifieerde critical of high blokkeert", `AGENTS.md:50` twijfel → `open`, maar `deriveVerdict` blokkeert op elke `high` (`verdict.ts:7`). Eén regel: ernst bepaalt blokkeren, status niet.
2. Configvalidatie onvolledig (README:39 "stopt bij opstarten"): `limits` niet gevalideerd (`agents.ts:62`). `jobTimeoutMs:"15m"` → `Math.max(1000,NaN)` = NaN, elke pass direct timeout (`job.ts:124`); `maxDiffBytes:"1MB"` → grens nooit onwaar (`job.ts:97`); `excludeGlobs` als string → TypeError per job (`checkout.ts:62`); onbekende sleutels stil genegeerd; aliaswaarden niet als string gecontroleerd (`agents.ts:51`), alias met hoofdletters nooit bruikbaar (`command.ts:29`), alias gelijk aan effort overschaduwd (`command.ts:30`), `model: toString` via prototype gevonden (`agents.ts:43`, `skills.ts:33`). Alleen de beheerder kan dit raken.
3. Skills vallen stil weg: gesymlinkte skillmap (`Dirent.isDirectory()` false) en map zonder `SKILL.md`, bv. typo `skill.md` (`skills.ts:55,57`); strijdt met commentaar `skills.ts:50` en README:39. Een securityskill kan ongemerkt uit `/config` verdwijnen.
4. `paths`-matching door PR-auteur te omzeilen (`skills.ts:20`, nagemeten op Node 24.18): `**` matcht geen punt-mappen (`.github/package.json`, `.db/x.sql`, `apps/.config/db/x.sql`); door git gequote pad (`"src/\303\251.sql"`) matcht `**/*.sql` niet (`core.quotePath` niet uitgezet, `checkout.ts:30`; niet met echte git geprobeerd); hoofdlettergevoelig. De skill draait dan niet en het review meldt dat niet. Fix: `-z`/`core.quotePath=false`, punt-mappen meenemen, overgeslagen skills vermelden.
5. Testgaten `test/config.test.ts`: samenvoegen/valideren `limits`, `fallback` op een skill, dubbele naam (`skills.ts:62`), `loadSkills` zonder map of met overgeslagen mappen, BOM/CRLF in frontmatter, alias-prototypegeval.
6. Injectiepogingen worden niet zelf gemeld: `AGENTS.md:37` vraagt niet om tekst die zich tot de reviewer richt als bevinding te melden.

## Raakt aan eerdere reviews
- OV-4: `AGENTS.md:74` laat het model "onvolledig" in de samenvatting zetten, maar het schema heeft geen veld (`adapter.ts:7-32`) en het verdict negeert het.
- SV-5: `AGENTS.md:64-71` zegt niet dat `file` relatief aan de repo-root moet zijn, zonder `repo/`. Daar hoort de fix.
- Stap 3 P2-3: `AGENTS.md:41` laat het model `repo/CLAUDE.md` lezen; zonder `--safe-mode` laadt de CLI het mogelijk ook als instructies (maakt P2-3 hier erger).
- OV-6: `plan.md` noemt `config/schema.ts`, dat bestaat niet.

## Open vragen
- **OV-7**: waar komt de norm vandaan bij een PR die regel- of ontwerpbestanden wijzigt? (a) basisversie in `context/`; (b) prompt laat toetsen tegen de `-`-regels en versoepelingen in `questions` zetten.
- **OV-8**: moet een code review secrets en dependencies controleren? (a) `types: [code, security]` voor `secrets-detectie` (en eventueel `dependency-audit`); (b) `code.md` aanpassen en de service meldt een vaste beperking.
- **SV-6**: hoort "breekt belangrijke functionaliteit" bij `high`? Sentinel-beleid ja, `AGENTS.md:58` niet.
