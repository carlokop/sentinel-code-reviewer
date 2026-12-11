# Sentinel-review stap 7: Skills

Besluit: **OPMERKINGEN** · P0: 0 · P1: 0 · P2: 1 → herzien naar P3 (zie correctie hieronder) · P3: 7 (het rapport zelf telt 6; hier staan er 7 uitgeschreven)
Bereik: `config/skills/{secrets-detectie,dependency-audit,rls-isolation-reviewer,design-drift}/SKILL.md` op HEAD c86b705 (toegevoegd in 7bf7f22, daarna niet gewijzigd). Geen diff. Vergeleken met de Sentinel-plugin-originelen, `AGENTS.md`, `prompts/`, `OUTPUT_SCHEMA`, `planPass`, `job.ts`.
Verificatie: vitest config 7/7, gitleaks schoon (geen letterlijke secrets in de skills), `matchesGlob` nagemeten op 10 paden. CI ontbreekt. Niet uitgevoerd: modelrun met de skills (gedrag beredeneerd, niet aangetoond).
(Rapport door Sentinel, ingekort en weggeschreven door de hoofdsessie.)

Frontmatter klopt met README en test; ernst en `status` passen op `OUTPUT_SCHEMA` (`adapter.ts:19,23`). Afbakening is goed: dependency-audit zegt dat hij geen CVE's kan opzoeken en geeft een vaste limitation (`SKILL.md:33`); rls zegt dat de tests niet zijn gedraaid (`:15`).

> **Correctie (door de eigenaar aangewezen):** de skill gaat over Postgres **Row Level Security**, niet over tenantisolatie in het algemeen. De RLS-kern (policies, `ENABLE/FORCE ROW LEVEL SECURITY`, `WITH CHECK`, views, rollen/`BYPASSRLS`; controles A en B) staat in SQL en migraties en wordt door de `paths` wél gedekt; mijn voorbeelden `prisma/schema.prisma` en `drizzle/schema.ts` waren zwak, want policies staan in migraties. Wat de `paths` niet dekten is de applicatiecode die de RLS-context zet (controles C en E: `SET LOCAL`/`set_config(..., true)` per transactie, context uit de geverifieerde identiteit, jobs). Dat is een kleiner gat, dus **P3** in plaats van P2. Opgelost: de `paths` zijn uitgebreid met `**/*[Tt]enant*`, `**/*[Mm]iddleware*`, `**/*[Ii]nterceptor*`, `**/*[Jj]ob*` en de bijbehorende mappen.

## P2 (herzien naar P3, zie correctie)
**rls-`paths` dekken de beloofde controles C, D en E niet** — `rls-isolation-reviewer/SKILL.md:5-11`. De skill toetst tenantcontext uit body/header, IDOR, use cases, jobs en exports (`:40-53`), de gate kijkt alleen naar SQL, migraties, `*Repository*`, `*DbContext*`, `db/`. Nagemeten `false` voor `src/users/user.repository.ts` (hoofdlettergevoelig), `prisma/schema.prisma`, `src/drizzle/schema.ts`, `src/tenant/tenant-context.ts`, `src/Controllers/OrdersController.cs`, `src/jobs/export.ts`, `src/database/queries.ts`. Een PR die in een controller de tenant-id uit de request-body haalt laat de skill niet draaien, terwijl `security.md:1` de basis-pass vertelt dat tenantisolatie "aparte passes" zijn. Beschermt nog: `security.md:13` (IDOR). Fix: paths verruimen (`**/*[Rr]epositor*`, `**/*.prisma`, `**/*[Tt]enant*`, `**/*[Cc]ontroller*`, `**/jobs/**`) of zonder `paths` met eigen "niet van toepassing" (`:17`); `config.test.ts:265` aanpassen (OV-9).

## P3
- Gepinde skills zonder fallback — `secrets-detectie/SKILL.md:5`, `dependency-audit/SKILL.md:5`: bij `model`-pin geldt alleen `skill.fallback` (`fallback.ts:24`), die ontbreekt. Een sonnet-limiet geeft `PassError`, de job faalt en de uitvoer van de basis-pass gaat verloren (`job.ts:123`). README:39 suggereert het tegendeel. Fix: `fallback: { model: opus_55, effort: medium }` of README verduidelijken.
- Kritiek-criterium niet toetsbaar — `secrets-detectie/SKILL.md:19,27`: `critical` hangt af van "publiek zichtbare repo", `meta.json` (`job.ts:106`) bevat geen zichtbaarheid. Fix: `private` uit `getPull` in `meta.json`.
- Patroonlijst mist formaten — `SKILL.md:17`: `sk-` matcht geen Stripe `sk_live_`/`rk_live_`; ontbreekt: `github_pat_`, `gh[osu]_`, `glpat-`, `xox[bpa]-`, `AIza`, JWT `eyJ`, PGP-blok, hoge-entropie-strings bij `key`/`credential`.
- Installatiescripts — `dependency-audit/SKILL.md:41`: alleen te lezen als gevendored; in `package-lock.json` staan `hasInstallScript: true`, `resolved` (git+/http/tarball), `integrity`. Fix: daarop zoeken in `dependencies.patch`.
- Bekende kwetsbaarheid blokkeert nooit — `dependency-audit/SKILL.md:43`: "nooit hoger dan `medium`"; een algemeen bekende critical eindigt op `approved`; limitation verandert het verdict niet (OV-4). Niet vastgelegd in plan.md:39 (SV-7).
- Weglatingen t.o.v. de originelen: `rls-isolation-reviewer/SKILL.md:40-53` mist "fout/rollback laat geen context achter op de teruggegeven connectie" (C) en "tenantverwijdering raakt alleen die tenant" (E); `design-drift/SKILL.md:19-21` mist "taakitem niet gevonden of niet leesbaar → `limitations`", dus stil "geen afwijking" zonder DoD-toets.
- Redactie noemt `suggestion` en `summary` niet — `secrets-detectie/SKILL.md:22`; `suggestion` wordt publiek gerenderd (`format.ts:17`). Zeg "in geen enkel veld".

## Raakt aan eerdere reviews (niet herhaald)
- Stap 6 P2-1/OV-8: secrets en dependencies draaien alleen bij security.
- Stap 6 P2-2: `AGENTS.md:49` "alleen nieuwe versie" botst met `secrets-detectie/SKILL.md:16,24,27`; zeg in de skill welk `file`/`line` en welke commit-sha (in body) voor een secret in een tussencommit of verwijderd bestand.
- Stap 6 P2-3/OV-7: `design-drift/SKILL.md:8` ("tenzij de PR zelf een ontwerpwijziging noemt en het ontwerp meewijzigt") maakt onbetrouwbare `pr.md` tot goedkeuringsbron; het origineel eist een goedgekeurde wijziging uit het taakitem. Door de PR aangekondigde ontwerpwijziging moet altijd een vraag in `questions` zijn. Idem `rls/SKILL.md:20`.
- Stap 6 P3-4: overgeslagen skills (paths-omzeiling) worden nog steeds niet gemeld.
- Stap 4: afkapping van `commits.patch` (2 MB) en `dependencies.patch` (500 KB) en `excludeGlobs`: geen skill zet `[... afgekapt ...]` in `limitations`; `.gitattributes -diff` verbergt secrets; merge-diffs ontbreken; `DEPENDENCY_GLOBS` en `paths` lopen uiteen.
- Stap 6 P3-1: dependency-audit `high` "niet bevestigd" (`:47`) blokkeert toch, want `deriveVerdict` negeert `status`.
- OV-6: GLOSSARY "Pass" (`GLOSSARY.md:31`) is nog onjuist.

## Open vragen
- **OV-9**: moet rls-isolation-reviewer op applicatiecode draaien? (a) bredere `paths`; (b) geen `paths` (kost een pass per securityreview); (c) zo laten en `security.md` niet laten zeggen dat tenantisolatie elders gebeurt.
- **SV-7**: mag een uit modelkennis bekende critical/high in een nieuwe dependency blokkeren, of blijft het plafond `medium` met Dependabot als enige CVE-laag? Leg vast in plan.md:39.
