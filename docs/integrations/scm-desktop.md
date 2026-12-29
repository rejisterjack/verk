# Source Code Providers for Verk Desktop (GitHub, GitLab, Bitbucket, Azure DevOps)

Verk Desktop supports **GitHub**, **GitLab** (GitLab.com and self-hosted HTTPS instances), **Bitbucket Cloud**, and **Azure DevOps Services** from **Settings → Integrations** and the unified issue **Development** panel — without requiring public webhook tunnels, bundled secrets, or replacing Google sign-in and recovery.

## Provider matrix

| Provider | Environment variables | Auth flow | Read-only scopes / permissions | Change request format |
| --- | --- | --- | --- | --- |
| **GitHub** | `VERK_GITHUB_APP_CLIENT_ID`, `VERK_GITHUB_APP_SLUG` | GitHub App Device Flow | Metadata, Pull requests, Checks, Commit statuses (read-only) | `owner/repo#123` |
| **GitLab** | `VERK_GITLAB_CLIENT_ID`, optional `VERK_GITLAB_INSTANCE_URL` | OAuth 2.0 + PKCE (loopback) or Device Code Flow | `read_api` (projects, merge requests, approvals, pipelines) | `group/project!123` |
| **Bitbucket Cloud** | `VERK_BITBUCKET_CLIENT_ID`, optional `VERK_BITBUCKET_CLIENT_SECRET` | OAuth 2.0 + PKCE (loopback) | `account`, `repository`, `pullrequest` (repos, PRs, approvals, commit build statuses) | `workspace/repo#123` |
| **Azure DevOps Services** | `VERK_AZURE_DEVOPS_CLIENT_ID`, optional `VERK_AZURE_DEVOPS_TENANT_ID` | Microsoft Entra ID Device Code Flow or OAuth 2.0 + PKCE | `vso.code`, `vso.build`, `offline_access` (repos, PRs, reviewer votes, PR statuses) | `org/project/repo#123` |

Loopback OAuth 2.0 redirect URI (for GitLab, Bitbucket, and Azure DevOps PKCE):

```text
http://127.0.0.1:23817/api/integrations/scm/{provider}/callback
```

where `{provider}` is `gitlab`, `bitbucket`, or `azure_devops`.

## Shared security & trust invariants

1. **Google remains authoritative:** SCM providers cannot sign in to Verk, unlock backups, or transfer workspace ownership.
2. **Owner-session access only:** Only the authenticated workspace owner session can connect, map repositories, view private provider metadata, or enable workflow automation. Guests, API keys, OAuth apps, and AI agents receive no private provider metadata.
3. **Encrypted shared token store & coordinated multi-device rotation:** Access and refresh tokens are encrypted in Rust with AES-256-GCM under isolated credential namespaces (`github_desktop_app`, `gitlab_desktop_app`, `bitbucket_desktop_app`, `azure_devops_desktop_app`). Refresh rotation uses atomic PostgreSQL `clock_timestamp()` claims and generation fencing so two trusted computers never overwrite each other's rotated token pair.
4. **Polling without tunnels:** Background workers claim due repository work using PostgreSQL `FOR UPDATE SKIP LOCKED`, bounded leases, and fencing generations. All provider HTTP requests enforce fixed-host HTTPS with redirects disabled and run strictly outside database write transactions.
5. **Untrusted input & linking boundaries:** Same-repository branch/title matches (`VRK-142`) link automatically within the mapped team and optional project; fork change requests and free-form description mentions appear as **suggestions** requiring explicit confirmation. Ignored and unlinked items persist across resyncs.
6. **Opt-in workflow automation:** Every status-changing rule starts disabled per team and per provider. Preview proposed transitions with **Preview impact (dry run)** before enabling, and use the per-team **Emergency kill switch** or per-issue **Automation opt-out** at any time. Reopening a completed issue manually is never overwritten by replaying the same merge.
7. **Restore & lost device recovery:**
   - Restoring a `.verkbackup` archive preserves repository mappings and automation policies, clears active leases, erases restored provider tokens, and marks connections `reconnect_required` (`RESTORED_BACKUP`) so the restored workspace never competes with the source workspace.
   - To revoke after losing a device, click **Disconnect** from another trusted Verk computer (purging shared encrypted tokens and derived private PR/MR cache while preserving Verk issues and history) and revoke Verk in your provider's application settings.