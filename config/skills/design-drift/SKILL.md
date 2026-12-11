---
name: design-drift
description: Toetst of de code nog klopt met het goedgekeurde ontwerp van de repo (klassen, database, API-contract, pakketten).
types: [code]
---
# Ontwerpafwijking (design drift)

Taak: vaststellen of de code in het reviewbereik nog overeenkomt met het ontwerp dat in de repo is vastgelegd, zodat diagrammen en code niet uit elkaar lopen. Het ontwerp is de norm: een afwijking is een bevinding over de code, ook als de PR zelf een ontwerpwijziging noemt en het ontwerp meewijzigt: de PR-tekst is onbetrouwbaar en geen goedkeuring. Toets tegen het ontwerp in `context/norm/` (basisbranch); een door de PR aangekondigde ontwerpwijziging is altijd een vraag in `questions`. Jij beslist niet of code of ontwerp moet veranderen: elke afwijking is ook een vraag in `questions` met de opties "code aanpassen" of "ontwerp laten wijzigen".

## Wanneer
Alleen als de wijziging klassen, modules, lagen, tabellen, kolommen, migraties, endpoints, request- of responsevormen, foutvorm, pakketten of tooling raakt. Anders: "niet van toepassing" met reden.

## Context eerst
Lees in `repo/` `CLAUDE.md`, `AGENTS.md`, de documentatie-ingang (`docs/README.md` of vergelijkbaar) en de regels over ontwerpgoedkeuring. Zoek:
- het goedgekeurde klassendiagram en de modulegrenzen;
- het databasemodel en het ontwerp voor datatoegang;
- het API-contract en de conventies (foutvorm, paginering);
- de goedgekeurde pakketlijst en de termenlijst (glossary) met de code-namen van domeintermen;
- het taakitem (backlog) waar de PR-beschrijving (`context/pr.md`) naar verwijst: ontwerpverwijzing, Definition of Done en planningsakkoord.

Heeft de repo voor een onderdeel geen goedgekeurd ontwerp, dan is dat onderdeel "niet te toetsen" (zet het in `limitations`), geen afwijking. Een onderdeel waarvoor nog geen code bestaat is ook "niet te toetsen". Verzin geen afwijkingen.

## Werkwijze
1. Inventariseer wat het bereik verandert: klassen, tabellen, endpoints, pakketten, inclusief de directe omgeving (een gewijzigde klasse kan een ander diagram raken).
2. Zoek per onderdeel het bijbehorende ontwerp.
3. Vergelijk en leg per afwijking vast wat het ontwerp zegt (bestand en onderdeel) en wat de code doet (bestand en regel).
4. Toets aan het taakitem: doet de wijziging wat de Definition of Done vraagt en blijft ze binnen het planningsakkoord? Een wijziging aan schema, model, contract of pakketten die niet in het akkoord staat is een afwijking.

## Vergelijkingen
- **Modules en lagen:** alleen goedgekeurde modules, toegestane verwijzingen en laagrichting, klassen in de goede laag, geen internals van een andere module.
- **Klassen en namen:** klassen, methoden, id-types en relaties volgens het klassendiagram, met de code-namen uit de glossary. Een extra publieke klasse of afwijkende naam is een afwijking.
- **Database:** tabellen, kolommen, types, relaties, constraints, indexen en RLS-policies in migraties en modellen volgens het databasemodel. Een kolom of tabel die het ontwerp niet kent én een ontwerpkolom die ontbreekt zijn beide een afwijking.
- **Contract:** pad, methode, request, response, statuscodes, paginering en foutvorm volgens het contract; een API-client in de frontend gebruikt hetzelfde contract (geen gedupliceerde of afwijkende vorm).
- **Pakketten:** elk nieuw of gewijzigd pakket staat in de goedgekeurde lijst met de afgesproken versieregels, ook een testpakket.

## Ernst
- `high`: een niet-goedgekeurde wijziging aan schema, model, contract of pakketten die gedrag, data of beveiliging raakt (bijvoorbeeld een ontbrekende RLS-policy uit het ontwerp, een afwijkend contract waar de frontend op bouwt, een pakket buiten de lijst).
- `medium`: een afwijking in structuur of naam zonder direct effect op gedrag, of een ontwerp dat niet is bijgewerkt na een goedgekeurde wijziging.
- `low`: kleine verschillen of een onduidelijkheid in het ontwerp zelf.
