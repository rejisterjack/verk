# Changelog

All notable changes to Verk are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project aims
to follow [Semantic Versioning](https://semver.org/). Until the first tagged
release, versions are anchored to `package.json`.

## [Unreleased]

### Security

- **The Content-Security-Policy uses a per-request nonce** (`proxy.ts`,
  `lib/security-headers.mjs`): scripts are allowed only through the nonce and
  `'strict-dynamic'`, so `'unsafe-inline'` is gone from `script-src`. The policy
  also gains the `frame-src` it was missing for the knowledge embeds (YouTube,
  Vimeo, Loom, Figma), `worker-src 'self'` for the service worker, and
  `object-src 'none'`.
- Registration no longer reveals whether an email is registered: the form shows
  the same message either way, and where mail is configured the owner of an
  existing address gets a short notice instead of a stray confirmation link.

### Added

- **The agent surface is a contract** (ADR 0013): every MCP tool now declares an
  `outputSchema` (`lib/mcp/output-schemas.ts`), results are always objects (a bare
  list comes as `{ items }`), and `tests/unit/mcp-quality-gate.test.ts` fails when a
  tool lacks a title, annotations or a schema.
- **Errors say what to do next**: a tool failure may carry `hint` and
  `suggestedTool` beside `code`, `message` and `retryable`.
- **`fields` on `list_issues` and `get_issue`** returns only the named top-level
  fields; `request_context` adds a `resource_link` to its immutable pack.
- **`/.well-known/mcp/server-card.json`**: connection facts, toolset sizes and one
  line per tool, readable without a credential; linked from `llms.txt` and
  `/.well-known/verk-agent.json`.
- **Argument completion** (`completion/complete`, in both protocol eras): the
  `standup_report`, `break_down_issue` and `sprint_status` prompts complete project,
  issue and cycle ids, and the `verk://issue/{issueId}` and
  `verk://knowledge/{pageId}` resource templates complete issue and page ids. Every
  value comes through the caller's own access, so a guest or a restricted page is never
  offered.
- ADR 0012 (the two protocol eras, which the code already cited) and ADR 0013.
- **Optional container stack** (ADR 0014): `docker/Dockerfile` builds two
  images from CI's commands — the Next.js standalone server (enabled by
  `VERK_OUTPUT=standalone`; no package manager, CLI or source) and a tools
   image for migrations, storage initialization, the doctor and the collaboration server.
   `compose.yaml` adds Postgres with pgvector, RustFS object storage, a one-shot
   `init` that migrates and creates the bucket without seeding, and a cron sidecar.
   Stock Compose is for local use; the Vercel + Neon deploy is unchanged
  ([docs/docker.md](docs/docker.md)).
- **S3-compatible object storage** (ADR 0015): attachments, document images
  and large exports go through `lib/object-storage`, to Vercel Blob as before
  or to any S3-compatible store (`S3_ENDPOINT`, `S3_ACCESS_KEY_ID`,
  `S3_SECRET_ACCESS_KEY` — RustFS in the container stack). Files there are
  private: streamed after authorization instead of linked as public URLs. The
  client is AWS Signature V4 with no SDK. `@hocuspocus/server` and `tsx` moved
  to `dependencies`, where the tools image runs them in production.

### Changed

- **Any TCP Postgres selects the `pg` adapter**, not only `localhost`:
  `lib/prisma-adapter.ts` keeps the Neon driver for `neon.tech` hosts and gives
  every other host to `pg`. That is what lets the container stack reach its
  database, and it also makes a VM or a managed Postgres work.
- `tools/list` is about 26,000 characters larger because every tool now declares
  its output; `?tools=core` and `?tools=readonly` stay available for small budgets.
- **Staged surfaces are on by default** (ADR 0011): `VERK_KNOWLEDGE_WORKSPACE`,
  `VERK_PHASES`, `VERK_AGENT_CONTEXT` and `VERK_PUBLIC_SHARING` are now kill
  switches (`=0`), and switching one off hides the surface whole — its pages,
  REST routes, MCP tools and GraphQL fields.
- **Background jobs drain after writes, not only daily**: after a request that
  may have queued work, the proxy runs the queue for a few seconds. The daily
  cron stays as the backstop.
- The repository pins LF line endings (`.gitattributes`), so a Windows checkout
  no longer produces a hundred thousand prettier warnings, and `turbopack.root`
  is pinned so a stray lock file above the repository is ignored.

### Fixed

- **The collaboration server starts again.** `scripts/collaboration-server.mts`
  called `Server.configure`, which the installed `@hocuspocus/server` (3.1.0)
  does not have; it now constructs `Server` directly, and the token check is
  unchanged. Found while packaging the container image.
- **Search no longer goes blind on a partly built index.** Word search trusted the
  index as soon as a team had a single row in it, so a freshly seeded install — or
  any team whose first edited issue got indexed — missed everything not yet indexed
  (`launch`, `deploy` and `vercel` returned nothing on the demo data). The index is
  trusted only when it covers every live issue; until then search answers from the live
  tables and queues the rebuild. The seed now builds the index, and the daily sweep
  heals teams that have fallen behind, not only empty ones.
- **Keyboard board moves reach the next column.** `M`, arrows, Enter was documented but
  never worked across columns: dnd-kit's stock getter nudged the card a few pixels
  inside its own column, and its "pointer" for a keyboard drag landed at the top of the
  viewport, where the board's off-board guard cancelled the drop. Left and right now
  mean the adjacent column at the same height, up and down the row above or below, and
  the card's middle decides what it is over. The screen-reader instructions match these
  keys instead of the stock "press the space bar".
- **A fast `G then <key>` chord is no longer dropped.** The keyboard shell read its
  armed state from React state, so a second key that arrived before the re-render was
  ignored.
- **The issue list's keyboard cursor follows its issue through a refresh.** Focus was
  tracked by row position and every edit or live update reset it, so after a keyboard
  status change the next `X`/`S` silently hit whichever row had moved into that
  position, and a selection made with `X` or shift-click was wiped by a live update
  landing mid-task. Focus is now tracked by issue id and a refresh keeps the selected
  rows that are still on screen.
- `/t/{team}` now lands on the team's issue list instead of a 404, and the Agent brief
  heading shows the target's own title (`Issue #12: Fix login`) instead of its id.
- The Group and Sort selects on the issue list size to their content instead of
  clipping their value on a phone, and the landing page has no contrast failures
  (Lighthouse accessibility 100 on the issues list and the landing page).
- **Issue keys no longer show a double dash for teams whose slug starts with a short
  word** (`QA--1` became `QAT-1`): the key prefix is derived once (`teamKeyPrefix` in
  `lib/utils.ts`, skipping separators) and used everywhere a key is shown or matched —
  lists, search, export, favorites, the palette, Slack, and the GitHub/GitLab mention parser.
- **A fresh deploy without a mail provider no longer locks new accounts out.**
  Registration used to queue a 24-hour email confirmation even when nothing
  could send it, and sign-in was held while that confirmation was pending. Now
  an address is confirmed outright where no provider is configured, and where
  one is, the sign-in form offers _Resend confirmation email_ (the previous
  resend action required a session and was unreachable).
- Documentation: the CI description, the MCP request budgets and the MCP tool
  counts now match the code across the README, the in-app docs page and the
  portable agent skill.
- **The interface at its documented scale**: text came in 18 pixel sizes, about
  90 of them under the 11px floor (9px on the board, 7px chart labels) with
  half-pixel steps in between. Lists, cards and charts now use the scale the
  design system documents, so they read without zooming.
- **Tinted labels meet AA contrast**: status chips, count badges and alert
  banners placed a raw hue on its own tint (3.7–4.4:1). The theme now derives a
  soft pair per semantic colour — the label pulled a quarter toward ink — at
  5.4:1 or better in both themes and for every accent. Faint secondary text
  (muted ink at 35–80%) and 55%-opacity chart labels are at full strength too.
- **Truncated text can be read**: clipped titles in lists, cards and calendars
  carry the full value as a native title.
- Plain buttons that showed the arrow cursor ("+ Add issue", Archive, Delete)
  get the pointer from a base rule, and the issue header's favorite control now
  matches the 32px buttons beside it.

### Added

- `tests/unit/design-scale.test.ts` enforces the measurable design rules where
  they are written: type sizes come from the scale, secondary ink keeps its
  strength, tinted badges use the soft pair, SVG chart labels stay on the
  scale, and the soft token pair exists for both themes.
- `scripts/ui-audit.js`: a read-only page measurement for Chrome DevTools
  (overflow, control sizes, names, type scale, contrast, truncation, heading
  order, focus rings) that backs the per-page UI review.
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
- `tests/unit/email-verification.test.ts` pins the no-provider registration path,
  `tests/unit/staged-surfaces.test.ts` pins what a switched-off surface hides,
  `tests/unit/security-headers.test.ts` now pins the nonce policy, and
  `tests/unit/migrations.test.ts` refuses shared timestamps for new migrations.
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