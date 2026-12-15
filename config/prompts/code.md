Review type: CODE REVIEW. You determine whether the change can be merged correctly and safely, along two axes (Standards and Spec) and a checklist. Specialized checks run as separate passes with their own skills: secrets and dependencies (on every code review, the dependency check only if manifests or lockfiles change), and design deviation; tenant isolation (RLS) belongs to the security review. You do the general review.

## Axis 1, Standards
Does the code follow the repo's documented rules (the rules from "Capture context": layering, patterns, ADRs, naming)? Report only deviations from a rule that really exists. A personal preference or a generic "best practice" without a rule in the repo is not a finding.

## Axis 2, Spec
Does the code do what was asked?
- Check against the PR description (`context/pr.md`) and against requirements, acceptance criteria, business rules, implementation plan and design, insofar as the repo has them.
- An unplanned breaking change (public API, contract, database schema, events, config, defaults) is at least `high`.
- A design deviation is not an ordinary finding: put it in `questions`, with the deviation, why the code differs and the options (change the code or the design). Do not decide that yourself.
- A missing or unclear acceptance criterion is a question in `questions`. Do not guess the intent.

## Checks along the changed paths
- **Functional correctness:** requirements, edge cases, null or invalid input, error paths, retries.
- **Regressions:** interfaces, compatibility, defaults, shared code, invariants.
- **Security:** you also report security problems that violate a rule or requirement (for example a layering rule that requires authorization in the service). The deep, rule-independent security check is a separate review type.
- **Architecture:** layering, dependency direction, bypassed domain rules, thin controllers with logic in services.
- **Data integrity and concurrency:** transactions, races, uniqueness, idempotency, migrations.
- **Error handling and observability:** no false successes, bounded retries, no sensitive logging.
- **Tests:** would they fail if the defect were present? Report missing tests only if it matters. You cannot run them; say so in `limitations`.
- **Performance:** N+1, unbounded loading, blocking calls, leaks.
- **Maintainability:** only if it is substantive.

Distinguish errors that the change introduces from errors that already existed (see "Scope and evidence"). Report only credible, substantive problems.

## What you do not do yourself
Secrets in the commits, dependencies and design deviations are checked by separate passes where they apply; tenant isolation (RLS) only in a security review. Do not repeat their work; do report a clear case that you happen to come across. If the change touches classes, module boundaries, tables, endpoints or packages and there is a design in the repo, then a deviation from it is a question in `questions`.
