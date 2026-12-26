# Security policy

## Supported versions

Verk is a local-first desktop application; security fixes ship on the `main` branch and in the next release. Only the latest `main` receives fixes — there are no maintenance branches for older versions.

## Reporting a vulnerability

Report security issues **privately** through [GitHub Security Advisories](https://github.com/rejisterjack/verk/security/advisories/new) ("Report a vulnerability"). Please do not open a public issue for a security problem.

- Acknowledgement: within 72 hours.
- Triage and severity assessment: within 7 days.
- Fix or mitigation: target 30 days for high-severity issues; coordinated disclosure on request.

Include the affected route or component, your operating system and Verk version, and a reproduction or proof of concept. An `x-request-id` from a response header is always useful.

## In scope

- Authentication and sessions: password, OAuth PKCE, TOTP two-factor, recovery codes, invite and verification tokens.
- Authorization: team roles, workspace membership, guest project scoping, service-account scopes, API-key role ceilings.
- Multi-tenancy: any path where one team's or workspace's data can reach another.
- Integrations: webhook signature verification, the outbound-SSRF guard, the integration credential vault, SCIM, Slack, GitHub/GitLab/Sentry, inbound email.
- The MCP server: tool authorization, idempotency, request budgets, tool-output injection hardening.
- Data exposure: secrets in logs or API responses, account export/erasure, share-link passcodes.

## Out of scope


- Vulnerabilities caused by explicitly unsafe local configuration such as `WEBHOOK_ALLOW_PRIVATE`. The server host is not configurable and remains bound to `127.0.0.1`.
- Issues that require physical access to an unlocked, signed-in session.
- Unsupported forks.

## Hardening notes for operators

- Leave `WEBHOOK_ALLOW_PRIVATE` unset outside local development.

- After an upgrade, run `verk doctor`.
