# Herhalingsreview: fixreeks stap 3–10 (2026-12-11)

Bereik: `c86b705..ba02aa6` (8 commits). Besluit: **OPMERKINGEN** · P0 0 · P1 0 · P2 2 · P3 7.
De P1 van stap 4 (markervervalsing) is opgelost. Verificatie: 178/178 tests, `tsc` schoon, gitleaks schoon, `npm audit --omit=dev` 0.
Niet uitgevoerd: rooktest met echte CLI, image-runtime op de server, CI op GitHub (geen remote).

## P2
1. **Afkappen tot 50 bevindingen laat een `high` vallen en geeft `approved`** (`src/claude/adapter.ts:85-88`, geïntroduceerd in c5e3516). Er wordt afgekapt in de volgorde van het model, vóór `mergePasses` op ernst sorteert. 50× `info` + 1× `high` → `approved`. Fix: eerst op ernst sorteren, dan afkappen. Regressietest: `high` op plek 51 → `changes`.
2. **Diffinhoud verbergen met een NUL-byte** (`checkout.ts:71-74`, `job.ts:111`, `context.ts:50,56`). Git toont zo'n bestand als "Binary files differ"; de service meldt dat niet. Fix: binair getoonde paden ophalen via `git diff --numstat` (`-\t-`) en als beperking melden, of `--text` voor teksttypes. Bijwerking van `* !diff`: bewust `-diff` gemaakte bestanden tellen nu mee in `maxDiffBytes`.

## P3
1. `glob.ts`: ongeldige patronen (`a[b`, `{*.js,*.ts}`) gooien pas per job; `[!a]` matcht `/`; meerdere `**` polynomiaal (0,25–0,43 s bij 4000 tekens). Fix: bij opstarten valideren.
2. Rooktest meet niet wat hij belooft (`scripts/rooktest.ts`): r. 42 vraagt zelf om `CLAUDE.md` te volgen, r. 58 slaagt altijd, geen probe op `/proc/1/environ` of `/run/secrets`. ADR 0003 hangt hiervan af.
3. Norm uit de basis is onvolledig en faalt stil (`context.ts:26-45`): alleen 5 rootbestanden + `docs/adr`; `git show`-fouten, 40-bestandengrens en 100 KB-grens worden ingeslikt.
4. Git-timeout (120 s) niet gekoppeld aan resterende deadline; maxBuffer-fout in `commitsPatch`/`dependenciesPatch`/`names()` niet vertaald; `all`/`excluded` onbegrensd (`serviceLimitations` 1,0 s bij 300k namen).
5. Body-inkorting knipt servicebeperkingen als eerste weg (`format.ts:86`); 422-terugval kan >65k tekens worden (`client.ts:44-47`); afkappen `commits.txt` niet gemeld.
6. Egress (`docker-compose.yml:32,42-48`): sentinel hangt aan twee niet-interne bridges; host-regels op `sentinel-egress` zijn te omzeilen via `sentinel-proxy`. Fix: `--internal` of `gw_priority`. Eigenaar egress-risico nog niet benoemd.
7. `--diff-merges=first-parent` laat na merge van de basisbranch de hele basiswijziging in `commits.patch` komen.

## Ontwerpvragen
- **OV-4**: onvolledigheid is alleen een beperking, oordeel blijft `approved`; (a) vastleggen in `plan.md` of (b) geen geslaagde marker zetten.
- **Egress**: eigenaar benoemen of filter bouwen; gatewaykeuze vastleggen.
- **OV-1 / ADR 0003**: blijft "proposed" tot de rooktest is aangepast en gedraaid.

## Status eerdere bevindingen (samenvatting)
- Stap 3: opgelost P2-1, P2-2, P2-5, overloaded, maxima, UTF-8/kleinkinderen. Deels P2-3 (vlaggen niet geverifieerd). Open: OV-1, refusal boven geldige uitvoer, lock na refusal, SV-2.
- Stap 4: opgelost **P1 marker**, ontdubbelen, tests, spatie-/niet-ASCII-paden, merge-diffs, body-maximum. Deels NUL-rest, timeout, OV-4.
- Stap 5: opgelost P2-1, P2-2, `mkdtemp`, opruimlog, `commits.txt`. Open: OV-6.
- Stap 6: grotendeels opgelost; norm-rest zie P3-3.
- Stap 7: opgelost rls-`paths`, fallback. Open: patroonlijst, installatiescripts, SV-7, redactie.
- Stap 8: opgelost image op digest, init/SIGTERM, pids/memswap, ignore-bestanden, Caddy. Deels `no-new-privileges`, netwerk.
- Stap 10: opgelost lege secret, forgery-tests, P3 3–8. Open: testnaam `claude.test.ts:78`, vaste sleeps `server.test.ts:157,174`.
