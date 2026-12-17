# Changelog

All notable changes to Verk are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project aims
to follow [Semantic Versioning](https://semver.org/). Until the first tagged
release, versions are anchored to `package.json`.

## [Unreleased]

### Changed

- **Linear drop-in parity, first slice** ([ADR 0017](docs/decisions/0017-linear-drop-in-parity.md),
  tracker in `docs/linear-parity-matrix.md`):
  - The team key is a stored, editable field (`Team.key`, unique per workspace, set under
    team settings as "Identifier"). The old key is kept as a `TeamKeyAlias`, so `ACM-1`
    keeps resolving in search, GitHub/GitLab/Slack mentions after a rename to `ENG-1`.
  - **Breaking default:** `VERK_PHASES` and `VERK_KNOWLEDGE_WORKSPACE` are now opt-in
    (`"1"`); they were on unless `"0"`. The other staged surfaces are unchanged.
  - The issue page no longer shows Kind, Visibility, Extra readers or Agent brief. The
    stored values and the MCP tools stay.
  - UI copy says "Canceled"; command-palette items use sentence case.
  - REST accepts Linear's vocabulary and adds its shapes to issue reads
    ([ADR 0018](docs/decisions/0018-workflow-state-at-the-boundary.md)): priority as `0` to
    `4` or a label, estimate as a number, status as `Canceled` or `In Progress`; reads add
    `priorityValue`, `priorityLabel`, `estimateValue` and `stateType`. Stored values and the
    `{status, order}` reorder payload are unchanged.
  - Linear-shaped links now work: `/{workspace}/issue/ENG-123[/slug]` and
    `/{workspace}/team/ENG[/board|backlog|triage|cycles|projects|…]` redirect to the matching
    `/t/{team}/…` page, with a current or an old team key. Calendar, Intake and "Install Verk"
    are gone from the sidebar (their pages still answer).
  - More Linear-shaped links: `/{workspace}/inbox`, `/{workspace}/my-issues[/tab]`,
    `/{workspace}/project/{name-slug-id}[/tab]` and `/{workspace}/cycle/{name-slug-id}` redirect
    to the canonical pages (inbox and my issues open your first team in the workspace).
  - The issue list's two Group/Sort selects are replaced by one "Display" popover, the same
    button and panel style as the board's. The `listGroup` and `listSort` URL parameters are
    unchanged.
  - GraphQL `Issue` and the MCP `get_issue` / `list_issues` tools return `priorityValue`,
    `priorityLabel`, `estimateValue` and `stateType` too, next to the stored fields.
  - GraphQL `createIssue` / `updateIssue` accept `priorityValue` (0 to 4) and `estimateValue`
    next to the stored-name `priority`.
  - The MCP issue tools take `priority` as a stored name or Linear's 0 to 4, and `estimate` as a
    stored name or a number (0 clears it); `bulk_update_issues` can now set an estimate too.
  - GraphQL `Issue` has an `identifier` (`ENG-123`), and `issue(id: "ENG-123")` finds an issue by
    a current or old key of the endpoint's team; another team's key finds nothing.
  - A webhook can now send Linear's envelope (`{ action, type, data, url, createdAt,
    organizationId, webhookTimestamp, webhookId }`): pick "Linear-compatible" when adding it, or
    send `format: "linear"` to the REST API. The default stays Verk's `{ event, payload,
    teamId }`, and an event Linear has no equivalent for is sent in the Verk body. A
    Linear-compatible hook also gets `Linear-Delivery`, `Linear-Event` and `Linear-Signature`
    (bare hex HMAC-SHA256 of the raw body) next to the `X-Verk-*` headers, and an
    `issue.updated` carries `updatedFrom` (the previous values of the fields it changed). Migration
    `20261217220000_webhook_format` adds `Webhook.format` with that default.
  - **Linear import fixes:** the CSV importer now reads the file as real CSV, so a description
    with line breaks, commas or quotes no longer splits into broken rows (it used to read line by
    line). It also maps ID, Estimate, Due Date, Parent issue and Cycle: parents are linked after
    every row exists, an estimate off the team's scale or an unknown cycle is reported and left
    empty, and `Duplicate` / `In Review` states map sensibly. The API importer builds the same
    columns and goes through the same parser.
  - The issue list has All issues / Active / Backlog tabs (`?tab=active|backlog`), combined with
    the other filters. Active is To do plus In progress.
  - New teams get a sixth default state, **Duplicate** (a `canceled`-type state), and marking an
    issue as a duplicate moves it there.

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
