# Sentinel-review stap 8: Container en deployment

Besluit: **ONVOLLEDIG** (inhoudelijk OPMERKINGEN) · P0: 0 · P1: 0 · P2: 1 · P3: 8
Bereik: `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile.snippet`, `package.json`, `tsconfig*.json`, `.dockerignore`, `.gitignore`, `.env.example` op HEAD c86b705. Geen diff.
Waarom ONVOLLEDIG: drie controles draaiden niet: inhoud `.env.example` (lezen geweigerd, alleen gitleaks-scan: schoon), `tsc` (geblokkeerd door een hook; config alleen gelezen), `caddy validate` (caddy niet geïnstalleerd). Als die schoon zijn wordt het besluit OPMERKINGEN. Ook mijn eigen poging om `.env.example` en `tsc` te draaien is geweigerd; niet omzeild.
Verificatie wel gedaan: `docker compose config` geldig, gitleaks schoon (3 commits + dir), `npm audit` prod 0 (alles: 2 critical + 1 moderate, alleen dev), lockfile v3 met integrity, trivy config 0, `docker image inspect` (gebruiker `node`, healthcheck). Niet gebouwd of gestart: runtime-gedrag (CLI met read-only root, OAuth-token, eigenaar `/data`, setuid-inventaris) niet aangetoond. CI ontbreekt.
(Rapport door Sentinel, ingekort en weggeschreven door de hoofdsessie.)

Basis is goed: non-root (`node`, uid 1000), read-only root, `cap_drop: ALL`, geen poorten en geen docker.sock, secrets via `_FILE`, CLI gepind op 2.1.345, Caddy laat alleen `POST /webhooks/github` door.

## P2
**Verouderde, niet-gepinde basis-image** — `Dockerfile:2,10`, `README.md:60` (geverifieerd). `sentinel:local` is vandaag gebouwd, maar de eerste laag is gelijk aan die van de lokale `node:24-bookworm-slim` van 2026-04-22 (Node 24.15.0; host draait 24.18.0). De Node HTTP-parser (achter Caddy, vanaf internet bereikbaar) en OS-libraries krijgen geen securityreleases; `docker compose up -d --build` pullt de basis niet opnieuw. Fix: pin op digest, Dependabot/Renovate, `docker compose build --pull` in de README, periodiek herbouwen.

## P3
- `no-new-privileges` uit (`docker-compose.yml:22-23`): onderbouwing is één waarneming op de ontwikkelhost, niet op de server (plan §11 open). Restrisico beperkt (`cap_drop: ALL`, read_only, non-root). Zet aan op de server en strip setuid/setgid in de Dockerfile (`find / -xdev -perm /6000 -type f -exec chmod a-s {} +`).
- Geen init-proces (`docker-compose.yml`, `Dockerfile:26`): Node is PID 1, `src/` heeft geen SIGTERM-handler (`docker stop` wacht 10 s, dan SIGKILL); kleinkinderen van Claude (bv. `rg`) worden na SIGKILL (`runner.ts:46`) wees en blijven zombie. Fix: `init: true` en SIGTERM-handler met `app.close()`.
- Geen `pids_limit` en `memswap_limit` (`docker-compose.yml:24-25`): tot 3 GB extra swap mogelijk. Fix: `pids_limit: 256`, `memswap_limit: 3g`.
- Netwerk en egress (`docker-compose.yml:27,37-39`): `web` is een gedeeld extern netwerk; andere containers bereiken `:8080` (`/healthz` open), sentinel bereikt die containers en het internet. Plan §12 en README:73 verschuiven het naar host-niveau, dat is niet ingericht en geen eigenaar heeft het risico aanvaard.
- Supply chain bij de build (`Dockerfile:5,13,15`): `npm ci` draait install-scripts; `better-sqlite3@12.11.1` haalt een native binary van GitHub-releases buiten lockfile-integrity; `npm install -g @anthropic-ai/claude-code@2.1.345` als root zonder lockfile voor transitieve dependencies; apt-pakketten niet gepind. Fix: `npm ci --ignore-scripts` + gerichte `npm rebuild better-sqlite3`, of bewust aanvaarden.
- Caddy-snippet (`deploy/Caddyfile.snippet:12-13`): de commentaarregel `@notgithub … ; respond @notgithub 403` is geen geldige syntax (`;` werkt niet; reload-fout als je het letterlijk overneemt); geen body-limiet op proxyniveau (handhaving zit in Fastify, `server.ts:56`). Routing klopt: alleen POST op het exacte pad, rest 404 (ook `/healthz`). Niet gevalideerd. Fix: matcher en `respond` op aparte regels, `client_ip` met `trusted_proxies` achter CDN, optioneel `request_body { max_size 1MB }`.
- Ignore-bestanden (`.gitignore:1-5`, `.dockerignore:1-9`, `.gitleaks.toml:7`): `.gitignore` mist `.env.*` (met `!.env.example`), `*.pem`, `*.db`; `.dockerignore` mist `.git`, `.env.*`, `*.pem` (impact laag: COPY is selectief). De gitleaks-allowlist sluit `config/skills/secrets-detectie/SKILL.md` helemaal uit, een echt secret daar wordt gemist; gebruik een allowlist op patronen.
- Dev-dependencies met advisories (`package.json:29`, vitest 3.2.7): `tinypool` (critical, GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr) en `@vitest/mocker` (moderate); alleen dev, niet in de image (`npm prune --omit=dev`, `Dockerfile:8`), niet bereikbaar. Upgrade vitest apart (npm noemt 5.1.2, major).

## Raakt aan eerdere reviews
- Stap 3 P2-4 / OV-1: de compose voegt geen tweede laag toe. Compose-secrets zonder swarm zijn bind-mounts met host-rechten; README:59 zegt `chmod 644`. `/run/secrets/*`, `/proc/1/environ` (met `.env`-waarden) en `/data` zijn leesbaar voor uid 1000. Andere uid voor Claude kan niet met `cap_drop: ALL`; wel een aparte runner-container zonder secret-mounts.
- Stap 3 P2-2 / stap 4: HOME moet door read_only op tmpfs; `/work` (uid 1000, 0700) voldoet, dus "HOME buiten cwd" kan binnen `/work`.
- Stap 4/5: tmpfs telt mee in `mem_limit`; ENOSPC → stap 5 (`mkdtemp` buiten `try`). `/tmp` is 64 MB en Claude gebruikt die als TMPDIR (niet gezet in `runner.ts:35-40`).
- **Correctie op stap 5 P2-1 (event loop/healthcheck):** met `restart: unless-stopped` herstart Docker een unhealthy container niet (geen swarm/autoheal), dus de healthcheck leidt niet tot herstart of `failRunning`. Een vastgelopen proces herstelt ook niet vanzelf. De formulering "healthcheck kan herstart veroorzaken" in stap 5 is hiermee achterhaald.

## Open vragen
1. Egress en netwerk (plan §12): eigen netwerk tussen Caddy en sentinel plus egress-filter, of aanvaardt een benoemde eigenaar het open egress-risico?
2. `no-new-privileges` (plan §11): aanzetten op de server en uitkomst vastleggen; setuid strippen los van de host.
3. OV-1 (stap 3): tweede laag op containerniveau of de enkele laag accepteren.
