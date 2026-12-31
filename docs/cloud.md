# Verk on trusted computers

This guide follows the Google-only desktop source. Check your installed version before upgrading. See [ADR 0030](decisions/0030-google-only-desktop.md) and the [release checklist](google-only-implementation-plan.md#acceptance-and-rollout).

## Connect a workspace

1. Prepare one dedicated, empty PostgreSQL database and a private S3-compatible bucket. Keep the connection string in a password manager. Each computer must be able to reach both services.
2. Open Verk and choose **Create a new workspace** for a fresh start or **Connect an existing workspace** for manual access to an existing installation. Complete sign-in in the system browser, including access to Verk's hidden Google Drive app-data folder. Return to the original window.
3. Enter the direct PostgreSQL URL and a storage URL such as `s3://my-verk-files`. Do not put object keys, credentials or signed query parameters in the bucket URL.
4. For a new installation only, enter the S3 endpoint, region, access key ID and secret. Use path-style addressing for a server that expects `endpoint/bucket/key`. For virtual-hosted addressing, supply the endpoint without the bucket name and clear the checkbox. Verk writes, reads and deletes a small test object.
5. Choose **Remember my workspace across devices** before connecting if you want Google sign-in alone to open this workspace on another trusted computer. The checkbox starts off. With it off, Verk leaves any existing Drive connection unchanged. Create your first team once connected.

One verified Google subject owns each installation. A full quit, reboot, crash or update ends local access. The server checks account status and session expiry while running. Closing the window to the tray keeps the session alive. Choose **Sign out** to stop active runs and reopen the desktop locked.

### Returning to a workspace

Choose **Continue with Google** after each full launch. The desktop keeps the database connection, decrypted S3 keys and sign-in in memory and uses a private WebView. It has no dependency on macOS Keychain, Windows Credential Manager or Linux Secret Service. Your browser or Google can still request account selection, a passkey or MFA.

Google-only restore works when the same Google app and account have a valid saved profile and key. Verk opens a single saved connection automatically. With multiple saved connections, choose one. Without a saved connection, enter your database and bucket URLs after sign-in. S3 keys are only required for a new installation or explicit rotation. The local API, scheduled work and agent access require a running, unlocked Verk instance.

### Start fresh, switch or remove a workspace

- **Create a new workspace** skips automatic restore. Use a separate empty database and a private bucket. If you choose to remember the connection, give it a recognizable name. Create your first team after setup. Verk refuses to overwrite a working installation. No data is copied from your other workspaces.
- **Connect an existing workspace** accepts only a configured installation. Use this path for manual recovery. To move existing projects to different providers, use the migration controls instead.
- **Account → Manage workspaces** lets you switch or create another workspace. Save edits and finish active runs first. Verk signs out on this computer and reopens for Google sign-in. Only one workspace is active at a time. Switching preserves your other workspaces.
- **Remove** in the chooser forgets that saved connection across devices. Keep its URLs and recovery key for manual access. Removing the connection leaves all projects and files intact.

### Reset or delete a workspace

Use **Account → Manage workspaces → Reset or delete this workspace** only when every team in the connected installation can be cleared. These actions affect everyone. Save your connection details, export the recovery key to a separate private location, and finish active work on every device. Confirm the owner with Google, type the exact displayed phrase including the installation ID and select the final backup action.

| Action | Result |
| --- | --- |
| Reset workspace | Clears all teams, members, projects, documents, issues, integration settings and tracked files. Keeps the owner, installation, storage configuration and saved connection. Sign in and create your first team again. |
| Delete workspace | Clears the same data and removes the installation and its saved connection. You can reuse the database, Verk schema and bucket for a fresh installation. |

Verk blocks other Verk writers and verifies an encrypted archive in the local backups directory before clearing data. Look for `verk-before-reset-*.verkbackup` or `verk-before-delete-*.verkbackup`. Backup failure prevents the change. Keep Verk open through restart. The welcome screen confirms completion. Existing sessions lose access. If cleanup is interrupted, reconnect to the original installation with the same owner and provider access to resume. Use manual connection details if necessary. Avoid changing providers during cleanup.

Only tracked objects under this installation’s prefix are targeted. Untracked files, provider versions and snapshots, local backups, recovery keys, device tasks and run history remain. Keep the offline recovery key for backup restoration. After deletion, use the [command-line restore procedure](#recover-a-workspace) with new infrastructure. Deleting a workspace does not cancel hosting or revoke provider credentials.

### Upgrading from a saved device login

1. Before quitting an older version, save the connection under **Account → Infrastructure** if you want Google-only restore. Verify it on a second trusted device. Keep your connection details and offline recovery key separately. The new build cannot recover a connection that existed solely in an OS credential manager.
2. Keep a backup of the original Verk data directory. Do not remove old credential entries or files until you have verified access, tasks and attachments. New Verk leaves those entries untouched. Removing a Drive profile cannot revoke previously copied credentials.
3. **Plan a temporary task** uses memory before sign-in. Copy notes before quitting or reloading. After connecting, use **MCP Hub → Device tasks** in the same window to save temporary tasks to the encrypted local board.
4. To import older tasks or run history, first close older versions and leave the destination board and history empty. Choose **Import previous device data** and select a private file containing the original device board key. For a file-backed board use the original `device-planner/.master-key`. For vault-backed data, an owner-provided export of the matching device key is required. The marker `device-planner/.master-key-id` identifies the legacy entry under `dev.verk.desktop`. The marker itself and the workspace recovery key cannot decrypt that board. If the old key cannot be exported, keep the older build and use **Copy all saved tasks** there. No automated vault access or deletion occurs.
5. The importer stages and verifies both collections under the current workspace key before publishing them together. Device tasks and history stay on this computer. Preserve retained worktrees and their original paths.

### Sign in on other devices

Verk saves each installation independently for the same Google account and Google app. Updating a connection changes only that installation. The encrypted profile includes the direct database URL (including its password) and the bucket name, plus an optional display name. S3 keys remain encrypted in PostgreSQL. Each new device gets its own session after Verk verifies the Google owner, installation, key version and storage configuration.

**Security trade-off** — Verk stores the workspace key in the same hidden Drive app data as the optional profile. Anyone who gains access to both can recover the database password and potentially the S3 keys. Protect your Google account with multi-factor authentication. Leave the option off to keep the database password out of Drive. Keep a separate copy of the URLs and an offline recovery key.

Under **Account > Infrastructure**, confirm the owner account with Google for each change.

- **Save connection to Drive** enables automatic sign-in for an existing workspace. If setup could not verify a save, use this button to retry.
- **Update a changed database URL** checks a fresh database connection against the current installation before replacing the Drive profile. Existing sessions keep their old URL until you sign in again. If the old URL has stopped working, sign in manually with the new URL and select the checkbox.
- **Replace S3 access keys** probes the configured bucket with the new credentials before replacing the encrypted settings. Restart Verk on each device and verify storage before revoking the previous keys at the provider. No Drive profile update is needed.
- **Remove from Drive** removes saved connections for this installation, including duplicates. This preserves the workspace key, database, files and signed-in devices. **Account → Sign out** ends this process’s session. Neither action revokes provider credentials.

Choose **Connect an existing workspace** to bypass automatic restore. When a saved profile is unreadable, use manual entry or remove the affected entry from the chooser. If the key file is missing, use offline recovery below. Saving a connection requires a working Drive key.

### Connection requirements

- Use PostgreSQL 16 or later, a direct `postgresql://user:password@host:5432/database` connection, and a role with database CONNECT and CREATE and ownership of the Verk schema. Percent-encode special characters in credentials. A provider's HTTP API, Prisma proxy URL and transaction poolers cannot stand in for a direct connection. Setup probes LISTEN/NOTIFY and checks schema history. Use the provider's direct endpoint even if a pooler happens to pass the probe.
- Use a trusted certificate and matching hostname for remote servers. Remote PostgreSQL uses full certificate verification. Storage requires HTTPS except on loopback. `localhost` on another computer refers to that computer. Use a reachable hostname or arrange an equivalent tunnel on both machines.
- Allow private bucket listing and object read, write and delete under `verk/`. Restore needs conditional creates. Files are limited to 25 MiB each. Keep lifecycle rules from deleting live objects. PostgreSQL stores object metadata, checksums and encrypted credentials. Files are stored in the bucket with the provider's access controls and encryption settings.
- A direct database password permits reading and changing workspace rows outside Verk. Google sign-in controls the app and key retrieval. It cannot revoke direct database access. Use only trusted machines. If one is lost, revoke its session under Account and rotate database and storage credentials with the providers. Keep access to a trusted machine and a verified backup before changing credentials.
- Changes commit online. There is no local database replica or offline write queue. Reconnect refreshes active views. For a revision conflict, reopen the latest version and reapply your edit. Scheduled work needs at least one running Verk instance.

## Move a workspace between providers

In the launching desktop window, open **Account → Infrastructure → Move or restore**. A move preserves the installation ID, owner, team and issue IDs, project history, agent context and file links. Save edits, finish active jobs and claims, and export a recovery key first. Keep the original connection details and the destination credentials separately. Check the destination provider’s quotas and local free space. The displayed database size includes indexes, and the encrypted export can differ in size.

| Choice | What to supply | What changes |
| --- | --- | --- |
| PostgreSQL only | Direct URL for an empty writable PostgreSQL 16+ database | For example, move from Prisma Postgres to Neon while keeping R2. The encrypted backup includes the files. No new bucket or keys are needed. |
| S3 storage only | Private bucket, endpoint, region, addressing style and keys | Files move under the same workspace prefix. The existing database receives encrypted storage settings. |
| PostgreSQL and S3 | Both destinations | Both are verified before either becomes active. |
| Restore a backup | A local native backup of this installation and both destinations | Switch to the point in time represented by the backup. Later changes remain on the original. Review queued work that could run again and reconnect GitHub and SCM. |

1. Use a direct connection with schema creation rights. For S3, grant list, read, conditional create and delete on the workspace prefix. Verk tests conditional writes using a temporary probe. Use an empty destination prefix. The transfer can reuse matching objects from an earlier attempt and refuses unrelated paths or different contents.
2. Confirm the owner with Google. The Drive recovery key must match the running installation. Saving the new connection to Drive is optional and updates this installation’s profile only after activation. The setup window keeps the credentials in memory. A failed or expired Drive update requires manual reconnection.
3. Verk temporarily blocks workspace writes from other clients, verifies a local encrypted backup, and checks all copied rows and files. Keep Verk open. Choose **Activate destination** within two minutes of the review, or cancel. Cancellation rolls back the uncommitted database import. The local backup and any copied files remain. There is no automatic deletion of source resources.
4. Disconnect, reopen Verk on every device, and sign in again. Use manual entry with the current database URL and bucket name if needed. Check your projects, attachments, search and integrations before retiring old resources. A storage-only switch fences older connections. A database move leaves the original fenced against Verk writes. Database administrators still have direct access.

If interrupted before switching, reopen the original and retry. A target that committed in pending state just before a crash may require a new empty destination. If the original was already retired, signing in to it with the original Google owner and connection lets Verk finish activation using a temporary encrypted destination URL. Verk clears that pointer after activation. Then sign in to the new destination. Keep both providers available during recovery. After switching, use another verified transfer to fresh resources to move back. Never reopen the old copy for writes alongside the new one.

## Recovery and backups

Under **Account > Infrastructure**, check connectivity and usage, create a backup, export a recovery key after confirming the same Google owner or disconnect. The recovery export is a plaintext secret. Use a private offline destination and store the file separately from backups. If the Drive key is missing, sign in with the original Google account, expand **Recover with an offline key**, and select the exported file or paste its contents. Leave **Remember my workspace across devices** off to unlock only this session. To restore Google sign-in after moving between Google app projects or losing a Drive key, check **Remember** and confirm saving the verified key. Verk checks the owner and encrypted storage, creates only a missing key, and verifies it before saving the encrypted connection. A conflicting key is never replaced. If saving fails, keep the export and retry manual recovery. Losing every copy of the key makes encrypted credentials and backups unrecoverable.

Current installations use native version 2 encrypted archives. Verk uses PostgreSQL COPY, verifies SHA-256 digests and restores through the installed schema migrations. The wizard accepts local `verk-*.verkbackup` files in the backups folder for the current installation. For older archives or upgrades from schemas earlier than 9, install `pg_dump` and `pg_restore` on PATH, preferably the server's major version. Verk passes the password through a private pipe to the detached tool. Keep enough free space for a temporary plaintext custom dump and the encrypted archive. Use an encrypted local disk. An abrupt termination can leave a staging dump behind. The desktop updater and schema upgrades require successful backups. A first install starts empty. A future or altered schema is rejected.

Run `verk backup --output ./workspace.verkbackup` while the desktop is closed. Complete the one-time Google sign-in in the foreground CLI process. The archive includes the exported PostgreSQL snapshot and all ready objects, hashes and an authenticated manifest. Session rows are excluded. Verk verifies the archive before publishing it and refuses to overwrite an existing file. The default backup location is the backups folder under the Verk data directory.

### Recover a workspace

To restore a trusted archive, prepare a **new empty database and private bucket**. Set the following variables for the command process using your secret manager.

| Variable | Value |
| --- | --- |
| `VERK_RESTORE_DATABASE_URL` | Direct URL for the new empty database |
| `VERK_RESTORE_STORAGE` | JSON containing `bucket`, `endpoint`, `region`, `accessKey`, `secretKey` and boolean `pathStyle` |
| `CREDENTIAL_ENCRYPTION_KEY` | Original recovery key for this archive |

Run `verk restore ./workspace.verkbackup`. Verify the new installation using the original Google account and the new URLs before retiring the old services. A failed restore can leave objects or a schema on the new targets. Preserve the source and use fresh targets for a retry. The two stores cannot commit atomically. Do not run both copies as active installations because they share identity and queued work.

## Building Verk

Configure a Google OAuth **Desktop app** client, enable the Google Drive API, and enable the account for the project's consent screen. All builds accessing a workspace must use the same Google app. For development set `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` in the launching process. Release builds use `VERK_GOOGLE_DESKTOP_ID` and `VERK_GOOGLE_DESKTOP_SECRET` at compile time, supplied by the release workflow. Desktop OAuth client values ship inside the binary. Never supply a confidential web client or service-account private key.

The browser returns to `http://127.0.0.1:23817/api/setup/callback`. Rust handles the code exchange with PKCE, state and nonce checks. The requested scopes are `openid`, `email`, `profile` and `https://www.googleapis.com/auth/drive.appdata`. The Drive access token stays in the setup process. The existing key file contains an installation ID, key version and random workspace key. With explicit consent, a separate `verk-connection-<installation-id>.json` file stores a format version, installation ID, key version and AES-256-GCM ciphertext. Verk also recognizes the original `verk-connection.json` and updates it in place for its installation. Older clients cannot discover additional profiles. Upgrade every device before saving multiple workspaces. The encryption key is derived from the workspace secret with a separate HMAC-SHA256 context bound to the Google subject, installation and key version. Neither file contains session tokens, Google tokens or S3 keys. Rust handles the restored credentials without returning them to the UI.

Build the SPA and start the native host from the repository root with `bun --cwd ui build` and `cargo run -p verk-desktop`. Run either `verk login` or `verk serve` in the foreground. Open the single-use local link within two minutes. Keep the terminal open and sign out from Account or stop the process with Ctrl+C. Only one process can own port 23817. Use the desktop controls while it is running. For standalone maintenance commands, a trusted operator can explicitly supply both `VERK_DATABASE_URL` and `CREDENTIAL_ENCRYPTION_KEY` for an existing installation. The desktop and interactive server ignore these variables for sign-in.

## Testing

Use a **disposable** PostgreSQL database. The test helper accepts only `localhost` or `127.0.0.1` and the database name `verk_test`. Each test creates its own schema. Discard the test database after the run.

```sh
docker run --rm -d --name verk-test-pg -p 127.0.0.1:25437:5432 -e POSTGRES_USER=verk_test -e POSTGRES_PASSWORD=verk_test -e POSTGRES_DB=verk_test postgres:17-alpine
export VERK_TEST_DATABASE_URL='postgresql://verk_test:verk_test@127.0.0.1:25437/verk_test?sslmode=disable'
export RUST_TEST_THREADS=2
cargo test --workspace --exclude verk-desktop
bun --cwd ui build
(cd ui && bunx playwright test e2e/cloud-setup.spec.ts)
```

Playwright uses debug-only port 23819 with an isolated schema and memory object storage. Its setup journeys mock Google and the setup responses. For the separate portable recovery test, create two empty databases on the disposable server and run an isolated S3-compatible service at `127.0.0.1:25439` with private buckets `verk-test` and `verk-restore` and the fixture credentials below. Never use production resources.

```sh
docker exec verk-test-pg createdb -U verk_test verk_roundtrip
docker exec verk-test-pg createdb -U verk_test verk_roundtrip_copy
export VERK_TEST_CLOUD_URL='postgresql://verk_test:verk_test@127.0.0.1:25437/verk_roundtrip?sslmode=disable'
export VERK_RESTORE_DATABASE_URL='postgresql://verk_test:verk_test@127.0.0.1:25437/verk_roundtrip_copy?sslmode=disable'
export VERK_RESTORE_STORAGE='{"bucket":"verk-restore","endpoint":"http://127.0.0.1:25439","region":"us-east-1","accessKey":"verk_test","secretKey":"verk_test_only","pathStyle":true}'
export CREDENTIAL_ENCRYPTION_KEY=$(printf 'a%.0s' {1..64})
cargo test -p verk-services --lib two_devices_and_portable_restore -- --ignored
docker stop verk-test-pg
```

This test substitutes the Google identity and workspace key. The `cloud::profile` service tests use a disposable schema with local HTTP stand-ins for Drive and S3. Before release, use an actual desktop OAuth client, private test database and bucket to verify consent denial, opt-in, locked restart and sign-in from a second computer. Confirm the second device loads the same workspace and files. Test a changed password, removal, manual sign-in, wrong-account rejection and recovery from a missing key with the offline export.

### Provider transfer rehearsal

Start three **empty disposable** loopback PostgreSQL instances on ports 25435, 25436 and 25437, each with database, user and password `verk_test`. Use PostgreSQL 16, 17 and 18 respectively. Run `VERK_TRANSFER_FIXTURE=isolated cargo test -p verk-services --lib move_between_providers -- --ignored`. The test uses local HTTP fixtures for S3 operations and Google app data. It exercises cancellation, retry, storage rotation, database transfer, combined moves, staging an archive restore and recovering an interrupted switch. It also resets and deletes the migrated installation, checks that an existing-only connection fails and creates a fresh workspace with a new identity. It leaves the disposable databases populated. Discard those test instances afterward.
