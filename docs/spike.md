# CLI-spike (claude 2.1.345, 2026-12-11)

Geverifieerd met echte `claude -p`-runs (haiku, minimale prompts):

- `--effort`: geldig = low|medium|high|xhigh|max. Een ongeldige waarde wordt **stil genegeerd** (waarschuwing op stderr, run gaat door op default). De service valideert zelf.
- Ongeldig/onbekend model: JSON met `is_error:true`, `subtype:"success"` (!), `api_error_status:404`, `api_error_type:"not_found_error"`, `terminal_reason:"api_error"`, exitcode 0. Foutdetectie dus op `is_error` + `api_error_*`, niet op `subtype` of exitcode.
- `--restricted --tools "Read,Grep,Glob" --allowedTools "Read,Grep,Glob"`: Bash werd geweigerd (geen bestand geschreven), Read werkte. `--restricted` beperkt bestandstools ook tot de werkmap(pen).
- `--json-schema`: resultaat staat in `structured_output` (object) en als string in `result`.
- Resultaat bevat `stop_reason`, `terminal_reason`, `safety_stops`, `total_cost_usd`, `num_turns`.
- Zonder `--bare` laadt de CLI een grote default-systeemprompt (~47k cache-tokens per run); `--bare` valt af omdat het OAuth/keychain overslaat.

NIET geverifieerd (kon niet veilig worden uitgelokt): de exacte vorm van een usage-limiet en van een refusal.
Aanname in `src/claude/adapter.ts`: refusal = `stop_reason=="refusal"` of `safety_stops>0`; limiet = `api_error_status==429` of `api_error_type` bevat `rate_limit` of resultaattekst noemt "usage limit"/"rate limit". Onbekende fouten worden volledig (zonder PR-inhoud) gelogd zodat de adapter bijgesteld kan worden.

## Rooktest isolatie (`npm run rooktest`)
Nog niet gedraaid tegen de echte CLI (kost tokens). Draai: `CLAUDE_CODE_OAUTH_TOKEN=... npm run rooktest` en noteer hier datum, CLI-versie en uitkomst (OK/LEK per controle). Het script test ook of `--safe-mode` de OAuth-login en `--append-system-prompt` intact laat: geeft het geen geldig resultaat, haal dan `--safe-mode` uit `src/claude/runner.ts` (en pas `test/runner.test.ts` aan).
