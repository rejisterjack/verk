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
process arguments, and writes a mode-0600 JSON manifest containing the SHA-256 checksum.
Store both files in encrypted object storage outside the database project.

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

## Recovery drill

Run a quarterly drill: create a backup, restore it to a fresh Neon branch, run the
repository gates, verify login/search/issue mutation, record restore time and data-loss
window, then delete the temporary branch. Production recovery uses Neon's point-in-time
restore first; the logical archive is the fallback when the project itself is unavailable.
