# Desktop Cutover and Rollback

## GitHub Actions configuration

The installer build and promotion jobs use the `desktop-release` environment.
Restrict deployments to the `main` branch and require a release owner to review the workflow and commit before approving each deployment.

| Location | Names | Purpose |
| --- | --- | --- |
| Repository secrets | `VERK_GOOGLE_DESKTOP_ID`, `VERK_GOOGLE_DESKTOP_SECRET` | Production Google Desktop OAuth client embedded in the installer |
| Environment secrets | `TAURI_SIGNING_PUBLIC_KEY`, `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Tauri updater public key, encrypted private key and its password |
| Environment variables | `VERK_EVIDENCE_PUBLIC_KEY`, `VERK_EVIDENCE_RUN` | Independent verifier's Ed25519 SPKI public PEM and qualification run ID |

Keep an offline backup of the updater key and store its password separately.
Any approved job that receives both can sign updates. Review dependency and workflow changes before approval.
Keep the independent qualification private key outside this repository and its build and promotion jobs.

Build the candidate on `main` with `candidate_run` empty. Record the resolved version and build run ID.
Qualify the exact candidate bytes in a separate run following the [evidence requirements](../status/RELEASE_READINESS.md#qualification-package).
For promotion, select the same commit on `main`, set `candidate_run` to the build ID and supply its resolved `version`.
The qualification run ID belongs in `VERK_EVIDENCE_RUN`. Build, qualification and promotion each have their own run ID.

Tauri signatures cover the updater. Public distribution also requires
[macOS signing and notarization](macos-signing.md) and [Windows Authenticode](windows-signing.md).

## Preconditions

- `bun run release:check` passes on the exact release commit.
- All advertised installers are signed, checksummed, retained, and linked from immutable CI evidence.
- Fresh install, N-1 to N update, tampered-update rejection, rollback, deep-link, and uninstall evidence passes on every advertised package.
- Release, signing, support, and rollback owners are named in the protected release environment.

## Cutover

1. Freeze the candidate commit and create a matching semantic-version tag.
2. Run contract, migration, authorization, hardening, client, native, and package gates from a clean checkout.
3. Build and sign in the protected environment; do not publish directly from a developer machine.
4. Verify checksums, signatures, notarization, updater manifest URLs, and updater signatures.
5. Promote the draft release only after installer-smoke evidence references the exact artifacts.
6. Observe health, support reports, and update failures during the release window.

## Abort and Rollback

- Remove or replace `latest.json` first so no additional clients receive the candidate.
- Preserve all suspect artifacts and logs for investigation.
- Binary rollback and data restore are separate decisions. Never overwrite a live SQLite database.
- Stop the application, checkpoint and close SQLite, verify the immutable full-file backup, restore atomically, then start the compatible binary.
- If the migrated database is forward-compatible, prefer binary rollback without data rollback.
- Publish a corrected signed release rather than silently replacing immutable assets.

## Decision

The release owner records an explicit GO or NO-GO in `docs/status/RELEASE_READINESS.md`. Missing external signing or platform evidence is a NO-GO, not an accepted assumption.
