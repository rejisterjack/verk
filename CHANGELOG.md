# Changelog

All notable changes to Verk are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project aims
to follow [Semantic Versioning](https://semver.org/). Until the first tagged
release, versions are anchored to `package.json`.

## [0.3.0-beta.11] — Workspace migration and recovery

- Switch between saved workspaces or start fresh. Reset and deletion require a fresh owner check and an exact confirmation. Interrupted cleanup now explains how to reconnect.
- Keep drafts open while a workspace reconnects after sleep. Quick Capture keeps the selected team and asks before moving a draft.
- Keep keyboard focus inside the task plan after approval. Update checks now explain unavailable feeds, connectivity problems and verification failures.
- Install this public beta manually. macOS and Windows may warn or block installation because it lacks Developer ID signing, Apple notarization and Windows Authenticode signing. Stable automatic updates remain unchanged.

- Move PostgreSQL, private S3 storage, or both from **Account → Infrastructure**. Verk creates an encrypted backup, checks the destination and shows a review before you switch.
- Restore a native backup into fresh PostgreSQL and S3 storage. The picker lists new backups first, refreshes after creation and clears the selection if a backup disappears.
- Recover a missing Google Drive workspace key with explicit owner confirmation. After fully quitting Verk, sign back in with the same Google account.
- Find issues by key, preview private attachments and keep review drafts when switching tasks in the sample workspace.

Before moving providers, save edits and pause active agents. After switching, reopen Verk on every device and verify your projects and attachments before retiring the original resources. See the [migration and recovery guide](docs/cloud.md#move-a-workspace-between-providers).

## [0.3.0-beta.5] — Google sessions and Codex connectivity

- Sign in with Google after each full quit. Verk keeps the active workspace credentials in memory and no longer opens the operating system's credential store. Closing the window to the tray keeps the session active.
- Choose **Remember my workspace across devices** to save an encrypted connection in Google Drive's hidden app data. The same Google account and app can reopen it on another trusted computer.
- Codex can now discover Verk tools after OAuth. Creating a team refreshes membership immediately. The sidebar has clearer controls and macOS uses a monochrome menu bar icon.
- **Before upgrading**, finish active runs, verify your backup, and keep your connection details and offline recovery key. A login stored only in the old OS vault cannot be restored automatically. Follow the [upgrade guide](docs/cloud.md#upgrading-from-a-saved-device-login) to preserve local tasks and run history.
- This manual beta has no Windows Authenticode signature, Apple Developer ID signature or Apple notarization. Stable automatic updates remain unchanged.

## [0.3.0-beta.3] — Resumable agent work and verified reviews

- Start from a Git checkout on this device, choose a Codex model and resume an interrupted run in its retained worktree after approval. Provider usage can incur charges.
- Inspect file patches, save local line notes, open a worktree in your editor or request a separate read-only review.
- Choose the brief budget, see missing sources and mark critical decisions. Ordinary discussion no longer interrupts work.
- Review release blockers and agent usage in Today. The Professional policy now checks the branch and commit against a linked provider record.
- **Before upgrading**, finish active runs, verify a backup and update agent clients. Migration 0009 adds recovery history and dashboard indexes. Claims now require both the preview revision and context hash.
- This opt-in beta has no Windows Authenticode signature, Apple Developer ID signature or Apple notarization. Stable automatic updates remain unchanged.

## [0.3.0-beta.2] — Agent workflows and product memory

- Start on this device to keep encrypted tasks locally without a cloud account. Copy selected tasks into a connected team from MCP Hub.
- Run Codex CLI in a dedicated Git worktree and inspect changes before sending the report for review. The local provider may bill for usage.
- Review proposed decisions and task plans, track changing requirements and blockers, and configure evidence requirements per team.
- See release readiness, usage and recent changes across products in Today.
- **Before upgrading**, finish any active claims and verify a backup. Migrations 0007 and 0008 add review policies, sessions, product decisions and task plans. Older results without a verified context may need a fresh submission.
- Windows and macOS platform signing and Apple notarization remain unavailable. This opt-in beta leaves the stable updater unchanged.

- Open Today to review submissions, see active work and blockers, and pick the next task across teams.
- Pin decisions, save product memory and prepare a handoff or review prompt from the issue drawer.
- Keep evidence and feedback across agent sessions. Accept a current submission or return it with requested changes.
- Try a disposable sample workspace before connecting infrastructure.
- Bind a repository to a team with `verk setup-mcp --team TEAM_ID --repo . --client codex --write`. Cursor, Claude Code and VS Code also support repository setup.
- **Client upgrade required.** Each run must retain its private `claimToken` for heartbeats, release and submission. Update installed Verk skills. Unscoped MCP sessions must explicitly select a team when more than one is available.
- **Database upgrade.** Migration 0006 preserves the last stored result of each earlier claim. Check the [upgrade guide](docs/agent-quickstart.md#upgrade-from-older-clients) before migrating.

## [0.3.0-beta.1] — Public desktop beta

- Opt in to save an encrypted connection in Google Drive and restore it on another computer with the same Google account.
- This preview requires a dedicated PostgreSQL database and private S3-compatible bucket. Keep separate backups and use a test workspace.
- Windows and macOS builds lack platform signing and notarization. The stable automatic update channel remains on the previous release.

- Personal workspaces now use Google sign-in, direct PostgreSQL and private S3 storage across trusted computers.
- Added key recovery, encrypted portable backups, backups before schema upgrades and restore into fresh targets. See [the setup guide](docs/cloud.md).
- Existing SQLite files are left in place. This release starts with a new PostgreSQL installation.

## [0.2.0] — Local-First Rust + SQLite + Tauri 2 Desktop Rewrite

### Added
- **Rust Workspace (`crates/{domain,db,services,server,cli,desktop}`)**: Rewrote the entire backend in Rust (2024 edition) with strict one-way crate layering (`desktop/cli -> server -> services -> db -> domain`).
- **Embedded SQLite Engine (`crates/db`)**: 139-table, 315-index SQLite schema with FTS5 full-text search (`SearchDocumentFts`), table-level `CHECK` constraints, `foreign_keys = ON`, WAL mode, serialized `BEGIN IMMEDIATE` write transactions, all 6 PostgreSQL trigger groups ported to tested Rust functions, hot `VACUUM INTO` backup/restore, and WAL crash-recovery verification.
- **Features across 12 areas (`crates/services`, `crates/server`)**: Auth/sessions/API keys/OAuth PKCE/TOTP 2FA/SCIM 2.0/SAML metadata, Teams & invites, Issues (CRUD, `{status, order}` reorder, optimistic `If-Match` concurrency, sub-issues, drafts/publish, attachments, relations, comments, reactions, reminders), Workflow/Triage/Automations, Views/Favorites/FTS5 Search, Cycles/Projects/Phases/Gates/Initiatives/Roadmap/Releases, Knowledge spaces & Yjs (`yrs`) collaborative WebSocket docs, Customers & Inbox, Dashboards/Analytics/Audit CSV, Streamable HTTP MCP (`?tools=core|linear|readonly`, `idempotencyKey`, agent claims), Team & Linear GraphQL, CSV/Linear Import & Export, Outbound & Inbound webhooks + delivery logs, Workspace controls, and OpenAPI 3.1.0.
- **Vite + React 19 Desktop SPA (`ui/`)**: Standalone client app following the Verk Design System (`styles/globals.css`), with Command Palette (`Cmd/Ctrl+K`), Quick Capture, and dedicated views across all 12 areas.
- **Tauri 2 Native Desktop Host (`crates/desktop`) & Release Automation (`.github/workflows/release-desktop.yml`)**: Embedded `127.0.0.1:23817` server, system tray & background mode, single-instance lock, window-state persistence, autostart, native notifications, `verk://` deep links, `CmdOrCtrl+Shift+V` global quick-capture shortcut, multi-window support, one-click MCP setup, pre-upgrade backup & rollback, and a cross-platform release workflow (Windows NSIS/MSI, macOS Universal DMG, Linux AppImage/DEB).
- **Security & Diagnostics Hardening**: Enforced `Host`/`Origin` loopback guards, authentication before JSON body parsing on MCP routes, AES-256-GCM secret vault, and audited zero-secret diagnostics JSON and ZIP bundles.

### Not yet ported
- Passkeys, SAML, GitHub, Google and OIDC sign-in, auto-update, installer code signing, and part of the MCP tool set. Parity with 0.1.0 is unverified.

### Removed
- Retired the legacy Next.js, Prisma, PostgreSQL, Docker Compose, Serwist offline service worker, and Vercel deployment files (preserved in git tag `v0.1.0-reference`).

## [0.1.0-reference]

### Fixed

- **The Linear API import asks Linear only for fields that exist.** Four of its seven GraphQL
  documents were refused by Linear's published schema (`Issue.milestone`, `IssueLabel.group`,
  `Cycle.isCurrent` and `isCompleted`, and in the project query the `teams` filter, `initiative`
  and `milestones`), so a real run stopped at the labels stage while the dry run and every
  mocked test passed. The importer now reads `projectMilestone`, `isGroup` and `parent`,
  `isActive`, and a team's projects through `teams(filter: …).projects` with `initiatives` and
  `projectMilestones`. A label group is a group, not a label an issue can carry. Attachments
  are read from `source` and `metadata` as the JSON objects Linear's schema returns.
- **The Linear-shaped ZIP export builds.** The response takes the archive's bytes as they
  are, a project document without a project is still exported rather than dropped, and
  `GET /api/teams/{teamId}/export/linear` is in the OpenAPI document.
- **The Linear import keeps an issue's real state and its real number.** A state is matched by
  Linear's own id before its name; an existing state of the same name takes Linear's colour
  and place; Linear's `Duplicate` state is imported as a canceled column, so a duplicate no
  longer lands in Backlog or Triage. An issue whose number is already used in the team is left
  out and reported, instead of being imported under a new number.
- **The Linear import reads a whole issue.** An issue's comments, attachments and relations
  are paged in full instead of stopping at 50, 25 and 25; comments keep their threads; and
  whoever followed an issue in Linear follows it here when they are a member. The creator the
  source names is kept on the issue (`externalCreator`) when they are not a user here, instead
  of the importing account reading as the author. A run whose report left anything out ends as
  `partial`, never as a clean import.
- **The Linear import brings archived issues, and waits when Linear asks it to.** Archived
  issues arrive archived instead of being left at the source. A 429 is answered by waiting as
  long as Linear's `Retry-After` asks (by a backoff when it says nothing); the wait is not
  counted as a failure and is not written into the report as something left out.
- **What an import made is remembered across runs.** A `SourceMapping` crosswalk, keyed by the
  source system, the workspace, the kind of record and its id there, holds what each Linear
  issue, project and cycle became. It is asked before the per-run mapping, drops an entry whose
  target was deleted, and does not depend on the run that made the record still being kept.
- **An import can be paused and resumed, and resumes without losing anything.** Pausing keeps
  the stage, the cursor and the key. A run that stopped between an issue and its comments,
  files or links finishes them when it resumes: each comment and link is now recognised by
  its Linear id, so a redone page adds nothing twice, and an issue is never skipped with its
  children half done. Resuming refuses up front, with a clear message, when the import's key
  was removed while it was paused.
- **The people an import names are recorded, never invented.** Someone who created issues in
  Linear and has no account here gets one `ExternalIdentity` row per workspace, linked from
  the issues they created; no account, invite or grant is made for them. The plan lists who
  they are, and the import panel no longer says their issues are the importer's.
- **A relation between two teams survives the import.** When another run has imported the
  other team into the same workspace, a relation that crossed teams in Linear is linked to
  the issue it became here. The link is opt-in by workspace, so the API still keeps relations
  inside a team; a parent, a sub-issue or a duplicate across teams is reported, not forced,
  and the blocks loop check reads both teams' edges.
- **A picture pasted into a description, a comment or a project document comes with it.**
  Images Linear stores inside text are brought into object storage, apart from attachment
  files, and the text is pointed at the stored copy, so it keeps reading after the move. A
  picture hosted somewhere else is left where it is; without object storage the addresses
  stay on Linear and the report says so once.
- **An import checks itself before it says it is done.** The last stage of every run reads
  the team's issues in Linear again and compares them with what the workspace imported:
  which were never imported, which changed in Linear after they were read, and which are no
  longer among the team's issues there. Each is written into the report with its identifiers
  and into the errors, so a run with discrepancies ends `partial`, never `completed`.
  Nothing is corrected by it: the check says what is true, and a person decides.
- **Running an import again brings what changed in Linear.** An imported issue that changed
  there is refreshed from Linear, keeping its number and who made it, for as long as nobody
  here has edited it. An issue changed in both places is reported and left alone: a person
  decides. A run whose final check is clean records a checkpoint, the point a cutover can be
  judged against.
- **Reactions come with their comments.** A reaction on an imported comment is brought for
  the person who made it, when they have an account here and the emoji is one the picker
  offers. A reaction by somebody without an account, or of a custom emoji of the old
  workspace, stays in Linear and the report says so once: nobody is invented to hold it.
- **A plan is no longer reported as an import.** A dry run ends as `planned`, not
  `completed`, so the panel says "Planned" rather than "Imported"; and because it changed
  nothing here, it no longer asks for the team's search index to be rebuilt.
- **A checked import says so.** A run whose final check found nothing missing, out of date or
  gone is marked "checked against Linear" in the panel, apart from one that was never checked.

### Added

- **The importer's GraphQL documents are a tested contract.** Linear's published schema is
  pinned under `tests/fixtures/linear/` (MIT; the revision and SHA-256 are in its README),
  every document lives in `lib/import/linear-documents.ts`, and
  `tests/unit/linear-contract.test.ts` validates each one against that schema on every run.
  A field Linear renames now fails CI instead of a migration.
- **A Linear-shaped export** (`GET /api/teams/{teamId}/export/linear`, `?archived=1`, also
  linked from Settings → Import): a ZIP with `issues.csv` in Linear's columns, project
  documents as Markdown, attached files, `attachments.csv` and `export.json`. Members and
  above, capped at 20,000 issues like the CSV export; `X-Truncated: 1` says when the cap
  was hit.

### Changed

- **An archive is kept, and a deletion can be undone.** Archived issues are no longer deleted
  after 30 days: an archive stays until somebody deletes it. Deleting an issue keeps a snapshot
  for 30 days. `GET /api/teams/{teamId}/issues/deleted` lists what can still be brought back,
  with the days left, and `POST /api/teams/{teamId}/issues/deleted/{issueId}/restore` returns
  an issue as it was, with its comments and reactions, files, links, relations, subscribers
  and sub-issues (admins, or whoever deleted it). The tombstone that keeps offline caches in
  step is unchanged.
- **Imports keep the source's identifiers** ([ADR 0022](docs/decisions/0022-imports-keep-source-identifiers.md)):
  a Linear issue whose identifier carries the team's key keeps its number, its creator (when they
  are a member) and its dates, so old links and branch names open the same issue. The Linear API
  import also asks for those dates and the creator, maps `blockedBy` relations, and counts
  Linear's `similar` suggestions instead of dropping them silently. New tables `ImportRun` and
  `ImportMapping` record an import's stage, counts and mapping report.
- **The Linear API import runs in the background**, with no 2,000-issue cap
  ([ADR 0022](docs/decisions/0022-imports-keep-source-identifiers.md)): a run plans (a dry run
  stops there and writes nothing), creates the team's workflow states, pages the issues with
  their threaded comments and links, then links parents and relations. It resumes from its
  cursor, skips what an earlier run already imported, and can be cancelled or retried from the
  Import settings page, which shows its progress. The Linear key is stored encrypted until the
  run ends, then deleted. Starting a run is for team admins.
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

- **Connect an MCP host with a URL alone** (ADR 0019): the authorization server now
  supports dynamic client registration (RFC 7591, `POST /api/oauth/register`), so
  Cline, Claude Code, Cursor, VS Code, Codex and Windsurf register themselves and
  send the person to the consent screen — no admin, no copied secret. On that
  screen the person chooses the team and read-only or read-write access. Tokens
  expire after seven days and renew with a rotating refresh credential (thirty
  days, restarted on every use); `POST /api/oauth/revoke` (RFC 7009) and
  **Account → Connected apps** end a connection. The `401` challenge names both
  scopes. `POST /api/mcp/readonly` offers only the tools that change nothing.
  Team settings → API & keys gains a "Connect an agent" panel, and self-registered
  clients nobody approves are pruned after thirty days. Setup per host:
  [docs/mcp.md](docs/mcp.md).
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
