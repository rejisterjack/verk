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

- **Images in pages**: paste or drop an image and it uploads as a page asset and
  renders inline, written as `![alt](…/assets/{id}/content)` in the canonical
  Markdown — the long-standing "images degrade to alt text" gap is closed, and the
  round-trip suite now pins images and embeds.
- **Embeds**: paste a YouTube, Vimeo, Loom or Figma link to embed it
  (`![embed](…)` in Markdown; watch URLs normalized to privacy-friendly embeds).
- **Word import and export**: `.docx` → Markdown on import (headings, emphasis,
  lists and task boxes, quotes, code, tables, links) and Markdown → `.docx` on
  export, with no new dependency.
- **PDF export**: a print view with a table of contents and print typography.
- **Preview you can trust**: the editor's Preview and the print view render through
  the same pipeline as the editor itself, so GFM tables and task lists appear as
  tables and checkboxes instead of raw Markdown (and embeds size to 16:9).
- **Workspace page templates**: save a page as a template, start new pages and
  subpages from it (`PageTemplate` model, additive migration
  `20261216000000_page_templates`, REST under `/api/workspaces/{id}/page-templates`).
- **The knowledge editor in four languages**: tabs, toolbar, slash menu, status
  messages, prompts and the page sidebar now follow the reader's language
  (English, German, French, Spanish).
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
