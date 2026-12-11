# Sentinel

Zelfgehoste GitHub App die op `@sentinel code review` / `@sentinel security review` in PR-comments een review doet met Claude Code (headless, via je abonnement). Alleen voor eigen gebruik op eigen repo's; geen multi-tenant dienst.

## Gebruik

```
@sentinel code review
@sentinel security review
@sentinel code review opus_55 high      # model en/of effort overschrijven
@sentinel security review sonnet_55
```

- Alleen logins in `ALLOWED_USERS` **én** met association owner/member/collaborator. Alles anders wordt stil genegeerd.
- Model-aliassen en effort (`low|medium|high|xhigh|max`) komen uit `config/AGENTS.md`; een override geldt voor alle passes en gaat boven skills en type-defaults. Bij een expliciet gekozen model is er geen fallback.
- Standaard: code review = Opus 5.5 `medium`; security review = Fable 5.2 `medium`, met Opus 5.5 `high` als fallback **alleen** bij een limiet of refusal.
- Bereik: commits sinds de laatste *geslaagde review* (laatste review van dat type door de bot met `verdict=approved`); anders de hele PR. Na een force-push: hele PR, met melding. Zelfde head + geen override: korte melding, geen run. Met override wordt het vorige bereik opnieuw gereviewd.
- Resultaat is altijd een `COMMENT`-review (nooit formele approve) met inline comments waar de regel in de diff staat, en een verborgen marker `<!-- sentinel:type=…;sha=…;base=…;verdict=approved|changes -->`. Het verdict volgt uit de bevindingen (`changes` bij critical/high); het model kan het niet versoepelen.

## Configuratie (`config/`, read-only gemount)

- `AGENTS.md`: YAML-frontmatter (model-aliassen, model/effort/fallback per type, limieten) + algemene instructies voor de agent.
- `prompts/code.md`, `prompts/security.md`: prompttemplates per type.
- `skills/<naam>/SKILL.md`: elke skill is een eigen *pass* (eigen `claude -p`-run) bovenop de **basis-pass**, die altijd draait. Bevindingen worden samengevoegd tot één review. Meegeleverd: `secrets-detectie` en `dependency-audit` (security, `sonnet_55` `medium`), `rls-isolation-reviewer` (security, type-default) en `design-drift` (code, type-default). Frontmatter:

```yaml
---
name: sql-injectie
description: Gerichte controle op SQL-injectie
types: [security]          # code en/of security
model: sonnet_55           # optioneel, alias uit AGENTS.md
effort: high               # optioneel
fallback: { model: opus_55, effort: high }   # optioneel
paths: ["**/*.sql", "**/migrations/**"]      # optioneel: skill draait alleen als de diff zo'n bestand bevat
---
Instructies voor deze pass…
```

Ontbrekende velden erven van het type. Een ongeldige skill stopt de service bij het opstarten (geen stil overslaan). De skill-pass krijgt alleen de skill als instructie (geen type-prompt), zodat hij gefocust blijft. Naast `diff.patch` leest hij `context/commits.patch` (diff per commit) en `context/dependencies.patch` (manifesten en lockfiles). Skill-tekst wordt aan de systeemprompt van die pass toegevoegd (niet als skill-bestand in de gereviewde repo).

## Installatie

### 1. GitHub App aanmaken
GitHub → Settings → Developer settings → GitHub Apps → New:
- **Webhook URL**: `https://sentinel.carlokop.nl/webhooks/github`; **Webhook secret**: lang willekeurig (`openssl rand -hex 32`) → `secrets/webhook_secret`.
- **Repository permissions**: Contents: Read, Metadata: Read, Pull requests: Read & write, **Issues: Read & write**.
  - Issues:write is alleen nodig voor de 👀-reactie op een comment (de GitHub-docs noemen Issues:write voor "create reaction for an issue comment"). Wil je dat niet geven, laat de `react`-aanroep weg in `src/server.ts`; of `Pull requests: write` volstaat, test dat dan zelf.
- **Subscribe to events**: *Issue comment* en *Pull request review comment*.
- **Where can this app be installed**: Only on this account.
- Na het aanmaken: noteer **App ID** en **slug**, genereer een **private key** → `secrets/app_private_key.pem`.
- Install App → alleen geselecteerde repo's.

### 2. Claude-token
Op een machine waar je bent ingelogd: `claude setup-token` → token in `secrets/claude_oauth_token`. Zet **nooit** ook `ANTHROPIC_API_KEY` (auth-conflict); de service geeft die ook niet door aan Claude.

### 3. Starten
```bash
cp .env.example .env        # APP_ID, APP_SLUG, ALLOWED_USERS invullen
mkdir -p secrets && chmod 700 secrets   # drie bestanden hierboven, chmod 644 (of leesbaar voor uid 1000)
docker network create sentinel-proxy   # eenmalig; voeg dit netwerk ook toe aan de Caddy-container
docker compose build --pull && docker compose up -d
```
De container publiceert geen poort en hangt aan het externe netwerk `sentinel-proxy` (alleen Caddy en sentinel) en aan een eigen uitgaand netwerk `sentinel-egress`. Healthcheck is ingebouwd. Een herstart haalt een nieuwe basis-image alleen met `--pull`: bouw periodiek opnieuw (bijv. maandelijks) en bump de digest in de `Dockerfile` bewust.

### 4. Proxy (Caddy)
Voeg `deploy/Caddyfile.snippet` toe aan de Caddyfile op de NAS (`/volume1/docker/reverse-proxy/Caddyfile`) en herlaad Caddy. Alleen `POST /webhooks/github` gaat door; alles anders (ook `/healthz`) geeft 404.

**IP-allowlist (optioneel)**: haal de ranges op met `curl -s https://api.github.com/meta | jq -r '.hooks[]'`, zet ze in de `@notgithub`-matcher uit de snippet en herlaad Caddy. Ververs dit periodiek (bijv. maandelijks); de ranges veranderen af en toe. De signatuurcontrole blijft de echte beveiliging.

## Beveiliging in het kort
- Webhook: HMAC over de ruwe body (timing-safe), body-limit 1 MB, dedupe op `X-GitHub-Delivery`, direct 202.
- Claude krijgt **geen** GitHub-token en alleen `Read`, `Grep`, `Glob` (`--restricted`, geen Bash/web). De service doet de checkout (token via env, nooit in `.git/config`), verwijdert symlinks uit de checkout en schrijft diff/context als bestanden. PR-inhoud wordt in de prompt als onbetrouwbaar aangemerkt; modeloutput wordt gesaneerd (geen @mentions, geen vervalste markers).
- Alleen markers van `<slug>[bot]` tellen voor "geslaagde review".
- Container: non-root, read-only root, tmpfs voor werkmappen, `cap_drop: ALL`, geen docker.sock, 3 GB / 2 cpu. Uitgaand verkeer alleen naar github.com/api.github.com en Anthropic: dat dwing je af op host/netwerkniveau (firewall of egress-proxy); de container zelf beperkt het niet.
- Logs bevatten geen tokens of payloads.

## Ontwikkelen
`npm test` (vitest, CLI gemockt), `npm run typecheck`. Echte-run rooktest: zet een test-PR klaar en gebruik `@sentinel code review sonnet_55 low`.

## Aannames en keuzes om te bevestigen
Zie `docs/plan.md`.

## Geheimen-controle (alleen ontwikkeling)

gitleaks draait lokaal, niet in de Docker-image (`.githooks` en `.gitleaks.toml` staan in `.dockerignore`).

- `npm run secrets` scant de hele map.
- Na `git init` en `npm install` zet `prepare` de pre-commit-hook aan (`core.hooksPath=.githooks`); die blokkeert commits met geheimen.
- Vereist: `gitleaks` in je `PATH`.
