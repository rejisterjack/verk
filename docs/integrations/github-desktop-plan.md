# GitHub for Verk desktop

**Product decision** — Keep Google for Verk sign-in and recovery. Offer a GitHub App after setup for development activity. Implementation status: PostgreSQL migration (`0003_github_desktop.sql`), Rust services (`crates/services/src/github/`), owner-scoped local HTTP API (`crates/server/src/rest_github.rs`), background sync worker, reconciled inbound webhooks/reviews/backup restore, and desktop UI (`Settings → Integrations → GitHub`, issue Development panel, post-onboarding prompt) are implemented. See [github-gitlab.md](github-gitlab.md) for operating, permissions, recovery, and troubleshooting guidance.

**First release goal** — Connect a selected private repository, see a real pull request on the correct Verk issue, and open the same issue on another trusted computer without repeating GitHub setup while the grant remains valid. A user who skips GitHub can still use all existing Verk features.

## 1. The experience

| Moment | What happens |
| --- | --- |
| First launch | Follow [the current setup](../cloud.md). Sign in with Google, supply the direct PostgreSQL and S3 URLs, configure storage credentials once and create the first team. |
| After team creation | Offer **Connect GitHub** and **Skip for now** with an explanation of the exact read permissions and which data will be saved. Leave the workspace usable during setup. |
| Connect | Open GitHub in the system browser. Show the short device code, Copy, Cancel and expiry in Verk. Confirm the returned GitHub account. Google and GitHub email addresses can differ. |
| Select access | Show existing accessible installations. If needed, open the GitHub App installation page, let the user choose repositories on GitHub, then refresh access in Verk. Explain organization approval and allow returning later. |
| Map repositories | Search by owner/name, choose a subset, assign each to a team and optionally a project, then preview the mapping. Default to no selections. Show privacy, default branch and expected initial sync range. |
| First useful result | Show open PRs, suggested links, the last successful refresh and **Sync now**. Offer manual linking if the repo has no matching issue keys. Never change statuses during import. |
| Another trusted computer | Same Google owner and two URLs unlock the existing workspace. Read mappings and validate the shared grant in the background. Never restart onboarding for a GitHub failure. |
| Ongoing management | **Settings → Integrations → GitHub** shows account, installation, permissions, mappings, automation rules, freshness, retry time and actions to pause, reconnect, manage access or disconnect. |

**Example** — A developer copies `feat/VRK-142-login` from issue VRK-142, then opens PR #284 against the mapped repository. The next sync adds a Development section with branch, PR state, review summary, current checks and a link to GitHub. A later merge appears on all connected devices. Moving VRK-142 to Done requires a separately enabled rule.

## 2. Scope and trust boundaries

- Keep [ADR 0029](../decisions/0029-personal-postgres.md), the Google subject binding, Drive app-data key, optional offline recovery, direct PostgreSQL and private S3. GitHub cannot sign in to Verk, unlock backups, transfer ownership or block Google recovery.
- Start with GitHub.com, one GitHub user per personal workspace, multiple personal or organization installations and multiple repositories per team. Limit each repository to one team per workspace initially so routing is unambiguous. Defer Enterprise Server and shared multi-user grants.
- Use a **GitHub App with read-only repository permissions** and [device authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app). Ship the public client ID and app slug. No app private key, confidential client secret, personal access token or webhook secret in desktop builds. Use separate development and production registrations. Disable webhooks on the standard desktop registration.
- Only the authenticated Google workspace owner can grant access, manage mappings, see private provider data or enable automation in v1. Also check team membership, issue visibility and project scope at every read and mutation. Guests, agents and other API principals receive no provider metadata by default. Explain that anyone with direct PostgreSQL access can read stored plaintext metadata. Support a preview before exposing any link in a shared issue.
- Keep external titles, branch names, commit messages and descriptions untrusted. Render plain text, bound lengths, validate links against GitHub hosts and never execute copied text. No raw payloads, source trees, patches, check logs or provider secrets in search, analytics, AI context, notifications, exports, diagnostics or outbound webhooks by default.

### Permission budget

| Milestone | GitHub repository permissions | Features |
| --- | --- | --- |
| First release | Metadata, Pull requests, Checks and Commit statuses, all read-only | Repository picker, PRs, PR commits, review summaries, check runs and legacy statuses. Show branch names from PRs. |
| Broader development tracking | Contents read | Independent branch and commit discovery, releases. Explain that this grant also allows reading code before requesting it. |
| Delivery | Actions read and Deployments read where needed | Workflow runs and environment summaries, without downloading logs. |
| Issue import | Issues read | Selected issues, explicit field mapping and dry run. |
| Future writes | Separate approval and a design review for each write permission | Branch creation, issue publishing or PR comments only when the user asks. No automatic merge, approval, push or deployment. |

Validate each endpoint with a user token against [GitHub's permission matrix](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps). GitHub App permissions are configured on the registration. A Verk toggle cannot narrow the provider grant. Stage permission increases, handle pending installation approval and consider a separate write-capable app before adding any writes. Keep copy-branch and open-in-browser actions available without write permission.

## 3. Authorization and recovery

1. Rust creates a short-lived attempt bound to the owner, local session and workspace. The UI gets an opaque attempt ID, verification URL, display code and expiry. Keep the device secret in process memory. Enforce one active attempt per session, GitHub's interval, slow-down responses, denial, cancellation and timeout. Never log either code.
2. Call `GET /user`, then [list accessible installations and repositories](https://docs.github.com/en/rest/apps/installations) with `GET /user/installations` and `GET /user/installations/{id}/repositories`. Paginate. Bind numeric GitHub IDs, retaining names only for display. Require explicit confirmation before persisting a new account. A reconnect must match the saved ID. Switching users requires a disconnect and fresh mapping.
3. Encrypt the access and refresh token pair with the existing workspace credential mechanism in Rust. Store it as one versioned record in PostgreSQL, separate from legacy social login. Keep only nonsecret state, expiry and generation outside the ciphertext. Never send tokens to React, job payloads, the CLI, MCP or Drive. Use authenticated, fixed-host HTTPS requests and prevent credentials following cross-host redirects.
4. Coordinate [token rotation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens) across devices. GitHub invalidates the previous pair on refresh. Use database time and a short exclusive refresh claim with an attempt ID, generation and deadline. Commit the claim, refresh outside the transaction, then atomically replace the pair only if the claim and generation still match. Other workers wait and reload. A stale worker cannot revive a disconnected grant.
5. On a 401, reload once in case another worker refreshed. If an exchange may have consumed the refresh token and the new pair was lost, stop retries and offer **Reconnect GitHub**. A revoked grant, expired refresh token or wrong account must never trigger a new Google setup. Prefer actual expiry fields from GitHub over fixed lifetimes.
6. **Pause** preserves mappings and stops work. **Disconnect GitHub** invalidates claims, removes the shared token pair, stops jobs and removes provider-derived private cache and links across devices. Keep user-written issue content and completed history. Explain the separate GitHub-side revoke/uninstall action and link to it. Signing out of one Verk device leaves the workspace connection intact.
7. Treat a restored archive as a separate trust event. Preserve mappings and encrypted backups, clear outstanding attempts, leases and queued effects, and disable restored GitHub credentials until reconnect. A backup may contain a superseded refresh token. Never run the source and restored workspace as competing clients. Document how to revoke access after losing a device.

## 4. Implementation map

Keep the crate dependency direction and local HTTP/WS boundary. No additional service, public listener, tunnel or Tauri business commands. Use [GitHub's API guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api) for efficient polling because [GitHub cannot deliver webhooks to localhost](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks).

| Area | Work |
| --- | --- |
| Domain and database | Define typed connection states, normalized PR snapshots, link reasons and policy outcomes. Append the next migration under `crates/db/postgres`, register it in [pool.rs](../../crates/db/src/pool.rs) and preserve prior checksums. Extend change notifications and verify the mandatory pre-upgrade backup. |
| Services | Add a GitHub module for authorization, typed provider calls, reconciliation, linking and policy. Reuse [connectors](../../crates/services/src/connectors.rs), [jobs](../../crates/services/src/jobs.rs), credential encryption, existing issue mutations and event dispatch. Separate internal extension permissions from GitHub grants. |
| Local API | Proposed owner-session endpoints under `/api/workspaces/{id}/integrations/github` for status, attempts, installation/repo discovery, mappings, sync, policy preview, pause and disconnect. Add team-scoped issue development reads and link/unlink commands. Enforce local origin, session and anti-forgery checks. Return sanitized state, never credentials. Update route catalog and OpenAPI. |
| UI | Use the existing settings hub, workspace controls, issue detail, [Reviews page](../../ui/src/pages/ReviewsPage.tsx) and inbox. Invalidate affected queries over authenticated WS. Include keyboard operation, accessible names, visible focus, light/dark semantic colors, timestamps and text alternatives for every state. |
| Other clients | Keep service authorization identical across REST, GraphQL and MCP. Add narrowly scoped read tools only after explicit permission design and tests. Keep device login, credentials and grants out of agent tools. |

### Proposed PostgreSQL records

| Record | Identity and purpose |
| --- | --- |
| GitHubConnection | One per workspace. Google owner, immutable GitHub user ID, app ID, encrypted grant reference, generation, refresh claim, state and last sanitized error. Use a dedicated credential namespace because [legacy federated auth](../../crates/services/src/federated_auth.rs) reads provider `github`. |
| GitHubInstallation | Unique connection + installation ID, owner identity, granted permissions, suspension and last access verification. |
| GitHubRepository | Unique workspace + numeric repo ID, installation, current full name, visibility, default branch, team, optional project, enabled state and mapping generation. Preserve identity on rename. Pause on ownership transfer until confirmed. |
| GitHubPullRequest | Unique repo + PR number, provider ID, title, head/base refs and SHAs, state, draft, merged time, provider update time, latest review/check summaries. Keep external facts separate from local approval decisions. |
| GitHubIssueReference | Unique issue + provider object identity, provenance, first seen and manual override. Support one PR to multiple issues and multiple PRs per issue. Persist ignored matches so unlink survives resync. |
| GitHubSyncState | Per connection/repo/resource checkpoint, conditional request validators, last success, next run, lease generation and bounded error state. |
| GitHubEffect | Unique object transition + issue + rule version, source snapshot, outcome and issue revision. Prevent duplicate status changes and notifications during retries. |

Use existing text IDs, UTC millisecond timestamps, constrained states, foreign keys and workspace-scoped uniqueness. Index due work, issue references and PR freshness. Store only selected metadata and bounded summaries. Apply the same visibility policy to any projected IssueLink, review, activity entry or notification. Prefer a separate restricted projection if a generic surface cannot enforce the policy.

### Existing behavior to reconcile

- [Inbound webhooks](../../crates/services/src/webhooks_inbound.rs) currently accept a missing team repository as a possible match. For GitHub require a verified repository mapping, team and project before linking. Route any retained signed legacy events through the same reconciliation path. Keep GitLab isolated. Never let a legacy event bypass pause or revocation.
- [Reviews](../../crates/services/src/reviews.rs) currently authorize using a single team repository string and a local reviews grant. Replace that assumption with the mapped repo ID for connected GitHub teams. Preserve local findings and approval rules pinned to the head SHA. External approvals never satisfy a Verk approval gate implicitly.
- Treat existing `Team.githubRepo` and `githubMergeCompletes` as settings to review. Suggest matching names during setup, verify actual access and require confirmation before enabling automation. Preserve existing user links. Deduplicate normalized URLs without silently claiming them. Audit older GitHub sign-in and tunnel instructions before shipping desktop documentation.

## 5. Sync across trusted computers

```mermaid
sequenceDiagram
    participant A as Verk on computer A
    participant DB as Shared PostgreSQL
    participant GH as GitHub API
    participant B as Verk on computer B
    A->>DB: Claim due repository work and commit
    B->>DB: Skip work already claimed
    A->>GH: Fetch authorized changes
    GH-->>A: Paginated updates or unchanged
    A->>DB: Verify claim, save facts, links and checkpoint
    DB-->>B: Notify of affected IDs
    B->>DB: Read authorized current state
```

**Delivery expectation** — Updates are eventually consistent. At least one unlocked, authorized Verk instance must be running. When every device is closed, GitHub continues recording activity and Verk reconciles current state on return. Polling cannot guarantee a complete timeline of transient events such as a branch created and deleted between polls.

1. **Schedule once.** Deduplicate due work per repo and resource in PostgreSQL. Use the existing `SKIP LOCKED` worker, database clock, bounded leases, renewal and a fencing generation checked on commit. Keep GitHub requests outside write transactions. A second computer can take over after a crash. A late response cannot overwrite a newer claim, a changed mapping or a revoked grant.
2. **Establish a baseline.** Fetch every open PR plus the last 30 days of updated closed PRs by default. Page in bounded batches with resumable progress. Index matches without historical notifications or status changes. Support user-requested older backfill under the same rule. Record a cutoff before scanning and perform an overlapping catch-up pass.
3. **Refresh efficiently.** Start with a two-minute target for active repos, 15 minutes for idle ones and a daily full open-PR reconciliation, subject to budget. Refresh on launch, wake, network return and manual request. Coalesce duplicate triggers. Use [all PR states ordered by update time](https://docs.github.com/en/rest/pulls/pulls), a timestamp overlap and stable PR IDs. Follow pagination, cap per-turn work, preserve the last complete checkpoint on failure and periodically revisit tracked PRs directly. Never infer closure from absence on one page.
4. **Update dependent data.** Reviews, checks and statuses can change without a new PR timestamp. Revalidate them independently for active heads. Track checks by SHA and provider identity, invalidate old summaries after a force push and distinguish missing, pending, failing, successful and unknown. Check the actual merge field before showing Merged. A closed PR alone proves no merge.
5. **Persist safely.** In a short transaction verify current access and generation, upsert facts and references, deduplicate effects, and advance only completed work. After commit dispatch existing domain events in order and notify clients by affected IDs. Reload on reconnect even if a database notification was missed. Never replay all intermediate actions after an outage.
6. **Respect limits.** Serialize requests per shared credential, pin a supported API version, use ETags per exact request where supported and budget calls across devices. Honor `Retry-After`, remaining quota and reset time. Use bounded exponential backoff with jitter for network errors and 5xx. Avoid a detail request for every historical PR. Manual sync shares the same budget.

| Condition | Visible behavior and recovery |
| --- | --- |
| No installations or approval pending | Show installation/approval help and Refresh access. Keep Skip available. |
| Network outage or rate limit | Display last successful sync, stale state and next attempt. Suppress automation on incomplete facts. |
| Permission denied, suspension or inaccessible private repo | Distinguish quota errors first. Pause the affected resource, hide its protected data, revalidate installation access and offer remediation. A 404 alone never deletes history. |
| Confirmed removal or mapping change | Invalidate pending work immediately, remove derived private data from the old scope and rebuild a baseline only after authorization. Never move old team links silently. |
| GitHub account revoked, expiry or lost refresh response | Mark reconnect required across devices, stop provider calls and retain the usable Verk workspace. |
| Two computers edit or sync simultaneously | Deduplicate provider facts, respect manual edits and surface conflicts. Never overwrite a newer issue revision or refresh token. |

## 6. Linking and workflow automation

**Default** — Link and display development activity only. Every status-changing rule starts disabled. Provide preview with actual matched issues and proposed transitions, a per-team kill switch, per-issue opt-out and an activity entry explaining each decision.

- Match canonical team keys such as `VRK-142` in PR title, head branch and description with the existing key parser. Resolve only within the mapped workspace, team and optional project. Reject ambiguous, missing, archived, inaccessible or cross-team matches. Treat references in untrusted fork PRs and free-form body text as suggestions requiring confirmation. A mention alone cannot authorize a transition.
- Support **Link PR**, **Ignore suggestion**, **Unlink** and a **Primary PR** choice. Validate manual URLs via the selected repository and PR number. Keep user decisions through retitles and resync. Build branch suggestions from a sanitized issue key and short title. Copying a name never marks work started.
- An actionable link must be explicitly confirmed or match a trusted same-repository policy with a verified author. Revalidate base repository, current team policy, target branch, actor, issue revision and head SHA before applying any effect. Exclude bot and fork activity from automatic transitions by default.

| Observed state | What Verk displays | Optional transition |
| --- | --- | --- |
| Verified branch or draft PR | Development started | Backlog or Todo → configured In Progress |
| PR ready for review | Review requested or ready | In Progress → configured In Review |
| Changes requested, failing CI or new head | Current review/check state, previous results stale | No automatic regression |
| Approved, checks passing | Separate review and checks indicators | No automatic completion or merge |
| PR closed without merge | Closed, unmerged | Leave issue unchanged |
| Confirmed merge into allowed branch | Merge time and target | Done only under the selected completion rule |
| Deployment succeeded | Environment, time and linked SHA when known | Optional separate release indicator |

**Completion rule** — Default eligible target is the repository's default branch. Require a confirmed primary PR or all required linked PRs merged. If multiple PRs are linked and the user has not selected a primary or required set, defer completion. Missing access, unresolved dependencies, stale data or contradictory states require review. Reopening a PR never reopens a completed issue automatically.

Resolve custom workflow status IDs per team. Skip invalid mappings, canceled issues, manual overrides and already-completed transitions. Reuse the issue service, workflow pairing, revision checks, trigger functions and event pipeline. On conflict reload and defer to the user. Never issue a broad reorder PATCH. Replaying the same merge after a manual reopen must not close the issue again.

**Progress** — Keep existing Verk issue and project calculations authoritative. Show development signals alongside them. A project with seven completed issues out of ten and three merged PRs on one issue still has seven completed issues. Never infer a percentage from commit volume, changed lines or PR count.

## 7. Delivery order and acceptance gates

Each phase can ship behind a separate feature flag. Enable the next phase only when its prerequisites pass. The recommended first public release ends at phase 3.

| Phase | Deliverable | Exit test |
| --- | --- | --- |
| 0. Prove the integration | Register a test GitHub App, enable device flow and expiring user tokens, disable webhooks. Validate the permission table against a private sandbox repo, an organization and a second computer. | Authorize, list allowed repos, read PRs/reviews/checks and rotate a token without a bundled secret. Record permission gaps before building the UI. |
| 1. Connect safely | Migration, owner-only APIs, encrypted token store, coordinated refresh, skip/retry UI, installation selection, mappings and disconnect. | A second machine resumes the connection. Simultaneous refresh produces one persisted successor. Wrong owner and disconnected clients cannot access GitHub. |
| 2. Read and link | Workers, baseline and catch-up, manual link controls, issue Development panel, branch suggestion and sync health. | A private PR appears once on the right issue on both devices. Three pages of imports, crashes and repeated sync produce no duplicate links or workflow changes. |
| 3. Ship read-only GitHub | Review and CI summaries, current-head invalidation, per-team review queue, redaction, recovery guide and release checks below. | A failed check and force push update correctly. Revocation hides protected data. Google-only users pass all existing journeys. |
| 4. Opt-in automation | Policy preview, workflow mappings, primary/required PRs, activity log, opt-out and rollback controls. | Dry runs match real outcomes. Historical, duplicate, canceled, manually overridden, untrusted and conflicting events never close an issue. |
| 5. Development dashboard | Add approved permissions for branches, standalone commits, releases, Actions and deployments. Add an inbox for requested reviews, failed checks and follow-ups, with muted repositories and deduplicated notifications. | Demonstrate a branch through deployment with verifiable SHA relationships. Show unknown when the relationship cannot be proved. |
| 6. Import and reporting | One-way GitHub Issues import with preview, field mapping, provenance and resumable deduplication by repo ID + issue number. Add cycle time, time to first review and merge time with explicit sample windows. | Retry an interrupted import without overwriting local edits. Separate PRs from issues. Report incomplete history and missing measurements. |
| 7. Optional outbound features | Evaluate explicit create-branch, publish-issue and comment actions with separate write consent. Design bidirectional sync only after defining ownership per field, conflict resolution, origin tracking and loop prevention. | Preview target, actor and content. Check current permissions, audit each action, resolve uncertain outcomes before retry and prove a read-only installation still works. |

**Deferred by design** — Always-on webhooks would require a separately approved reachable receiver. Keep polling as the supported desktop path. Any future AI-assisted summaries need explicit repository and data-sharing consent. No automatic code upload, merge, deployment or provider write is part of the first release.

## 8. Verification and rollout

- **Rust unit and contract tests** — Device flow cancellation, expiry and slow-down, redacted failures, pagination, ETags, quota handling, renamed/private repositories, fork boundaries, duplicate keys, issue visibility, multiple PRs, stale checks and every policy outcome. Use a local mock provider with synthetic data.
- **PostgreSQL integration** — Use disposable PostgreSQL 16 and 17 databases. Race two workers and token refreshes, expire claims, disconnect during in-flight requests, fail after token exchange, drop notifications, replay events and restore a pre-upgrade backup with S3. Check legacy links, GitLab and trigger behavior.
- **UI and accessibility** — Cover Skip, connect, pending approval, empty repository list, keyboard selection, wrong account, stale data, manual link/unlink, reconnect and disconnect with Playwright. Check both themes, contrast, focus order, screen reader status updates, axe and Lighthouse.
- **Security and privacy** — Inspect logs, errors, diagnostics ZIP, exports, WS payloads, job rows and client state for secrets. Exercise cross-team, guest, API-key and agent denials. Confirm the listener stays on loopback and no tunnel is required.
- **Live release rehearsal** — On two trusted machines use real Google Drive recovery, a disposable private GitHub repository, direct PostgreSQL and private S3. Verify approval, rotation, revoked access, all-clients-closed catch-up, no duplicate automation and safe restore. Record failures and timings without storing provider payloads.
- **Repository gates** — Run the checks in [AGENTS.md](../../AGENTS.md), UI lint and unit tests, targeted browser journeys and native desktop checks. Include a setup regression test with no GitHub registration configured.
- **Rollout** — Start with a private sandbox and read-only opt-in. Track last success, sync lag, request budget, deduplicated changes and sanitized failure categories locally. Target visibility within two normal polling cycles for a small active repo with quota available. Document stale data clearly. Publish permissions, revoke, recovery and troubleshooting instructions before broader availability.
- **Rollback** — Disable automation first, then sync and new connections. Invalidate claims and prevent queued effects from firing on re-enable. Keep Google access, PostgreSQL, S3 and existing Verk work usable. Prefer a compatible forward fix because older binaries reject newer migrations. For disaster recovery follow [the fresh-target restore procedure](../cloud.md), reconnect GitHub and establish a baseline before enabling any policies.