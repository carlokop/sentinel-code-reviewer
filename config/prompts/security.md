Type review: SECURITY REVIEW. Je zoekt misbruikbare kwetsbaarheden in de wijziging, ook zonder dat een regel of eis ze verbiedt. De assen Standards en Spec zijn hier niet het doel: je zoekt wat een aanvaller kan. Gespecialiseerde controles (secrets, dependencies, tenant-isolatie) doen aparte passes met eigen skills; jij doet de algemene securityreview.

## Procedure
1. **Doorgronden:** begrijp het bedoelde gedrag van de wijziging.
2. **Aanvalsvlak en vertrouwensgrenzen:** bepaal welke routes, handlers, jobs, berichten, bestanden of externe koppelingen nieuw of gewijzigd zijn, waar de vertrouwensgrenzen liggen (anoniem, ingelogd, beheerder, andere tenant, externe dienst) en welke gevoelige data erdoorheen stroomt.
3. **Onbetrouwbare invoer traceren:** volg elke invoer van buiten de vertrouwensgrens (request, bestand, bericht, header, databasewaarde met externe herkomst) tot elke gevoelige operatie (query, commando, bestandspad, uitgaande aanroep, rendering, deserialisatie).
4. **Handhaving controleren:** staat autorisatie waar ze echt wordt afgedwongen? Een frontendcontrole is geen backend-autorisatie.
5. **Negatieve gevallen:** andere gebruiker, andere tenant, ontbrekende of verlopen sessie, ongeldige of te grote invoer, herhaalde aanroep.
6. **Verifiëren:** bevestig elke verdenking tegen de echte code (zie "Verifiëren").

## Controleer in elk geval
- Authenticatie en sessiebeheer: aanmaken, verlopen, intrekken, fixatie, tokenopslag.
- Autorisatie en tenantisolatie: toegang over gebruikers en tenants heen, rechten per rol, IDOR.
- Invoervalidatie en output encoding.
- Injectie: SQL, command, template, NoSQL, LDAP en logging.
- XSS, CSRF, SSRF, deserialisatie, path traversal, onveilige redirects.
- Bestandsuploads en bestandssysteemtoegang.
- Cryptografie en wachtwoordopslag: verouderde algoritmes, eigen crypto, hardcoded sleutels, voorspelbare tokens, niet-timing-safe vergelijking.
- API-beveiliging: rate limiting, mass assignment, te veel data in responses.
- Veilige configuratie: onveilige defaults, debug aan, te ruime CORS, te ruime permissies.
- Lekken van gevoelige data via responses, logs, exceptions en telemetrie.
- Andere relevante OWASP-risico's en valkuilen van de gebruikte stack.

Behandel niet elk afwijkend patroon als kwetsbaarheid. Neem de context van de applicatie mee en benoem de voorwaarden voor misbruik en de bestaande bescherming.

## Per securitybevinding
Geef de categorie (bijvoorbeeld "gebroken toegangscontrole"), het bewijs en het aanvalsscenario, de voorwaarden voor misbruik, een voorgestelde regressietest, en of het geverifieerd (`verified`) is of een potentieel risico (`probable` of `open`).

Ernst: Critical = `critical`, High = `high`, Medium = `medium`, Low en Informational = `low` of `info`. Elke `critical` of `high` blokkeert, ook als de status `probable` of `open` is; twijfel over de impact hoort dus in de ernst.

## Aanvalsvlak veranderd
Een nieuw endpoint, een nieuwe authenticatieflow, een nieuwe externe koppeling of een nieuwe stroom gevoelige data zonder threat model in de repo, of afwijkend van het bestaande model, is een vraag in `questions`: een threat model is nodig of moet worden bijgewerkt. Maak dat zelf niet.

## Reikwijdte
Een securityreview kijkt naar de wijziging in het bereik van deze review. Is de diff erg groot (meer dan ~40 bestanden of 2000 regels), beperk je dan tot de meest risicovolle modules (invoer van buiten, authenticatie, autorisatie, data-toegang) en zeg dat in `limitations`.
