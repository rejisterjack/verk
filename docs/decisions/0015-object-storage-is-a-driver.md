# ADR 0015 — Object storage is a driver, not a vendor

- **Status**: accepted for the old application — superseded by [0028](0028-rust-desktop-rewrite.md) as to file storage
- **Date**: 2026-12

## Context

Attachments, knowledge-page images and large exports lived on Vercel Blob,
reached through `@vercel/blob` from three services, with public URLs stored in
the database. A container stack has no Vercel: it needs an S3-compatible store
(RustFS in [the compose stack](../../compose.yaml)), and public URLs were never
the right default for a private tracker.

## Decision

Every byte that is not a row goes through one module,
[`lib/object-storage`](../../lib/object-storage/index.ts), with two drivers
behind it:

- **S3-compatible** (`S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`;
  optional `S3_REGION`, `S3_BUCKET`): any store that speaks AWS Signature
  Version 4 with path-style addressing — RustFS, MinIO, Ceph, Garage. The
  client is [`s3-signature.ts`](../../lib/object-storage/s3-signature.ts) and
  [`s3.ts`](../../lib/object-storage/s3.ts): `node:crypto` and `fetch`, no SDK.
  Its known-answer test is the vector AWS publishes.
- **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`), unchanged.

Any `S3_*` variable selects the S3 driver; a half-configured one fails loudly
instead of falling back to Blob.

With S3, files are private. The database keeps the app's own URL,
`/api/files/<key>`. Attachments are served by
[`app/api/files/[...key]`](../../app/api/files/[...key]/route.ts) after
authentication (session or team API key), team membership and `canSeeIssue`;
document assets and exports are streamed by the routes that already authorized
them. Nothing in a bucket is world-readable, and no bucket policy is needed.
With Blob, the public URLs stay what they were.

## Consequences

- The container stack takes its storage from RustFS and nothing else;
  [`scripts/storage-init.mts`](../../scripts/storage-init.mts) creates the
  bucket when the stack starts.
- Attachments on S3 are no longer reachable by knowing a URL: a signed-out
  request answers 401, and a caller who cannot see the issue gets the same 404
  as for a file that does not exist.
- A new place to store something has one door. Importing `@vercel/blob` in a
  service, or assembling a storage URL by hand, is the thing to avoid.
- Rows written with Blob URLs keep working after a move to S3: deletion follows
  the shape of the stored URL.