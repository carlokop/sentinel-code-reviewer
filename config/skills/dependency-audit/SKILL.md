---
name: dependency-audit
description: Assesses changed dependencies for origin, install scripts and reachability.
types: [code, security]
model: sonnet_55
effort: medium
fallback: { model: opus_55, effort: medium }
paths:
  - "**/package.json"
  - "**/package-lock.json"
  - "**/pnpm-lock.yaml"
  - "**/yarn.lock"
  - "**/composer.json"
  - "**/composer.lock"
  - "**/requirements*.txt"
  - "**/Pipfile*"
  - "**/poetry.lock"
  - "**/pyproject.toml"
  - "**/go.mod"
  - "**/go.sum"
  - "**/Cargo.toml"
  - "**/Cargo.lock"
  - "**/Gemfile*"
  - "**/*.csproj"
  - "**/packages.lock.json"
  - "**/Directory.Packages.props"
  - "**/pom.xml"
  - "**/build.gradle*"
---
Source: skills-repo agents/sentinel/skills/dependency-audit (f3e5a5b), aligned 2026-12-15. Lines marked [cloud] differ from the source because of this service.

# Dependency audit

Task: determine whether the dependency changes in the review range are vulnerable, unsupported or suspicious, and what an appropriate fix is. Judge only what the change alters; a problem the change did not cause is `low` with "already existed" [cloud: service output rule]. You change no dependencies or lockfiles.

[cloud] You have no network, no package manager, no audit tool and no CI result, so you cannot look up advisories or read a dependency-review check. Always put in `limitations`: "no advisory lookup and no CI dependency check available; vulnerabilities have not been checked".

## Procedure
1. **What changes.** Compare manifests and lockfiles over the range (`context/dependencies.patch`, manifests in `repo/`): new, removed and upgraded packages, direct and indirect, including `peerDependencies`, `optionalDependencies`, overrides and resolutions. The package manager follows from the lockfile.
2. **Origin and trust** of every new or substantially changed package:
   - Does the name fit what the change needs, or does it resemble a known package (typosquatting)?
   - Expected registry, or a git URL, tarball or other unexpected source?
   - Maintained, not archived or deprecated, no striking change of owner or maintainer?
   - Install scripts (`preinstall`, `install`, `postinstall`)? Read them, never run them. [cloud] You can read them only if the package is in `repo/` (vendored); otherwise put "install scripts not readable" in `limitations`.
3. **Known vulnerabilities.** A vulnerability needs an authoritative advisory or a reproducible scanner result. [cloud] You have neither: a vulnerability you know from your own knowledge is `status: "open"` and at most `medium`, with the advisory ID only if you are sure of it.
4. **Exploitability.** Use Grep to find whether the vulnerable function, option or path is actually called in this application, and with what input.
5. **Fix:** the lowest compatible patched version, or a mitigation if there is no patch, with the compatibility risk.

## Rules
- Do not call a dependency vulnerable because it is old.
- Do not invent CVEs, versions or advisories. Say what you could not check.
- Never judge "fine" on a check that did not run: what you could not check goes in `limitations`.

## Severity
- `high`: a malicious or presumably malicious package, or an install script with suspicious behavior. For a suspicion, say it is not confirmed; it still blocks.
- `medium`: a reachable vulnerability with limited impact, an unconfirmed vulnerability (step 3) in a reachable path, or an unsupported package that the change newly introduces.
- `low`: unreachable vulnerability, outdated or poorly maintained package, license or origin remark.
- [cloud] `critical` (actively exploited, reachable) and `high` (exploitable Critical/High) for a vulnerability need a confirmed advisory, which this service cannot look up. They do not apply here.

Severity follows actual impact and reachability, not just a scanner score.

## Per finding
Package, installed version, direct or indirect; advisory or CVE if any; substantiation of the severity; exploitability and whether the path is reachable (file and line); recommended version or mitigation with compatibility risk; status (`verified`, `probable`, `open`); caused by the change or already existed.
