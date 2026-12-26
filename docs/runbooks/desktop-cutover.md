# Desktop Cutover and Rollback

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
