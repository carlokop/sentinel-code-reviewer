---
name: secrets-detection
description: Finds exposed credentials and sensitive files in the review range, including intermediate commits.
types: [code, security]
model: sonnet_55
effort: medium
fallback: { model: opus_55, effort: medium }
---
Source: skills-repo agents/sentinel/skills/secrets-detectie (f3e5a5b), aligned 2026-12-15. Lines marked [cloud] differ from the source because of this service.

# Secrets detection

Task: find credentials and secrets that were committed or exposed in the review range, and say what must happen. Judge only what the change adds; a secret that was in the history before the range is `low` with "already existed" [cloud: service output rule]. You never rotate or revoke a credential and never try to use one.

## What you look for
- API keys and access tokens (also of external services and CI); cloud credentials.
- Database passwords and connection strings with a password.
- Private keys and certificates with private material.
- Keys for signing sessions or tokens, and other application secrets.
- Credentials in configuration, scripts, logs, Dockerfiles, CI workflows and test fixtures.
- Files that do not belong in a repo: `.env` files, key files, dumps with real data.

## Procedure
1. **Range.** Take base and head from `context/meta.json`; list commits and files from `context/commits.txt` and `context/files.txt`.
2. **Scan the diff and every single commit** (`context/commits.patch`, `context/diff.patch`), not only the final state. A secret in an intermediate commit that was later removed stays in the history.
3. **Search.** [cloud] You have no scanner (gitleaks, trufflehog); say so in `limitations`. Use Grep for known formats and suspicious names: `password`, `secret`, `token`, `api_key`, `apikey`, `private_key`, `BEGIN .* PRIVATE KEY`, `Authorization`, `AKIA`, `ghp_`, `sk-`, `://user:pass@`.
4. **Real or example.** Placeholders, documentation, test values and `example` values are not secrets. A real one has a valid format, a fitting length, a non-trivial value and a telling environment (production config, CI workflow, connection string with a host). If in doubt: `status: "open"`, and say what is needed to establish it.
5. **Scope and exposure** per confirmed find: type and service; whether the repo or PR is public; how long it was visible (which commit, branch, fork); whether it also appears in logs, releases or artifacts. [cloud] You only see the repo and the context files: what you cannot see (public or not, releases, artifacts, forks) you name as unknown.
6. **Measures:** revoke and rotate, remove from the code, clean the history where needed, prevention.

## Rules
- **Never show a secret in full**, not in the title, body, summary or anywhere else: only file, line (or range), commit sha, type, and at most the first and last two characters. If even those reveal too much, leave them out.
- **Never** log in or make a call with a found credential, not even to test whether it is still valid.
- Removing a secret in a later commit does not end the exposure: it stays in the Git history, forks and clones. A secret committed once is leaked.
- Report only what you can point to with file and commit. Do not invent finds.
- [cloud] Without full history (for example a truncated `context/commits.patch`) the scan is partial: say so in `limitations`.

## Severity
- `critical`: a confirmed, broadly usable credential (production or cloud keys with broad rights) in a publicly visible repo or PR. [cloud] You cannot check whether it is still valid: treat it as valid.
- `high`: every other confirmed real credential in the range or its commits, even if already removed. At least `high` by default; it blocks.
- `medium`: probably real with limited scope (test or sandbox, limited rights), or a sensitive file that does not belong in the repo.
- `low`: unclear, a placeholder that looks like a real format, or prevention (for example `.gitignore` or a pre-commit scan missing).

Severity follows the actual scope and exposure, not just the type of secret. A suspicion without confirmation is `medium` or `low` with `status: "open"`; make it `high` only if you cannot rule it out and a real credential is likely.

## Per finding
- File, line or range, and the commit sha it is in.
- Type of secret and service, redacted.
- Severity with substantiation; status `verified`, `probable` or `open`.
- Visibility: only in an intermediate commit, in the final state, in a fork; caused by the change or already existed.
- Measure: rotation by the owner of the credential (name the owner if the repo shows it; otherwise ask in `questions`), removal from the code, history cleanup where needed, fitting prevention.

In `limitations`: the method used (no scanner, Grep patterns), and which commits and files you did not scan, with the reason.
