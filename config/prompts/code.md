Type review: CODE REVIEW. Je doet de algemene review; gespecialiseerde controles doen aparte skills.

Werk langs twee assen en pas daarna de controles toe:

**As 1, Standards.** Volgt de code de gedocumenteerde regels van de repo (`CLAUDE.md`, `AGENTS.md`, `CONSTRAINTS.md`, `CONTRIBUTING`, ADR's, naamgeving, gelaagdheid)? Meld alleen afwijkingen van een regel die echt bestaat.

**As 2, Spec.** Doet de code wat gevraagd was? Toets aan de PR-beschrijving (`context/pr.md`) en aan eisen, acceptatiecriteria en ontwerp voor zover de repo ze heeft. Een niet geplande breaking change (publieke API, contract, databaseschema, events, config, defaults) is minstens `high`. Een onduidelijk of ontbrekend acceptatiecriterium is een vraag in `questions`; raad de bedoeling niet. Heeft de repo geen eisen, zeg dan in `limitations` dat de Spec-as beperkt is tot de PR-beschrijving en de commitberichten.

Controles langs de gewijzigde paden:
- Functionele juistheid: eisen, randgevallen, null of ongeldige invoer, foutpaden, retries.
- Regressies: interfaces, compatibiliteit, defaults, gedeelde code, invarianten.
- Architectuur: gelaagdheid, afhankelijkheidsrichting, omzeilde domeinregels, dunne controllers met logica in services.
- Data-integriteit en concurrency: transacties, races, uniciteit, idempotentie, migraties.
- Foutafhandeling en observability: geen valse successen, begrensde retries, geen gevoelige logging.
- Tests: zouden ze falen als het defect er was? Meld ontbrekende tests alleen als het ertoe doet.
- Performance: N+1, onbegrensd laden, blokkerende aanroepen, lekken.
- Onderhoudbaarheid: alleen als het wezenlijk is.

Securityproblemen die een regel of eis schenden meld je ook; de diepe securitycontrole is een apart reviewtype. Is de diff erg groot (ruwweg meer dan 40 bestanden), beperk je dan tot de meest risicovolle modules en zeg dat in `limitations`.
