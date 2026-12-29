# GitHub and GitLab

Verk Desktop integrates with **GitHub**, **GitLab**, **Bitbucket**, and **Azure DevOps** via read-only OAuth / Device Flow and efficient local polling — **no tunnel, public webhook listener, or bundled secret is required**. See [scm-desktop.md](scm-desktop.md) for the complete multi-provider setup matrix (including Bitbucket and Azure DevOps). Google remains the authoritative sign-in and recovery identity for personal Verk Desktop workspaces; GitHub cannot sign in to Verk, unlock backups, or transfer workspace ownership. Verk **never merges** pull requests automatically.

## GitHub for Verk Desktop (recommended)

### 1. App registration & permissions

Configure a public GitHub App registration with **Device Flow** enabled, **Expiring user authorization tokens** enabled, and **Webhooks** disabled:

- `VERK_GITHUB_APP_CLIENT_ID` — public GitHub App client ID (no client secret or private key is shipped or required).
- `VERK_GITHUB_APP_SLUG` — app slug used for installation links (defaults to `verk-desktop`).
- `VERK_GITHUB_APP_ID` — numeric GitHub App ID (optional display metadata).

**Read-only repository permissions (first release):**

- **Metadata**: Read-only (repository picker and rename/transfer detection)
- **Pull requests**: Read-only (PR state, commits, review summaries, head/base branches)
- **Checks** & **Commit statuses**: Read-only (current-head CI check runs and legacy statuses)
- **Issues**: Read-only *(optional — only needed for one-way GitHub Issues import)*

A Verk toggle cannot narrow the GitHub App registration's permission grant. No write permissions are requested in desktop builds.

### 2. Connecting and mapping repositories

1. After creating your first team (or anytime under **Settings → Integrations → GitHub**), click **Connect GitHub** (or **Skip for now** — all Verk features remain usable without GitHub).
2. Open GitHub in your system browser, enter the short device code shown in Verk, and explicitly confirm the returned `@login` account. Your Google and GitHub email addresses can differ.
3. Choose or install the GitHub App on your personal account or organization (organization admins may need to approve installation access), then click **Refresh access**.
4. Search repositories by `owner/name`, assign each selected repository to one Verk team (and optional project), review the mapping preview, and save.
5. Baseline sync fetches open PRs and the last 30 days of updated closed PRs without emitting historical notifications or status changes.

### 3. Linking & opt-in workflow automation

- Same-repository branch/title matches (`VRK-142`) link automatically; fork PRs and free-form body mentions appear as **suggestions** requiring explicit confirmation.
- Every status-changing automation rule starts **disabled**. Enable rules per team under **Settings → Integrations → GitHub → Workflow automation**, run **Preview impact (dry run)** first, and use the per-team **Emergency kill switch** or per-issue **Automation opt-out** anytime.
- External GitHub reviews never satisfy a local Verk `CodeReview` approval gate implicitly; local findings and approvals remain pinned to the head SHA.

### 4. Privacy & PostgreSQL storage

Selected PR titles, branch names, review summaries, and check summaries are stored in your direct PostgreSQL database. Anyone with direct PostgreSQL access can read stored plaintext metadata. Raw payloads, source code, patches, check logs, and tokens are never stored in search, diagnostics, or outbound webhooks. Access and refresh tokens are encrypted in Rust with AES-256-GCM under the `github_desktop_app` namespace and are never exposed to React, CLI, or MCP.

### 5. Multi-device sync, lost device revocation, restore & rollback

- **Trusted computers:** Signing into the same workspace with the same Google owner and PostgreSQL/S3 URLs resumes GitHub sync automatically. Token rotation is coordinated atomically via PostgreSQL claims so only one device rotates a given refresh token generation.
- **Pause vs. Disconnect:** **Pause** keeps mappings and stops background work. **Disconnect GitHub** clears the shared encrypted token pair across all devices, stops jobs, and deletes synced private PR data while keeping your Verk issues and completed activity history.
- **Lost or compromised device:**
  1. From another trusted Verk computer, open **Settings → Integrations → GitHub** and click **Disconnect**.
  2. Revoke the Verk Desktop authorization on GitHub at `https://github.com/settings/connections/applications` and, if needed, remove the app installation at `https://github.com/settings/installations`.
  3. Rotate your PostgreSQL credentials and S3 keys per [cloud.md](../cloud.md).
- **Restoring from a `.verkbackup` archive:** Restore preserves repository mappings and policies, clears active sync leases and queued GitHub jobs, erases restored GitHub tokens, and marks the connection `reconnect_required` (`RESTORED_BACKUP`) so a restored archive never competes with the source workspace over a superseded refresh token. Reconnect GitHub once the restored target is authoritative.
- **Rollback:** Enable the per-team automation **Emergency kill switch** first, then click **Pause** (or **Disconnect**). Google sign-in, PostgreSQL, S3, and all core Verk features remain unaffected.

### 6. Troubleshooting

| Symptom | Cause & fix |
| --- | --- |
| **Connect GitHub** is disabled | `VERK_GITHUB_APP_CLIENT_ID` is not configured in this build. Set the public client ID or skip GitHub. |
| **No accessible installations** | Install the GitHub App via **Manage access on GitHub** (or await organization admin approval), then click **Refresh access**. |
| **Reconnect required** | Token was revoked on GitHub, expired, or restored from backup. Click **Reconnect GitHub** and sign in with the same GitHub account (or **Disconnect** first to switch accounts). |
| **Repository paused (`ownership_transfer`)** | Repository owner changed on GitHub. Verify the new owner and save the mapping to confirm before sync resumes. |
| **Repository paused (`permission_denied`)** | GitHub returned 403/404 for the private repo. Protected PR data is hidden without deleting history; verify installation repo access on GitHub and click **Refresh access**. |
| **Stale sync / rate limited** | Verk automatically backs off using GitHub's `Retry-After` / reset headers and suppresses automation on incomplete facts. |

---

## GitLab (webhook integration)

GitLab merge requests continue to use signed inbound webhooks (`/api/gitlab/webhook`) isolated from GitHub Desktop polling:

- Set the team's `gitlabProject` (`group/project`) and configure `GITLAB_WEBHOOK_SECRET`.
- Send **Merge request events** with the `X-Gitlab-Token` header matching `GITLAB_WEBHOOK_SECRET`.

## Legacy signed GitHub webhooks

If a self-hosted deployment retains `GITHUB_WEBHOOK_SECRET` for `/api/github/webhook`, GitHub events require a verified repository mapping (never matching a blank `Team.githubRepo`) and cannot bypass a paused, revoked, or disconnected GitHub Desktop connection. See [runbooks/secret-rotation.md](../runbooks/secret-rotation.md) for webhook secret rotation.