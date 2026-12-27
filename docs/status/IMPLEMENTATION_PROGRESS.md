# Verk development progress

27 December 2026 · Working tree · Unverified

The [status report](PROJECT_STATUS_REPORT.md) and [implementation plan](IMPLEMENTATION_PLAN.md) describe the earlier source snapshot. This note tracks subsequent development. Task references indicate which parts of the plan changed. They carry no acceptance or release decision. The release assessment remains **NO-GO**.

## Changes by workflow

| Plan references | Implementation in this working tree | Outstanding work |
| --- | --- | --- |
| T013–T014 | Browser handoff for passkey sign-in and enrollment. The initiating window retains the pickup secret and finishes the ceremony. The browser receives a short-lived, one-use pairing link. | Physical authenticator and multi-window journeys on supported operating systems. |
| T018, T040, T044 | Integrated existing federation changes. SCIM group operations link existing teams within a workspace, preserve owners and revoke removed members’ access. | Live identity providers and organization policies across independent workspaces. |
| T026, T031, T117, T125, T133 | Connected migrations for receipts, mappings, portfolio storage, portals, reviews, agent state and entitlements. Added migration 0013 for notification preferences, email ownership and issue lookup indexes. | Migration rehearsal, older data compatibility, recovery and the remaining agent lifecycle. |
| T032–T034, T075–T078 | Issue drafts with autosave, revision conflicts, save-as-copy and publishing. Team templates, participant and watcher lists, presence, links, Markdown editing, parent selection, subissue conversion, adjacent navigation and archived-state recovery. | Full workflow and duplicate-link parity, comprehensive audit coverage, automatic close policies and richer composer fields. |
| T079–T082 | Editable saved views, favorites and folder order, personal tab settings, 100-row pages, offscreen row and card placeholders, priority lanes, issue-key and top-level filtering. Two keyboard layouts available through Keyboard shortcuts and the palette. | General nested filter expressions, navigation across page boundaries, large-workspace performance and full command coverage. |
| T036, T083–T084 | Initiative parent and project associations, project state selection, release pipeline stages, revision checks and history. | Cross-team timelines, deployment ingestion and Pulse distribution. |
| T037, T071, T120, T123 | Public intake with private tracking links, replies, optional email ownership codes, form revocation and approval queues in Triage. The form retains input during rate limits. | Custom field designer, additional abuse controls and real relay delivery. |
| T038–T039, T045 | Slack request signatures, member and channel mappings, replay receipts, email loop suppression, customer association and Sentry severity handling. | Real provider connections, credentials and end-to-end replay scenarios. |
| T046, T089 | Coding Agents lets a member propose issue, document and project edits. A separate signed-in administrator can approve changes. The write, decision and audit entry share a transaction. | Broader policy configuration, automation simulation, recovery and delegation. |
| T047, T086, T092 | Priority sorting, snooze and wake actions, channel preferences, browser and native alerts, click navigation and a mail queue. The relay receives generic activity counts. | OS permission behavior, browser background delivery, relay templates, bounce processing and monitoring. |
| T093 | File chooser and HTML file drops in the issue drawer. Individual files upload sequentially with a 25 MB limit. Failed attachment registration cleans up the stored file. | Native drag and drop and file reopening on all supported systems. |
| T118–T119, T122 | Extension grant management, revocation, Slack identity bindings, normalized manual event intake, diagnostics and retries for Teams, Jira, Figma and calendar data. | Live OAuth, subscriptions and synchronization with each provider. |
| T121, T124, T129 | Review inbox with local change snapshots, pinned heads, threads, findings and approvals gated by checks. | Provider-side fetch, human-authorized remote merge, reconciliation and automated review execution. |
| T126, T130, T133–T134 | Local document assistance and workspace policy controls, permission checks, administrator usage reporting and optional limits on covered creates. | Paid-provider spending enforcement, isolated execution, full metering and attribution. |

## Configuration and behavior

- **Mail** is off by default. Configure the trusted HTTPS relay through `VERK_MAIL_ENDPOINT` and `VERK_MAIL_TOKEN`. In addition to password recovery, the relay needs templates named `inbox-alert`, `inbox-digest` and `request-verification`. The first two receive a recipient and an unread count. The last receives a recipient, a code and its lifetime in minutes. Never log these payloads. Daily mail groups updates by team and UTC day.
- **Alerts** are opt-in per account and team on this device. Open Inbox to enable them and adjust delivery settings. The application must be running. The desktop host can navigate only when the OS reports the alert action. A click fetches the current authorized feed again. No issue title or body appears in an OS notification.
- **Slack** requires `SLACK_SIGNING_SECRET` on the server and a workspace extension grant for receiving webhooks and writing issues to configure new mappings. In Settings, select Slack and link the workspace, channel and Slack user IDs to an active Verk member. Managed grants take precedence over legacy intake settings.
- **Ask** forms require approval. Direct Ask links create a triage issue immediately. Keep the tracking URL private. Revoking the originating form or rotating its public link invalidates the matching tracking credentials. Anonymous requests remain available without a relay. Only a code verified for the request can mark its supplied address as verified.
- **AI and reviews** run locally. Document assistance supports an extractive summary or a separately configured Ollama service on the loopback interface. Approving a code snapshot does not execute a remote merge.
- **Keyboard settings** are device-local. Classic uses G followed by a destination key, J and K to move, and C to compose. The arrow layout uses V followed by a destination key, up and down arrows to move, and N to compose. Both retain X for selection and A, S and D for triage.

## Remaining development

The original plan remains the work inventory. Significant open areas include source migration and reconciliation, GraphQL and MCP parity, SDK coverage, triage rotations and capacity, scheduled reporting, knowledge navigation, enterprise access policies, delegated execution, localization and package distribution. The implementation here has not been built or tested as a whole. No release evidence, signing, upstream merge, publication or production cutover is claimed.
