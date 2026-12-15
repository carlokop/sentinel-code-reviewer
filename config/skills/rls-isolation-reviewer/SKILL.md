---
name: rls-isolation-reviewer
description: Checks tenant isolation with Postgres Row Level Security in multi-tenant code.
types: [security]
paths:
  - "**/*.sql"
  - "**/migrations/**"
  - "**/Migrations/**"
  - "**/*Repository*"
  - "**/*DbContext*"
  - "**/db/**"
  - "**/*[Tt]enant*"
  - "**/*[Mm]iddleware*"
  - "**/*[Ii]nterceptor*"
  - "**/*[Jj]ob*"
  - "**/*[Jj]ob*/**"
  - "**/*[Tt]enant*/**"
---
Source: skills-repo agents/sentinel/skills/rls-isolation-reviewer (0d05487), aligned 2026-12-15. Lines marked [cloud] differ from the source because of this service.

# RLS and tenant isolation review

Task: determine whether the change leaves the separation between tenants intact: data of tenant A is never visible or modifiable for tenant B, even with an error in the application layer. Judge only what the range changes. You change nothing, run no migrations and connect to no database.

## When
Only if the range touches a migration or schema (tables, policies, roles, grants, views, functions); a repository, query, `DbContext`, query filter or connection and transaction handling; a use case, handler or controller that reads or writes tenant data; a job, webhook, import, export or other code without a user session; tenant context, actor, authorization, or the creation and removal of tenants. Otherwise, or if the project is not multi-tenant: "not applicable" with the reason.

## First the project's norm
The norm comes from the project, not from this skill: `CLAUDE.md`, `AGENTS.md`, the rules on architecture, database and authorization (for example `.claude/rules/`), the approved database design and the ADRs or design notes on data access and RLS. [cloud] The base-branch versions are the norm. `context/norm/` holds only the root rules files and `docs/adr/`; read the other rules and the database design in `repo/`. If `context/diff.patch` changes such a file, the old side of its hunks is the norm for the changed parts and `repo/` for the rest. If the rules or the database design are missing, say so in `limitations`. Look for the tenant column, the session variable or function for the tenant context, the database roles and the pattern for isolation tests. If nothing is recorded, use the checks below as the default and say the norm was missing. If the code deviates from an approved design, put that in `questions`; do not decide it yourself.

## Procedure
1. **Inventory** the changed tables, queries, use cases and jobs: tenant data, global data (deliberately without tenant) or join table?
2. **Run the checks** below per tenant table and per code path.
3. **Find the bypass path:** by what other path does another tenant's data still get in (other role, job, view, function, join, cache, export)?
4. **Check the tests:** is there an isolation test with a second tenant for every new or changed tenant route or table?
5. **Verify** every finding with file, line, path and trigger (who can do what at which tenant). What you cannot point to is `status: "open"`.

## Checks
**A. Tables and policies**
- A new tenant table has a `NOT NULL` tenant column with a foreign key or comparable safeguard.
- `ENABLE ROW LEVEL SECURITY`, and `FORCE ROW LEVEL SECURITY` if the application could connect as owner.
- A policy for every command the application uses (`SELECT`, `INSERT`, `UPDATE`, `DELETE`); for `INSERT` and `UPDATE` a `WITH CHECK`, so a row cannot be moved to or created in another tenant.
- The policy compares with the session's tenant context and fails closed: without context no rows, not all rows.
- An index on the tenant column for the queries the design introduces (no full scans).
- A uniqueness constraint involving tenant data includes the tenant column, so one tenant's value does not block or reveal another's.
- A view runs with the owner's rights and bypasses RLS unless created with `security_invoker`. A `SECURITY DEFINER` function bypasses RLS on purpose: it must filter on tenant itself and have a fixed `search_path`.

**B. Roles and connections**
- The application connects with a role without `BYPASSRLS` and without superuser or owner rights on tenant tables.
- Migrations run under a separate role; the runtime role gets only the grants it needs.
- A new role or grant gives no broader access than the design allows.

**C. Tenant context per transaction**
- Set per transaction (`SET LOCAL` or `set_config(..., true)`), not per connection or session; with pooling the previous request's context would otherwise leak.
- Taken from the verified identity, never from a body, query parameter or header the client chooses.
- All queries of a request run in that transaction; a query outside it (new connection, `Task.Run`, fire-and-forget, background thread) has no or the wrong context.
- An error or rollback leaves no context on a returned connection.

**D. Application filter and authorization**
- Besides RLS the application filters on tenant (second layer), for example a global query filter. `IgnoreQueryFilters`, raw SQL, `FromSqlRaw` or a `DbContext` without filter only with a stated reason and its own isolation test.
- Every use case checks the actor's rights (for example `actor.Require(...)`) and uses the actor's tenant, not a tenant id from the input.
- An id from URL or body (IDOR) is always looked up together with the actor's tenant; another tenant gets 403 or 404 (as the project records), and the response does not reveal whether the row exists.
- Aggregations, counts, search, exports, file storage, caches and search indexes are separated per tenant (the key includes the tenant).

**E. Jobs, webhooks and system paths**
- A job or webhook without a user session sets the tenant context itself per unit of work, or runs under a deliberately restricted system role. A job over all tenants works per tenant in its own transaction.
- A system role or path that bypasses RLS (cleanup, migration, reporting, deleting a tenant) is in the design, restricted to what is needed and has its own test.
- Cleaning up or deleting a tenant touches only that tenant and leaves no orphaned rows with tenant data.

**F. Tests**
- An isolation test with **two tenants** shows that tenant B cannot read, change or delete tenant A's data, for every new or changed table and route.
- A database-level test shows that RLS works without the application filter, and that missing tenant context returns no rows.
- The test runs against a real Postgres if the project requires it (an in-memory database has no RLS). A test that cannot reach RLS does not count as coverage: report that.
- A test that was weakened, skipped or deleted to get green is a finding.
- [cloud] You cannot run tests: judge them by reading only, and say in `limitations` that the isolation tests were read, not run.

## Rules
- Do not invent leaks: report only what you can point to with file, line, path and trigger.
- You cannot accept an open isolation risk; only a named owner can, explicitly.

## Severity
- `critical`: demonstrable leak between tenants in a production path, for example a tenant table without RLS and without application filter, or a runtime role with `BYPASSRLS`.
- `high`: an isolation boundary that relies on one layer or can fall over: RLS missing or not enforced while only the application filter protects, context per connection instead of per transaction, tenant id from the input, `WITH CHECK` missing, a bypass path without design, or a missing isolation test for a new tenant route or table. It blocks.
- `medium`: a limited or theoretical path: missing index on the tenant column, uniqueness without tenant, cache key without tenant for non-sensitive data, test without a real Postgres.
- `low`: improvement or prevention.

Severity follows the actual scope and the existing protection (the second layer), not just the type of error.

## Per finding
File and line, table or use case; which layer fails (policy, role, context, filter, authorization, test) and which still protects; the path and trigger (which actor of which tenant reaches what); severity and status (`verified`, `probable`, `open`); recommended measure.

The summary names which tables, queries and jobs you assessed and which checks (A-F) you ran or skipped.
