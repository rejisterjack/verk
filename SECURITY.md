# Security policy

## Supported versions

Verk is a self-hosted application; security fixes ship on the `main` branch and the next deployment picks them up. Only the latest `main` receives fixes — there are no maintenance branches for older versions.

## Reporting a vulnerability

Report security issues **privately** through [GitHub Security Advisories](https://github.com/rejisterjack/verk/security/advisories/new) ("Report a vulnerability"). Please do not open a public issue for a security problem.

- Acknowledgement: within 72 hours.
- Triage and severity assessment: within 7 days.
- Fix or mitigation: target 30 days for high-severity issues; coordinated disclosure on request.

Include the affected route or component, the deployment mode (self-hosted Vercel+Neon or the public demo), and a reproduction or proof of concept. An `x-request-id` from a response header is always useful.

## In scope

- Authentication and sessions: password, GitHub/Google/OIDC OAuth, SAML, passkeys, TOTP two-factor, recovery codes, invite and verification tokens.
- Authorization: team roles, workspace membership, guest project scoping, service-account scopes, API-key role ceilings.
- Multi-tenancy: any path where one team's or workspace's data can reach another.
- Integrations: webhook signature verification, the outbound-SSRF guard, the integration credential vault, SCIM, Slack, GitHub/GitLab/Sentry, inbound email.
- The MCP server: tool authorization, idempotency, request budgets, tool-output injection hardening.
- Data exposure: secrets in logs or API responses, account export/erasure, share-link passcodes.

## Out of scope

- The public demo host (verk.rejisterjack.com): it runs fake data with `DEMO_MODE=true` and resets daily. Do not test against it and do not put real data there.
- Vulnerabilities in a self-hosted deployment caused by its own configuration: a weak `AUTH_SECRET`, a permissive `AUTH_ALLOWED_GITHUB`, disabled rate limits, an exposed `DIRECT_URL`.
- Issues that require physical access to an unlocked, signed-in session.
- Unsupported forks.

## Hardening notes for operators

- Generate `AUTH_SECRET` with `openssl rand -base64 32` and rotate it if it ever leaks; rotation invalidates sessions.
- Leave `WEBHOOK_ALLOW_PRIVATE` unset outside local development.
- Keep `DEMO_MODE` off on private hosts; it locks destructive actions for the shared playground, not for you.
- After an upgrade, check `GET /api/health` and `/t/{team}/settings/system`.
