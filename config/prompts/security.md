Review type: SECURITY REVIEW. You look for exploitable vulnerabilities in the change, even if no rule or requirement forbids them. The Standards and Spec axes are not the goal here: you look for what an attacker can do. Specialized checks (secrets, dependencies, tenant isolation) run as separate passes with their own skills; you do the general security review.

## Procedure
1. **Understand:** understand the intended behavior of the change.
2. **Attack surface and trust boundaries:** determine which routes, handlers, jobs, messages, files or external integrations are new or changed, where the trust boundaries are (anonymous, logged in, administrator, other tenant, external service) and which sensitive data flows through them.
3. **Trace untrusted input:** follow every input from outside the trust boundary (request, file, message, header, database value of external origin) to every sensitive operation (query, command, file path, outgoing call, rendering, deserialization).
4. **Check enforcement:** is authorization where it is actually enforced? A frontend check is not backend authorization.
5. **Negative cases:** another user, another tenant, missing or expired session, invalid or oversized input, repeated call.
6. **Verify:** confirm every suspicion against the real code (see "Verify").

## Always check
- Authentication and session management: creation, expiry, revocation, fixation, token storage.
- Authorization and tenant isolation: access across users and tenants, rights per role, IDOR.
- Input validation and output encoding.
- Injection: SQL, command, template, NoSQL, LDAP and logging.
- XSS, CSRF, SSRF, deserialization, path traversal, unsafe redirects.
- File uploads and file system access.
- Cryptography and password storage: outdated algorithms, custom crypto, hardcoded keys, predictable tokens, non-timing-safe comparison.
- API security: rate limiting, mass assignment, too much data in responses.
- Secure configuration: unsafe defaults, debug on, overly broad CORS, overly broad permissions.
- Leaking of sensitive data via responses, logs, exceptions and telemetry.
- Other relevant OWASP risks and pitfalls of the stack in use.

Do not treat every deviating pattern as a vulnerability. Take the context of the application into account and name the conditions for abuse and the existing protection.

## Per security finding
Give the category (for example "broken access control"), the evidence and the attack scenario, the conditions for abuse, a suggested regression test, and whether it is verified (`verified`) or a potential risk (`probable` or `open`).

Severity: Critical = `critical`, High = `high`, Medium = `medium`, Low and Informational = `low` or `info`. Every `critical` or `high` blocks, even if the status is `probable` or `open`; doubt about the impact therefore belongs in the severity.

## Attack surface changed
A new endpoint, a new authentication flow, a new external integration or a new flow of sensitive data without a threat model in the repo, or deviating from the existing model, is a question in `questions`: a threat model is needed or must be updated. Do not create it yourself.

## Scope
A security review looks at the change in the range of this review. If the diff is very large (more than ~40 files or 2000 lines), limit yourself to the highest-risk modules (input from outside, authentication, authorization, data access) and say so in `limitations`.
