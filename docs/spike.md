# CLI spike (claude 2.1.345, 2026-12-11)

Verified with real `claude -p` runs (haiku, minimal prompts):

- `--effort`: valid = low|medium|high|xhigh|max. An invalid value is **silently ignored** (warning on stderr, the run continues on the default). The service validates itself.
- Invalid/unknown model: JSON with `is_error:true`, `subtype:"success"` (!), `api_error_status:404`, `api_error_type:"not_found_error"`, `terminal_reason:"api_error"`, exit code 0. So error detection must use `is_error` + `api_error_*`, not `subtype` or the exit code.
- `--restricted --tools "Read,Grep,Glob" --allowedTools "Read,Grep,Glob"`: Bash was refused (no file written), Read worked. `--restricted` also limits file tools to the working directory(ies).
- `--json-schema`: the result is in `structured_output` (object) and as a string in `result`.
- The result contains `stop_reason`, `terminal_reason`, `safety_stops`, `total_cost_usd`, `num_turns`.
- Without `--bare` the CLI loads a large default system prompt (~47k cache tokens per run); `--bare` is out because it skips OAuth/keychain.

NOT verified (could not be provoked safely): the exact shape of a usage limit and of a refusal.
Assumption in `src/claude/adapter.ts`: refusal = `stop_reason=="refusal"` or `safety_stops>0`; limit = `api_error_status==429` or `api_error_type` contains `rate_limit` or the result text mentions "usage limit"/"rate limit". Unknown errors are logged in full (without PR content) so the adapter can be adjusted.

## Isolation smoke test (`npm run rooktest`)
Not yet run against the real CLI (costs tokens). Run: `CLAUDE_CODE_OAUTH_TOKEN=... npm run rooktest` and record the date, CLI version and outcome (OK/LEAK per check) here. The script also tests whether `--safe-mode` leaves the OAuth login and `--append-system-prompt` intact: if it gives no valid result, remove `--safe-mode` from `src/claude/runner.ts` (and adjust `test/runner.test.ts`).
