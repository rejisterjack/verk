# Backup and restore

Neon point-in-time restore is the primary production recovery mechanism. A logical
backup is the portable second layer and is also the way to test restores outside the
production project.

## Create a logical backup

Install PostgreSQL client tools, set `DIRECT_URL` to the direct (not pooled) database
URL, then run:

```sh
bun run db:backup -- --output backups/verk.dump
```

The command uses PostgreSQL's custom archive format, never puts the database URL in the
process arguments, and writes a mode-0600 JSON manifest. Store both files in encrypted object
storage outside the database project.

### What the manifest holds

The manifest (version 2) describes the backup well enough for a restored target to be read back
against it:

| Field | What it is |
| --- | --- |
| `sha256`, `bytes` | The dump's digest and size |
| `migration` | The newest migration applied when the backup was taken |
| `counts` | Rows by table: workspaces, teams, users, issues, comments, projects, cycles, documents, attachments, source mappings, import runs, checkpoints, manifests, reconciliation items and deferred edges |
| `objects` | Every storage key the database pointed at: how many, a digest of the list, and the keys |
| `deployment` | The release, commit and configuration digest that served, with no secret in it |
| `secretReferences` | Which secrets the deployment needed, by name only, and the key versions of stored credentials |

No row and no secret value is written to it. The facts are read with `psql`; where it is not
available the dump is still taken and the manifest says what it could not read. The backup is
also recorded in the database (`BackupRecord`) when the table exists: the daily maintenance
warns (`backup.stale`) when no backup has been recorded for two days.

## Verify and restore

Always restore into an empty, disposable database first. The restore command checks the
manifest, asks for the exact target database name, validates the archive with
`pg_restore --list`, and only then uses `--clean --if-exists`:

```sh
DIRECT_URL='postgresql://…/verk_restore_test' \
  bun run db:restore -- \
  --input backups/verk.dump \
  --confirm-database verk_restore_test
```

After restore, run `bunx prisma migrate status`, `bunx prisma validate`, the smoke test,
and compare row counts for `Workspace`, `Team`, `Issue`, `DomainEvent`, and
`AnalyticsSnapshot`. Never point the test command at production.

### Read the restored target back against the manifest

With the restored target serving and **before anything writes to it**, a workspace admin sends
the manifest to it:

```sh
curl -X POST \
  -H "Content-Type: application/json" \
  --data-binary @backups/verk.dump.json \
  http://localhost:23817/api/workspaces/<workspaceId>/backups/verify
```

The route changes nothing. It answers `ok` or a list of problems:

- a table whose rows differ from the backup's count;
- a schema older than the backup's (a newer one is fine: migrations are additive);
- stored objects the database points at that are not in storage. Add `?storage=0` to skip this
  when the target has no object storage of its own;
- secrets the backup needed that this deployment has not been given.

Restore the objects too before a restore counts as complete: the manifest's `objects.keys` is
the list every one of them must be in the target's bucket.

### Schedule, retention and holds

Take a scheduled backup from the host's scheduler (cron, systemd timer) with
`--scheduled`, and remove old ones with
`bun run db:backup -- --prune backups --keep-days 30`.

Inside the app, the daily maintenance runs a retention sweep:

- finished import runs that nothing refers to any more, after 180 days (a run with a
  checkpoint, a manifest, a parked edge or a reconciliation item is kept whatever its age);
- deployment revisions after 180 days, the newest twenty always kept;
- backup records after 730 days.

A workspace admin can keep a class longer or shorter from its controls (`retention`), and can
set a **recovery hold** (`recoveryHoldUntil`) from **Settings → System health**: while it stands,
no sweep touches the workspace, so a rehearsal, a cutover or a rollback finds everything where
it was.

## Recovery drill

Run a quarterly drill: create a backup, restore it to a fresh Neon branch, run the
repository gates, verify login/search/issue mutation, record restore time and data-loss
window, then delete the temporary branch. Production recovery uses Neon's point-in-time
restore first; the logical archive is the fallback when the project itself is unavailable.
