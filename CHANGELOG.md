# Changelog

All notable changes to Verk are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project aims
to follow [Semantic Versioning](https://semver.org/). Until the first tagged
release, versions are anchored to `package.json`.

## [Unreleased]

### Fixed

- Documentation: the CI description, the MCP request budgets and the MCP tool
  counts now match the code across the README, the in-app docs page and the
  portable agent skill.

### Added

- `SECURITY.md` with a private reporting policy (GitHub Security Advisories).
- This changelog.

## [0.1.0] — 2026-12

First public release surface, code-complete against the twelve-month roadmap
(see `docs/process/roadmap-completion.md`; release verification is tracked
separately in `docs/process/ship-plan.md`).

### Added

- Issues with workflow statuses, priorities, estimates, labels, cycles,
  projects, milestones, sub-issues, relations, duplicates, reactions,
  attachments, drafts, archive and bulk actions.
- Board (drag and drop) and keyboard-driven list views, ⌘K command menu,
  advanced filter builder, saved views, favorites, inbox, triage, calendar,
  timeline, roadmap, releases, dashboards, insights, customers and demand.
- Teams with OWNER/ADMIN/MEMBER roles and project-scoped guests; workspaces
  with invites, portfolio rollups, service accounts and approval policies.
- Documents with revisions, three-way merge, reviews and share links; the
  knowledge workspace with spaces, grants, phases and agent context packs.
- Offline-first PWA: IndexedDB cache, outbox, revision-based conflict
  handling, and queued comments, labels, reactions, relations and saves.
- MCP server (73 tools, resources, `?tools=` toolsets, idempotent writes,
  runs with undo), GraphQL, REST with a public OpenAPI document, OAuth apps
  with PKCE, SCIM, SAML, passkeys, TOTP two-factor, Slack, GitHub and GitLab
  webhooks, Sentry and inbound-email intake, Linear and CSV import.
- Domain events with isolated handlers, durable background jobs, automations,
  webhook delivery with retries, audit log, diagnostics, structured JSON
  logs, additive migrations and logical backup/restore tooling.
