# Sentinel-review stap 10: Testsuite

Besluit: **OPMERKINGEN** · P0: 0 · P1: 0 (stap 4 P1 staat nog open, niet opnieuw geteld) · P2: 2 · P3: 8 (nieuwe bevindingen)
Bereik: `test/*.ts` in de werkboom op HEAD c86b705 (9 gecommit + `test/server.test.ts`, nog niet gecommit). Geen diff.
Verificatie: `npm test` 10 bestanden, 69/69 geslaagd (`npx vitest run` werd door een hook geblokkeerd). Geen echte secrets en geen netwerk (GitHub en `runJob` gemockt, placeholders). gitleaks schoon. HMAC met lege sleutel nagemeten in Node. CI ontbreekt. Niet uitgevoerd: coverage (geen provider, installeren mag niet), echte mutatietest (mutaties alleen beredeneerd).
(Rapport door Sentinel, ingekort en weggeschreven door de hoofdsessie. Sentinel merkte op dat `stap-08.md` nog niet bestond toen hij liep; de stap-8-bevindingen zijn daarom niet meegenomen in de lijst hieronder.)

Echt getest: handtekening, delivery-dedupe, lock per PR, allowlist. Valse zekerheid zit in: markersanering alleen op `f.body`; volgorde- en argumentfouten die geen test laat falen; foutpaden die nooit geraakt worden. De securitygrenzen met de meeste impact (runner `--restricted` en minimale env, checkout/symlinks, job-orkestratie) hebben nog geen enkele test.

## P2
1. **Lege `WEBHOOK_SECRET` wordt geaccepteerd en is ongetest** — `src/server.ts:13-22,35`. `env()` geeft `""` terug en `secret()` geeft `"".trim()` bij een leeg bestand; HMAC met lege sleutel werkt (nagemeten). Is `secrets/webhook_secret` leeg, dan kan iedereen een geldige handtekening maken, een payload vervalsen met toegestane login en association `OWNER`, en met `installation`/`repo`/`pr` naar keuze reviews starten (kost abonnementstokens, bot plaatst reacties). Ook `ALLOWED_USERS` wordt bij opstarten niet getest. Voorwaarde: verkeerde configuratie. Geverifieerd door de code te lezen, niet tegen de draaiende server. Fix: weigeren bij lege of te korte secret; test: start met `WEBHOOK_SECRET=""` moet throwen.
2. **Markersanering alleen voor `f.body` getest** — `test/format.test.ts:48-52`. `sanitize` wordt ook gebruikt voor `summary` (`format.ts:50`), `title`/`suggestion` (`:16-17`), `notes` (`:51`), `questions`/`limitations` (`:57-58`). `sanitize` weghalen bij `summary` laat de suite groen, terwijl `summary` vóór de echte marker staat en `parseMarker` de eerste match neemt (`marker.ts:10`). Beredeneerd als mutatie. Test: parametrisch per veld dat model of PR kan beïnvloeden → `parseMarker(body).verdict === "changes"` en geen werkende `@mention`.

## P3
3. **Volgorde allowlist en reactie niet vastgelegd** — `test/auth-decide.test.ts:31-43`. `mallory` alleen met geldig commando; verschuift de allowlist-check (`decide.ts:39`) naar ná de `invalid`-reply (`:44`), dan blijft alles groen en laat een buitenstaander de bot tekst posten die deels van hem is (`command.ts:39`, 40 tekens). Tests: `mallory` met `@sentinel code review nonsense` en op een gesloten PR → `ignore`; positieve gevallen `MEMBER`/`COLLABORATOR`; `comment.user.type === "Bot"`.
4. **Delivery-dedupe-test leunt op timing** — `test/server.test.ts:191-200`. Is de job nog actief, dan verbergt de job-dedupe (`db.ts:44-48`) een kapotte `markDelivery`. Test: zelfde delivery-id met andere PR → geen job voor de tweede.
5. **HMAC over ruwe bytes niet op serverniveau getest** — `test/server.test.ts:61-65`. Body is steeds `JSON.stringify(...)`; HMAC over opnieuw geserialiseerde JSON blijft groen. Test: body met extra spaties, `é` en `\/` → 202 en job; één byte gewijzigd → 401.
6. **Mutaties in de bereikskeuze overleven** — `latestPassing`: invoer staat al op volgorde (`marker-verdict.test.ts:15-20`), sort in `marker.ts:20` weghalen blijft groen (test: twee `approved`-reviews omgekeerd aanbieden). `isAncestor: () => true/false` negeert zijn argument (`range.test.ts:12,15`); `isAncestor(last.sha)` → `isAncestor(mergeBase)` in `range.ts:26` blijft groen (gebruik `(s) => s === LAST.sha`).
7. **Opschonen en dedupe-sleutel alleen positief getest** — `test/queue.test.ts:11,14-20`. `pruneDeliveries` zonder `WHERE` blijft groen (bescherming tegen replay na herstart vervalt); `prune` (`db.ts:90-92`) mag queued/running niet raken, niet getest; dedupe op andere `repo` of `effort` (`db.ts:45-46`) niet gevarieerd.
8. **Worker-foutpad nooit geraakt** — `src/queue/worker.ts:20-24`; `server.test.ts:121` laat `runJob` altijd slagen. Geen test op status `failed` met foutmelding of op `active--` en doorgaan met de volgende job. Test: `runJob` één keer rejecten, tweede PR moet `done` worden.
9. **Misleidende testnaam** — `test/claude.test.ts:56-59`: "does not fall back on timeouts" test alleen `reason: "other"`, er wordt geen `TimeoutError` gegooid (hoort bij stap 3).
10. **Hygiëne en flakiness in `server.test.ts`**: `mkdtemp`-map nooit verwijderd (`:83`, `afterAll` `:115`); server niet gesloten en luistert op `0.0.0.0` (`server.ts:96`) met een bekende secret; `freePort` TOCTOU (`:35-43`); negatieve checks met vaste sleeps van 50 ms (`:157,174,214,222`), nu deterministisch omdat `enqueue` synchroon loopt maar vals groen zodra er een `await` voor komt. Beter: `waitFor` op een expliciet "verwerkt"-signaal of log.

## Geconsolideerde lijst voor te stellen tests (prioriteit; bron)
1. **Markervervalsing** (stap 4 P1 + N2): vervalste marker in `excluded`, `f.file`, `c.path` (422-terugval, `client.ts:102-105`) en alle velden uit N2 → verdict blijft `changes`; bij twee markers wint de laatste.
2. **Runnergrenzen** (stap 3 P2-1), met nep-`bin` (node-script dat argv en env teruggeeft of slaapt): argv bevat `--restricted`, `--tools Read,Grep,Glob`, `--allowedTools`, geen Bash; env-sleutels precies `PATH, HOME, CLAUDE_CODE_OAUTH_TOKEN, DISABLE_AUTOUPDATER` ook als de test-env `GITHUB_TOKEN`/`ANTHROPIC_API_KEY` bevat; timeout → SIGKILL + `TimeoutError`; niet-JSON → `other`; stdout afgekapt op 5 MB.
3. **Checkout** (stap 4 P2-5), tijdelijke git-repo zonder netwerk: `removeSymlinks` (geneste link, map-link, `.git`), token alleen via `GIT_CONFIG_*` (niet in argv of remote-URL), `excludePathspecs`.
4. **Verdict-ontdubbelen** (stap 4 P2-1): `low` "Hardcoded key" + `high` "hardcoded key" → `changes`.
5. **Webhookgrens** (N1, N4, N5): lege secret weigeren, raw-byte HMAC, deterministische delivery-dedupe, body > 1 MB → 413.
6. **Allowlist** (N3): volgorde, MEMBER/COLLABORATOR, `user.type` Bot.
7. **`runJob`/`execute`** (stap 5 P2-2): lijst uit stap-05, plus 50k bestandsnamen < 100 ms en "te groot"-melding (stap 5 P2-1).
8. **Worker-foutpad** (N8).
9. **`context.ts` en `parseDiffLines`** (stap 4 P2-5): `capText`/`commitsPatch`/`dependenciesPatch` met afkapgrens; `parseDiffLines` met meerdere bestanden en hunks, hernoeming, `/dev/null`, `+++` in hunk, pad met spatie.
10. **Fallback/adapter** (stap 3): refusal-fallback, `TimeoutError` zonder fallback, skill zonder model met fallback, fallback met hetzelfde model valt weg, plafond 20, `end_line < line`.
11. **Bereik en marker** (N6) en **queue** (N7).
12. **Config** (stap 6 P3): `limits` (NaN, negatief), `fallback` op een skill, dubbele naam, `loadSkills` zonder map, BOM/CRLF, alias `__proto__`; `config.test.ts:56-57` aanpassen als OV-9 de `paths` verruimt.
13. **`github/client.ts`**: bij 422 de marker aan het eind en bevindingen in de body; geen terugval bij andere statussen dan 422; `react`/`unreact`-route per `kind`; gemockte `@octokit/app`.
14. **Logs** (stap 1): spy op `console.log`; payload en token mogen nooit in een logregel.
