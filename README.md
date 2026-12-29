# Sentinel

Self-hosted GitHub App that reviews pull requests with Claude Code (headless, via your subscription) when it sees `@sentinel code review` / `@sentinel security review` in a PR comment. For personal use on your own repos only; not a multi-tenant service.

## Usage

```
@sentinel code review
@sentinel security review
@sentinel code review opus_56 high      # override model and/or effort
@sentinel security review sonnet_56
@sentinel code review parts=12          # allow up to 12 parts for this review (any whole number from 1)
```

- Only logins in `ALLOWED_USERS` **and** with an owner/member/collaborator association are accepted. Everything else is silently ignored.
- Model aliases and effort (`low|medium|high|xhigh|max`) come from `config/AGENTS.md`; an override applies to all passes and beats skills and type defaults. With an explicitly chosen model there is no fallback.
- Defaults: code review = Opus 5.6 `medium`; security review = Fable 5.2 `medium`, with Opus 5.6 `high` as fallback **only** on a usage limit or refusal.
- Range: commits since the last *passing review* (the bot's latest review of that type with `verdict=approved`); otherwise the whole PR. After a force-push: the whole PR, with a notice. Same head and no override: a short notice, no run. With an override the previous range is reviewed again.
- Range options in the command, for one review only: `pr-only` (since a passing review only the files the PR itself changes; what a merge of the base branch brought in is skipped and counted in a note; `commits.patch` still holds every commit of the range) and `exclude=<glob>` (repeatable, added to `excludeGlobs`, listed in the review). Example: `@<app> code review pr-only exclude=docs/**/*.svg`.
- Size: a change above 400 changed lines (measured with `git diff --numstat`, without the excluded files) is reviewed in parts of 200-400 lines (files sorted by path, a test with the file it tests, a directory cut on a file boundary, a big file on a hunk boundary). Each part gets its own base pass and the skills whose paths match; `secrets-detection` and `dependency-audit` run once over the whole change (in a security review only; a code review leaves them to it), up to `partConcurrency` (3) parts run side by side, each in its own workspace, and an integration pass looks at what crosses the parts. More than `maxParts` (20) parts: no review, an error with the number of lines and parts; `parts=<n>` raises the limit for one review (same allowlist as every command). Once the parts are planned, Sentinel posts a comment ending in a hidden start marker `<!-- sentinel:start=1;type=…;sha=…;parts=K;budget=M -->` (`budget` = expected duration in minutes: setup + range checks if any + (parts / `partConcurrency` rounded up + 1) x part time, one round for a single part). It is not a result. A part that runs out of time is reported under "Not or only partly checked" and the review gets the verdict `incomplete`. A code and a security review of the same PR may run at the same time (the lock is per PR and type).
- Failure and skip messages end with a hidden marker `<!-- sentinel:error=timeout|limit|refusal|too_big|restart|closed|invalid|internal;type=…;sha=… -->` (`too_big` also `lines=N;parts=K`) or `<!-- sentinel:skip=no-new-commits;type=…;sha=… -->`.
- The result is always a `COMMENT` review (never a formal approval) with inline comments where the line is in the diff, and a hidden marker `<!-- sentinel:type=…;sha=…;base=…;verdict=approved|changes|incomplete;critical=n;high=n;medium=n;low=n;info=n;questions=n;gaps=n;parts=n -->` (the old form up to the verdict is still read). The verdict follows from the findings (`changes` on critical/high); the model cannot soften it.
- The review holds a one-sentence summary and the findings; open points that need a change or a decision are findings. "Not or only partly checked" only lists what the service itself knows (timeout, truncated or excluded input). Never checked: tests are not run and there is no advisory lookup for dependencies.
- The log has output tokens and cost (at API rates, as the CLI reports it) per pass and per job.

## Configuration (`config/`, mounted read-only)

- `AGENTS.md`: YAML frontmatter (model aliases, model/effort/fallback per type, limits: `maxDiffBytes` per part, `maxInlineComments`, `partLines`, `minPartLines`, `maxParts`, `partConcurrency`, `partTimeoutMs`, `rangeTimeoutMs`, `setupTimeoutMs`, `excludeGlobs`; `maxParts` has no maximum and there is no startup check on the job length: every review posts a start marker with its parts and expected duration, which the caller waits for; `maxFiles` and `jobTimeoutMs` no longer exist and are refused at startup) + general instructions for the agent.
- `prompts/code.md`, `prompts/security.md`: prompt templates per type.
- `skills/<name>/SKILL.md`: each skill is its own *pass* (its own `claude -p` run) on top of the **base pass**, which always runs. Findings are merged into one review. Shipped: `secrets-detection` and `dependency-audit` (security, `sonnet_56` `medium`), `rls-isolation-reviewer` (security, type default) and `design-drift` (code, type default). Frontmatter:

```yaml
---
name: sql-injection
description: Targeted check for SQL injection
types: [security]          # code and/or security
model: sonnet_56           # optional, alias from AGENTS.md
effort: high               # optional
fallback: { model: opus_56, effort: high }   # optional
paths: ["**/*.sql", "**/migrations/**"]      # optional: the skill only runs if the diff contains such a file
---
Instructions for this pass…
```

Missing fields are inherited from the type. An invalid skill stops the service at startup (no silent skipping). The skill pass gets only the skill as instruction (no type prompt), so it stays focused. Besides `diff.patch` it reads `context/commits.patch` (diff per commit) and `context/dependencies.patch` (manifests and lockfiles). Skill text is appended to the system prompt of that pass (not placed as a skill file in the reviewed repo).

## Installation

### 1. Create the GitHub App
GitHub → Settings → Developer settings → GitHub Apps → New:
- **Webhook URL**: `https://sentinel.carlokop.nl/webhooks/github`; **Webhook secret**: long and random (`openssl rand -hex 32`) → `secrets/webhook_secret`.
- **Repository permissions**: Contents: Read, Metadata: Read, Pull requests: Read & write, **Issues: Read & write**.
  - Issues:write is only needed for the 👀 reaction on a comment (the GitHub docs list Issues:write for "create reaction for an issue comment"). If you don't want to grant it, remove the `react` call in `src/server.ts`; or `Pull requests: write` may suffice, test that yourself.
- **Subscribe to events**: *Issue comment* and *Pull request review comment*.
- **Where can this app be installed**: Only on this account.
- After creating it: note the **App ID** and **slug**, generate a **private key** → `secrets/app_private_key.pem`.
- Install App → selected repos only.

### 2. Claude token
On a machine where you are logged in: `claude setup-token` → token in `secrets/claude_oauth_token`. **Never** also set `ANTHROPIC_API_KEY` (auth conflict); the service does not pass it on to Claude either.

### 3. Start
```bash
cp .env.example .env        # fill in APP_ID, APP_SLUG, ALLOWED_USERS
mkdir -p secrets && chmod 700 secrets   # the three files above, chmod 644 (or readable by uid 1000)
docker network create sentinel-proxy   # once; also add this network to the Caddy container
docker compose build --pull && docker compose up -d
```
The container publishes no port and is attached to the external network `sentinel-proxy` (only Caddy and sentinel) and to its own outbound network `sentinel-egress`. A health check is built in. A restart only fetches a new base image with `--pull`: rebuild periodically (e.g. monthly) and bump the digest in the `Dockerfile` deliberately.

### 4. Proxy (Caddy)
Add `deploy/Caddyfile.snippet` to the Caddyfile on the NAS (`/volume1/docker/reverse-proxy/Caddyfile`) and reload Caddy. Only `POST /webhooks/github` is let through; everything else (including `/healthz`) returns 404.

**IP allowlist (optional)**: fetch the ranges with `curl -s https://api.github.com/meta | jq -r '.hooks[]'`, put them in the `@notgithub` matcher from the snippet and reload Caddy. Refresh this periodically (e.g. monthly); the ranges change now and then. The signature check remains the real protection.

## Security in brief
- Webhook: HMAC over the raw body (timing-safe), 1 MB body limit, dedupe on `X-GitHub-Delivery`, immediate 202.
- Claude gets **no** GitHub token and only `Read`, `Grep`, `Glob` (`--restricted`, no Bash/web). The service does the checkout (token via env, never in `.git/config`), removes symlinks from the checkout and writes the diff/context as files. PR content is marked as untrusted in the prompt; model output is sanitized (no @mentions, no forged markers).
- Only markers from `<slug>[bot]` count for a "passing review".
- Container: non-root, read-only root, tmpfs for work directories, `cap_drop: ALL`, no docker.sock, 3 GB / 2 cpu. Outbound traffic only to github.com/api.github.com and Anthropic: enforce this at host/network level (firewall or egress proxy); the container itself does not restrict it.
- Logs contain no tokens or payloads.

## Development
`npm test` (vitest, CLI mocked), `npm run typecheck`. Real-run smoke test: set up a test PR and use `@sentinel code review sonnet_56 low`.

## Assumptions and choices to confirm
See `docs/plan.md`.

## Secrets check (development only)

gitleaks runs locally, not in the Docker image (`.githooks` and `.gitleaks.toml` are in `.dockerignore`).

- `npm run secrets` scans the whole directory.
- After `git init` and `npm install`, `prepare` enables the pre-commit hook (`core.hooksPath=.githooks`); it blocks commits containing secrets.
- Requires: `gitleaks` in your `PATH`.
