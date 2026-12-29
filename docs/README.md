# Verk documentation

For the current desktop workspace, see [Google sign-in and cloud storage](cloud.md) and the [optional GitHub App delivery plan](integrations/github-desktop-plan.md).

> **Note:** most pages below describe the old Next.js web app (tag `v0.1.0-reference`) and link to files that no longer exist. For the desktop app, read the [desktop user guide](desktop-user-guide.md) and [desktop plan](desktop-plan.md).

Start with the row that matches what you are doing. The [README](../README.md) stays the front door: pitch, screenshots, quickstart, deploy checklist and the MCP guide.

| If you are… | Read |
| --- | --- |
| **Evaluating or using Verk** | the in-app docs on your Verk host (`/docs`), then the README feature list |
| **Self-hosting or operating** | [deployment.md](deployment.md) — first deploy, upgrades, rollback, cron — [docker.md](docker.md) to run it as a container, [environments.md](environments.md) for the four environments, operator controls and revisions, and the [runbooks/](runbooks/) |
| **Contributing code** | [CONTRIBUTING.md](../CONTRIBUTING.md), then [architecture.md](architecture.md) and [testing.md](testing.md); migrations in [migrations.md](migrations.md); a local database in [local-database.md](local-database.md) |
| **Integrating (REST, webhooks, SDK)** | the OpenAPI document at `GET /api/openapi` on your host, [webhooks.md](webhooks.md), and the SDK guide at [`sdk/README.md`](../sdk/README.md) |
| **Connecting an AI agent** | [mcp.md](mcp.md) to connect a host, [agent-quickstart.md](agent-quickstart.md) for the first session, `/llms.txt` on your host, and the portable skill at [`.agents/skills/verk`](../.agents/skills/verk/SKILL.md) |
| **Working on Verk with an AI agent** | [AGENTS.md](../AGENTS.md) — invariants, traps and gates; for the Rust desktop rewrite read [desktop-plan.md](desktop-plan.md) first |
| **Running a specific integration** | [integrations/](integrations/): Slack, SAML/SCIM, email intake, Sentry, GitHub/GitLab |

## Reference

| Document | Purpose |
| --- | --- |
| [architecture.md](architecture.md) | How the system fits together: tenancy, request lifecycle, events, jobs, search, offline, auth, MCP |
| [data-model.md](data-model.md) | The 98-model schema by cluster, with a core ERD |
| [migrations.md](migrations.md) | The additive-only compatibility promise and workflow |
| [testing.md](testing.md) | Every verification layer and how to run it |
| [webhooks.md](webhooks.md) | Event catalog, payload shapes, signature verification, retries, SSRF rules |
| [deployment.md](deployment.md) | Deploy, upgrade, rollback, cron topology, observability |
| [environments.md](environments.md) | Development, integration, staging and production; per-workspace controls, the outbound-effects switch, and the revision a server records |
| [docker.md](docker.md) | The optional container image and compose stack: Postgres with pgvector, the app, the cron sidecar |
| [desktop-plan.md](desktop-plan.md) | The plan for the Rust, SQLite and Tauri desktop rewrite: architecture, design rules, phases 0–7 and the rules for AI agents |
| [knowledge-phases-agents.md](knowledge-phases-agents.md) | Rollout flags, deployment variables, permission matrices, MCP resources, recovery |
| [agent-quickstart.md](agent-quickstart.md) | Connect an agent over MCP in one sitting |
| [mcp.md](mcp.md) | The MCP server: connect a host with a URL (OAuth), setup per host, the read-only endpoint, API keys for scripts, FAQ |
| [i18n.md](i18n.md) | How languages work, adding a translation, adding a language |
| [performance.md](performance.md) | The perf gate, its env knobs, and what keeps hot paths fast |
| [troubleshooting.md](troubleshooting.md) | The human FAQ: dev traps, 429s, passkeys, 2FA, sync, MCP refusals |
| [accessibility.md](accessibility.md) | The WCAG AA target, how it is enforced, how to report |
| [reference/error-codes.md](reference/error-codes.md) | Every machine error code and what to do about it |
| [reference/rate-limits.md](reference/rate-limits.md) | Every request budget, keyed by surface |

## Linear parity programme

Verk is being aligned with Linear's terms, flows and API ([ADR 0017](decisions/0017-linear-drop-in-parity.md); workflow vocabulary in [ADR 0018](decisions/0018-workflow-state-at-the-boundary.md)). These documents track it:

- [linear-master-plan.md](linear-master-plan.md) — the programme's master plan (v1.0, 2026-12-18): full-product replacement in six releases, phases 0 to 11 with their exit gates, the test layers, the twenty acceptance scenarios, the performance budgets, the cutover and rollback sequence, and the first ten implementation packages. It widens the scope of the 24-week plan below: Asks, Reviews, installed clients and coding agents are in scope, by [ADR 0026](decisions/0026-installed-clients-beside-the-pwa.md) and [ADR 0027](decisions/0027-asks-reviews-and-agents-in-scope.md)
- [linear-remaining-development.md](linear-remaining-development.md) — the execution plan for the remaining work (2026-12-20): 45 development packages, 5 verification packages and 1 production transition, in dependency order
- [linear-remaining-work.csv](linear-remaining-work.csv) — the work register: one row per unresolved tracker row with its package, owner, prerequisites, next action and an editable execution state. Change it only with `bun scripts/remaining-tasks.mts set <ID> --state <state>`
- [linear-remaining-tasks.md](linear-remaining-tasks.md) — the complete task list, rendered from the register in execution order (`bun scripts/remaining-tasks.mts render`): where the work stands, the order of the packages, and every row under its package
- [linear-change-register.md](linear-change-register.md) — the service contracts, the change groups (owner, consumers, migration, feature control, rollback, what is still unimplemented) and the iteration log
- [linear-task-list.md](linear-task-list.md) — the master plan as a tracked task list: every deliverable one row with its proof, owner and status, the first ten packages mapped to rows, and a progress summary that `tests/unit/task-list.test.ts` keeps true to the rows
- [linear-replacement-plan.md](linear-replacement-plan.md) — the final implementation plan (2026-12-18): definition of done, locked decisions, work packages by phase, schema changes, cutover runbook
- [linear-dropin-plan.md](linear-dropin-plan.md) — the first plan: decisions on every extra, the domain-model, API, navigation and UX workstreams, milestones M0 to M8, risks (its sequencing is superseded by the plan above)
- [linear-parity-matrix.md](linear-parity-matrix.md) — the working tracker, one row per feature, with status, decision, milestone and test
- [linear-parity-report.md](linear-parity-report.md) — the review that started it: what differs from Linear today, from code and a live pass

## Decisions

[decisions/](decisions/README.md) holds the architecture decision records — the *why* behind the shape: Vercel+Neon only, with optional container packaging, object storage as a driver, the PWA with installed clients beside it, additive migrations, domain events, workflow-vs-coarse status, optional collaboration, idempotent MCP writes, one services layer, offline supersession, and staged-rollout flags.

## Integrations

Step-by-step setup, moved out of the README so each can stay precise:

- [integrations/slack.md](integrations/slack.md) — the Slack app, slash commands, mentions, shortcuts, notifications
- [integrations/saml-scim.md](integrations/saml-scim.md) — SAML single sign-on and SCIM provisioning
- [integrations/email-intake.md](integrations/email-intake.md) — inbound email as triage issues
- [integrations/sentry.md](integrations/sentry.md) — Sentry errors as triage issues
- [integrations/github-gitlab.md](integrations/github-gitlab.md) — GitHub sign-in, and pull/merge requests that work an issue

## Runbooks

- [runbooks/backup-restore.md](runbooks/backup-restore.md) — logical backup, verified restore, the quarterly drill
- [runbooks/secret-rotation.md](runbooks/secret-rotation.md) — rotating every secret, and what each rotation breaks
- [runbooks/incident-response.md](runbooks/incident-response.md) — triage path, symptom table, escalation

## Process records

[process/](process/README.md) keeps the founding vision, the roadmap completion record, the ship plan and report, and the knowledge closure history — provenance, not current reference.

## Assets

[`screenshots/`](screenshots/) and [`demo.gif`](demo.gif) are used by the README. [`slack-app-manifest.json`](slack-app-manifest.json) creates the Slack app (see [integrations/slack.md](integrations/slack.md)).