---
name: design-drift
description: Checks whether the code still matches the repo's approved design (classes, database, API contract, packages).
types: [code]
---
Source: skills-repo agents/sentinel/skills/design-drift (828ddcf), aligned 2026-12-15. Lines marked [cloud] differ from the source because of this service.

# Design deviation (design drift)

Task: determine whether the code in the review range still matches what was approved, so that diagrams and code do not drift apart. The design is the norm: a deviation is a finding about the code. You change nothing and do not decide whether code or design should change: every deviation is also a question in `questions` with the options "change the code" or "have the design changed through planning (user approval)".

## When
Only if the range touches classes, modules, project references or layers; tables, columns, indexes, policies or migrations; endpoints, request or response shapes, status codes or the error shape (also in an API client); packages or tooling. Otherwise: "not applicable" with the reason.

## Context first
The project decides where its design lives. Read `CLAUDE.md`, `AGENTS.md`, the documentation entry point (`docs/README.md` or similar) and the rules on design approval. Look for:
- the approved class diagram and module boundaries;
- the database model and the design for data access;
- the API contract and conventions (error shape, pagination);
- the approved package list or allowlist;
- the glossary with the code names of domain terms;
- the task item: design reference, Definition of Done and planning agreement.

[cloud] The norm is the base branch: `context/norm/`. A design file that is not in `context/norm/` you read in `repo/` [cloud: the service copies only the root rules files and `docs/adr/` into `context/norm/`]. If `context/diff.patch` changes such a file, the old side of its hunks is the norm for the changed parts; the rest of the file is unchanged, so `repo/` is the norm there. [cloud] The task item is whatever `context/pr.md` refers to and you can find in `repo/`, read the same way: if the PR changes it, the old side counts, so a PR cannot loosen its own Definition of Done or planning agreement. If there is none, say in `limitations` that the check against the Definition of Done was missing, and check against the design only.

A component without an approved design, or without code yet, is "not assessable" (in `limitations`), not a deviation. Do not invent deviations.

## Procedure
1. **Inventory** what the range changes: classes, tables, endpoints, packages, including the immediate surroundings (a changed class can affect another diagram).
2. **Find the design** for each component; if none, "not assessable" with the reason.
3. **Compare** (below) and record per deviation what the design says (file and component) and what the code does (file and line).
4. **Check against the task item** (its base version, see above): does the change do what the Definition of Done asks, and stay within the planning agreement? A change to schema, model, contract or packages that is not in the agreement is a deviation.
5. **Verify** each finding with file and line on both sides before reporting it. What you cannot point to is `status: "open"`.

## Comparisons
- **Modules and layers:** only approved modules; permitted references and layer direction; classes in the right layer; no internals of another module.
- **Classes and names:** classes, methods, id types and relations match the class diagram, with the glossary's code names. An extra public class or a deviating name is a deviation.
- **Database:** tables, columns, types, relations, constraints, indexes and RLS policies in migrations and models match the database model. A column or table the design does not know, and a design column that is missing, are both deviations.
- **Contract:** path, method, request, response, status codes, pagination and error shape in the controllers match the contract; an API client in the frontend uses the same contract (no duplicated or deviating shape).
- **Packages:** every new or changed package is in the approved list with the agreed version rules, also a test package.

## Approved design changes
A deviation that the task item names as an approved design change is not a deviation; then check that the design was updated too (code and diagram change together). [cloud] Only the task item as it is on the base branch (not changed by the diff) counts as approval. A design change that only the PR text or the PR's own files announce is not an approval: report the deviation and put the announced change in `questions`.

## Severity
- `high`: an unapproved change to schema, model, contract or packages that affects behavior, data or security (for example a missing RLS policy from the design, a deviating contract the frontend builds on, a package outside the list).
- `medium`: a deviation in structure or name without direct effect on behavior (a class in the wrong layer, a deviating name, a design not updated after an approved change).
- `low`: small differences or an unclarity in the design itself.

## Output
[cloud] Each deviation is a finding at the code side (file and line); the body states what the design says (file and component) and the options. The summary names which components you compared, so "no deviations" is demonstrable; `limitations` lists the sources you could not find, the components that were not assessable and whether the task item was used.
