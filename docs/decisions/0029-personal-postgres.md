# 0029. Personal PostgreSQL workspaces

This decision supersedes the persistence and authentication portions of [ADR 0028](0028-rust-desktop-rewrite.md). See the [operating guide](../cloud.md).

## Decision

One installation belongs to one verified Google subject. All of its trusted devices use the same direct PostgreSQL 16+ database and a private S3 bucket. There is no hosted Verk intermediary. Keep the Tauri host, local HTTP API, authorization checks, CLI, MCP and GraphQL layers. The local server stays on loopback. Fresh installs have no sample data. Leave existing SQLite files in place.

PostgreSQL holds records and the encrypted storage configuration. Each object has a key and digest in the database. Google Drive app data holds a random installation key. With explicit consent, it also holds one encrypted default connection for this Google account, so a new device can discover the database after sign-in. The OS credential manager remembers the device profile.

## Consequences

PostgreSQL commits are authoritative. Devices receive empty change notifications and refetch through authenticated APIs. Reconnect and periodic refresh cover missed notifications. Revision checks protect concurrent edits. Workers claim leased jobs with row locks and skip locked work. At least one running device is required for scheduled work.

Users supply infrastructure, network access and compatible PostgreSQL client tools. Transactions cannot span S3 and PostgreSQL. Uploads are staged and verified, deletes are collected separately and a backup protects objects from collection while copying a consistent snapshot. Restore uses new destinations. Operators retain the old targets until the copy has been verified.

Saving a connection makes access to Verk’s Google Drive app data sufficient to recover the database credential. This trades separation of the key and encrypted connection for Google-only setup on a new device. Removing the connection preserves the installation key.

A direct database credential grants access outside Verk. This design is for computers under the same owner's control. Sharing credentials with unrelated users would require a different trust model.
