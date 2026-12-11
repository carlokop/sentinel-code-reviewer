# Claude's isolation is one layer (`--restricted`), verified by a smoke test

Status: **proposed**: becomes accepted only after `npm run rooktest` passes against the real CLI and the result is recorded in `docs/spike.md`.

Claude runs in the same container and as the same user as the service, so the App private key, the OAuth token (`/run/secrets/*`), `/data` and `/proc/self/environ` are readable at OS level. The only barrier is the CLI's own confinement (`--restricted`, only Read/Grep/Glob, minimal environment, `--safe-mode`, a working directory that holds only `repo/` and `context/`). Compose secrets are bind mounts with the host's file mode, so file permissions cannot separate them from the process that runs Claude.

Decision (pending the smoke test): accept this single layer, with `scripts/rooktest.ts` as the safeguard: run it after every CLI upgrade and before every release. If it fails, Claude moves to a separate runner container that has no secret mounts (separate plan, go-live waits).

Why not a different uid: `cap_drop: ALL` removes the capabilities needed to switch user inside the container.
