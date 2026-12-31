# Google-only sign-in for Verk

**Status — implementation and release checklist.** See [ADR 0030](decisions/0030-google-only-desktop.md) and [the operating guide](cloud.md) for the current behavior. Platform qualification is a separate gate. The following sections describe the original targets.

**Implementation details.** Sign-out automatically restarts the desktop process to clear all windows and references. Legacy import uses a user-selected original key file and re-encrypts locally in one staged operation. A separate vault exporter is outside the desktop build. The CLI uses a single foreground owner and independent one-shot maintenance commands. PostgreSQL passwords use a private pipe. The database dump still needs a private staging directory. Check the limitations in the operating guide before upgrading.

## What a user will experience

On a new computer or after a full quit, choose **Continue with Google**. If the account has a valid saved connection, Verk opens the same workspace without asking for PostgreSQL or S3 details. The computer must be online and able to reach the services. No Verk password, vault unlock or OS credential service is required.

| Event | Expected result |
| --- | --- |
| First connection | Sign in with Google, enter the database and bucket details, then supply S3 credentials only for a new installation. Verify the connection. |
| Save for future sign-ins | Offer **Remember my workspace across devices** with an explanation of what Google stores. Require explicit consent. Confirm only after reading back and validating the saved copy. |
| Decline saving | Leaving the checkbox off preserves all saved connections. Without a saved connection, the next launch requires manual connection details after Google sign-in. |
| Close the window, reopen from tray, reload UI or open a second window | Reuse the running owner's session if valid. Explain how to fully quit on each OS. Never open a second workspace process. |
| Quit, crash, reboot or update | Start locked. Require a new Google authorization flow even if the browser remembers the account. Never launch a browser automatically at login to the OS. |
| Sign out or switch accounts | End access immediately in every window and agent connection. Return to the sign-in screen without requiring a manual quit. Preserve Drive data. |
| Remove saved connection | Confirm with the owner and delete only the connection profile. Preserve the Drive key, database, objects and other active sessions. Explain the next manual connection. |
| Create or switch | Keep other installations and their saved connections intact. Use a fresh Google session after switching and show the picker even if only one connection is saved. |
| Reset or delete | Confirm the owner for this action, require the exact installation phrase, verify a backup, fence stale writers and test interrupted cleanup. See [the operating guide](cloud.md#reset-or-delete-a-workspace). |
| Launch offline | Show connection status and retry. No cached workspace unlock. Offer clearly labeled temporary local work as described below. |

The promise covers credential-store calls initiated by Verk and its bundled components on macOS, Windows and Linux. The external browser or Google may request account selection, MFA or a passkey. OS installation checks, browser password managers and third-party coding tools remain outside Verk's control.

## Data and trust boundaries

Keep the existing release Google application across platforms and the separate development project. Confirm Drive API access and release client configuration on each build. No new hosted service, Google project, broad Drive access or refresh token is required. Follow Google's [native OAuth flow](https://developers.google.com/identity/protocols/oauth2/native-app) and [application data folder guidance](https://developers.google.com/workspace/drive/api/guides/appdata).

| Material | Allowed location and lifetime |
| --- | --- |
| PKCE verifier, state, nonce, Google identity and access token | Rust memory, one attempt. Keep the existing 10-minute authorization deadline and at most 15 minutes for setup after verification. Drop on completion, cancellation, error or expiry. |
| Workspace key | Existing installation and key-version file in hidden Drive app data. In memory only while needed locally. A user-requested offline recovery export is a deliberate exception. |
| Database URL including password and bucket name | One encrypted version 1 connection per installation after consent. Recognize the legacy `verk-connection.json` and named `verk-connection-<installation-id>.json` files under the same Google subject and app. Keep the decrypted values in Rust during use. |
| S3 credentials | Existing encrypted `installation.storage` in PostgreSQL. Decrypt in the active service. Never copy to the Drive profile. |
| Desktop login | Fresh opaque process-bound capability, temporary HttpOnly cookie and server-side session verification. PostgreSQL can retain a hashed session record with an expiry. No reusable desktop login on disk. |
| Manual input | Transient form fields submitted once to the authorized setup endpoint. Clear on submit, cancel, error and unmount. Never prefill from a restored secret. |

**Explain the risk before saving.** Anyone with access to both Drive files can recover the database password and potentially access the encrypted S3 settings. Recommend Google MFA and an independent recovery copy. Hidden app data can be deleted. Losing the key and every recovery copy may make encrypted data unrecoverable.

Memory-only means Verk deliberately writes no usable local workspace secrets. Minimize clones, redact debug output, zeroize owned secret buffers on drop and disable persistent WebView storage for authentication. Account for OS paging, crash dumps and library-owned buffers in the threat model. Do not promise physical erasure of every copy.

## Implementation order

### 1. Prove existing users can upgrade safely

Before distributing the change, supply a preflight in the previous release line. Keep all legacy credential access confined to that line. Never ship an automatic vault reader, cleanup task or fallback in the new app.

1. In the old build, open **Account → Infrastructure → Save connection to Drive** if automatic restoration is desired. Verify the saved profile from a clean second environment using the same release Google app. Compare the installation, owner, existing team and a known attachment. A working saved device login alone proves nothing about Drive.
2. Keep the direct connection details and an offline recovery key in a safe location. Users who decline Drive storage can reconnect manually after Google verification. Provide instructions for an inaccessible old vault and missing provider passwords.
3. Provide an optional, separately distributed legacy export for encrypted local boards and device run history. This operation on the old build can trigger a vault prompt. Encrypt the export for the verified destination using a dedicated migration key derived from the workspace key. Include format version, owner binding, installation, counts and authenticated integrity metadata. Exclude all login material. Keep local content out of Drive.
4. In the new build, import only after authenticating the same owner and installation. Validate size, schema, paths, conflicts and integrity. Stage under a new directory, verify counts and content, then switch atomically. Retry safely after interruption. Preserve originals and existing SQLite files. Never treat an unreadable board as empty.
5. Users without a workspace can retain the previous build and encrypted files until ready to migrate. Explain the loss of persistent pre-login work before updating. Never force this upgrade. Leave old OS entries and local key files untouched. Offer manual cleanup instructions only after verification, including revocation of old database sessions and credential rotation when appropriate.

**Exit test** — Upgrade a vault-only user, an opted-in user, a file-fallback user and a user with no available old key. Each restores verified data or sees an accurate, non-destructive recovery path.

### 2. Make sign-in and restore a single Rust operation

Work in [google.rs](../crates/services/src/google.rs), [cloud.rs](../crates/services/src/cloud.rs), [profile.rs](../crates/services/src/cloud/profile.rs) and [setup.rs](../crates/server/src/setup.rs).

1. Keep the loopback server on `127.0.0.1:23817`. Bind setup to the launching window with a short-lived, single-use bootstrap capability. Exchange it for a memory-only setup context. Remove the fragment immediately and stop caching `verk.setup` in session storage. Validate Host, Origin and CSRF protections. Restrict callback exceptions to the exact OAuth callback route.
2. Start one user-initiated attempt. Keep the system browser, PKCE S256, state, nonce, issuer, audience, expiry and verified email checks. Use the verified Google subject for ownership. Request only `openid email profile` and `drive.appdata`. Consume the callback once. Reject late, replayed and superseded results. Never expose OAuth codes or tokens to the SPA, logs, analytics or referrers.
3. Group profiles by installation. Open a single saved workspace automatically or let the user choose among multiple installations. Check the selected profile against its matching versioned key. Preserve existing v1 authenticated encryption and key derivation. Validate file size, version, identifiers, key length and ciphertext before using a URL. Reject ambiguous files. A lookup failure must never create a key or initialize an installation.
4. Validate connection options, require verified remote TLS and check database readiness, expected installation ID, owner subject, key version, schema and bucket. Decrypt and validate storage before publishing a session. Reject mismatches before migrations or writes. Only explicit new setup may initialize empty infrastructure. Keep Google and S3 network calls outside database write transactions.
5. Create a fresh session and attach the validated workspace once, only if the attempt still owns the current generation. On failure release provisional resources. Return a redacted result to the UI. Drop the Google token when the operation finishes. Require fresh owner confirmation for profile edits, removal, key export and credential changes.
6. Serialize local profile edits. Check the last observed remote version before updating a profile, use conditional writes where supported, then re-list and decrypt the result. Detect concurrent edits, duplicates and uncertain writes. Never claim atomic cross-device updates without a provider guarantee. Never replace another installation’s profile.

| Failure | UI action and safety rule |
| --- | --- |
| Consent denied, cancelled, timed out or revoked | Return to sign-in with a retry. No automatic browser loop. |
| No saved connections | Offer manual connect or explicit new setup. Never infer that the database is empty. |
| Drive offline, rate limited or unavailable | Bound retries with backoff. Offer retry and verified manual recovery if a key is available. Preserve remote files. |
| Missing key, damaged profile or duplicates | Stop restore. Offer owner-confirmed recovery, manual entry or explicit profile removal. Never replace an existing key silently. |
| Wrong account, owner, version or installation | Reject access. Offer account switch. Disclose no other owner's details. |
| Rotated password, unreachable database, TLS error or unusable bucket | Identify the failing service safely. Allow correction and revalidation. Never weaken TLS or reset storage. |
| Workspace opens but Drive save fails | Show **Connected for this session. Drive save unconfirmed.** Offer retry and keep the working session. |

### 3. Enforce a process boundary for every client

Use one lifecycle owner for the server and desktop. Replace permanent `OnceLock` references to active services with a revocable generation and cancellation handle. Preserve the dependency direction from desktop and CLI through server, services, database and domain.

```text
Locked → Authorizing → Restoring → Ready → Signing out → Locked
                           ↓         ↑
                    Manual setup ────┘
Any pending step → cancelled or expired → Locked
```

- Gate REST, GraphQL, WebSockets, MCP, native IPC, deep links, tray actions, workers and agent launches. Before unlock allow only the shell, limited health and authorized setup operations. Recheck the generation when asynchronous work completes. Queue only safe navigation until ready.
- In [extractors.rs](../crates/server/src/extractors.rs) and [auth.rs](../crates/services/src/auth.rs), require both a live generation and valid authorization. Bind each interactive session token digest to the current in-memory generation. Enforce it across all paths accepting user sessions, including bearer alternatives. Retain database expiry and revocation checks. Use a nonpersistent HttpOnly SameSite cookie and clear historical cookies. A copied cookie or surviving 30-day row cannot authenticate after relaunch or another user's sign-in. Follow [OWASP session management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
- On logout invalidate access first. Cancel attempts, clear every window and its queries, local drafts containing sensitive values, pending setup grants and subscriptions. Close sockets, listeners, workers and pools. Stop managed agent processes and dispose of service clones. Bound logout cleanup and attempt server revocation even when the database is down. Local lock must succeed independently. If teardown stalls, quit the owner process before allowing another sign-in. Never automatically restart agent jobs.
- Remove `/api/setup/resume`, `Device`, `DeviceLogin`, vault-backed reopen, remember-on-device flags and environment fallbacks from the shipped desktop. Keep profile opt-in distinct from local session lifetime. Remove `VERK_DISABLE_RESUME` from smoke tests so they exercise the real default.

### 4. Remove the remaining credential-store dependencies

| Area | Required change |
| --- | --- |
| [SecretStore](../crates/services/src/secrets.rs) | Retain explicit in-memory key construction and existing compatible ciphers. Remove vault reads, writes, deletes, file fallback, keyring flags and implicit environment bootstrap. Remove `keyring` and backend features from both Cargo manifests and regenerate the lockfile. Audit transitive dependencies for each shipping target. |
| [Local board](../crates/services/src/personal.rs) and [run history](../crates/desktop/src/launch/history.rs) | After unlock, use distinct domain-separated keys derived from the verified workspace key. Scope new encrypted local files by owner and installation. Preserve existing workspace history decryption through a versioned reader. Never sync local content. Before sign-in offer only an explicitly temporary scratch board, warn before discarding it and allow deliberate transfer after unlock. Disable durable agent runs until authenticated. Never read legacy master keys. |
| [CLI](../crates/cli/src/main.rs) | Make interactive `verk login` run the foreground owner like `verk serve`. If already running, request an approved short-lived attachment over an authenticated local channel. Avoid printing reusable setup tickets. Require an unlocked owner or in-process sign-in for protected commands. Isolate any unattended operator tooling from shipped interactive startup. |
| Agents and MCP | Existing scoped client authorization remains independently enforced. A client grant cannot unlock a workspace. Prefer OAuth. Do not write raw agent tokens into generated config. Scrub inherited environments and process arguments. Never forward Google tokens, database URLs, S3 credentials or recovery keys to agents. |
| [Backup and restore](../crates/services/src/backup.rs) | Replace vault key lookup with the live verified key or explicit owner recovery. Remove temporary password files. Prototype an isolated, noninteractive credential pipe to compatible PostgreSQL tools and verify it on all targets, including operation without a controlling terminal. If unavailable, require an audited in-process alternative before release. Forbid password arguments, inherited secret environments, prompt fallback and plaintext dumps left after crashes. Preserve snapshot, archive compatibility and restore integrity checks. |
| [Desktop commands](../crates/desktop/src/lib.rs) | Require fresh matching owner verification for explicit recovery export. Verify the key against the installation. Write only to a user-selected protected destination. Never route the key through UI state, clipboard or diagnostics. Never expose a raw key getter to clients. |

### 5. Ship one consistent interface

Update `App.tsx`, `CloudGate`, `AccountPage`, `Infrastructure`, `SettingsHubPage`, `DeviceBoard`, CLI diagnostics and service health responses together. Replace vault status and saved-device retry with **Continue with Google**, **Waiting for Google**, **Opening workspace**, cancel and actionable recovery. Keep sign-out distinct from removal. Show Drive status as verified, absent or unknown with the last verification time. Never imply that a browser account or a previous session proves a connection was saved.

Use semantic styling, keyboard access, visible focus, announced progress and accessible light and dark themes. Keep errors and support bundles free of sensitive values. Update the operating guide, desktop guide, ADR, privacy disclosure, CLI help, installation requirements and release notes before distribution.

## Acceptance and rollout

Use disposable fixtures only. Run automation on `main` under the existing workflow policy. Replace vault success jobs in [desktop.yml](../.github/workflows/desktop.yml) with absence and lifecycle tests.

| Gate | Evidence required |
| --- | --- |
| Dependency and runtime audit | Inspect each target's resolved Cargo tree and packaged components. Trace credential operations during startup, sign-in, board, agent, backup, logout and quit. Zero Verk credential-store calls or prompts on macOS with locked Keychain, Windows without saved entries and Linux without Secret Service. Separate ordinary system TLS trust checks from password-store access. |
| Authentication and concurrency | Tests for expired, duplicate, forged and cancelled callbacks, two windows, concurrent saves, malformed profiles, wrong owner, lost Drive key, stale cookies after crash and sign-out during a slow connection. No session resurrection or cross-account data. |
| Real desktop round trip | On packaged macOS, Windows and Linux builds, use one dedicated release Google test account, disposable PostgreSQL and private storage. Save on one OS, sign in on both others and verify the same issue and attachment. Repeat after quit, kill, reboot and removal. Test profile opt-out and network failures. Mock browser tests alone cannot pass this gate. |
| Isolation and leakage | Use unique synthetic canaries. Inspect application files, WebView storage, logs, traces, diagnostics ZIPs, process arguments, agent config, temp files and crash leftovers. Verify no reusable secrets or automatic access after restart. Verify API, socket, CLI and agent isolation across sign-out. |
| Migration and recovery | Exercise legacy export, interrupted import, rollback, duplicate files, missing credentials, key export, rotated database and storage credentials and complete backup restore into separate empty targets. Compare counts and file digests. Confirm the old workspace is untouched. |

Run the repository gates with an isolated local `verk_test` database, plus the UI unit suite, setup browser journeys, native integration tests and portable backup round trip.

```sh
cargo fmt --all -- --check
cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings
cargo test --workspace --exclude verk-desktop
bun --cwd ui build
cargo check -p verk-desktop
```

Roll out first to an internal migration cohort, then an opt-in public beta under existing release controls. Stop distribution on any unexpected credential prompt, secret leak, lost local work, incorrect workspace or stale authorization. Preserve the v1 Drive format and previous installer for rollback. Reverting to the old build can restore its OS prompts. Keep automatic promotion disabled until migration, platform signing, independent qualification and all release gates pass.
