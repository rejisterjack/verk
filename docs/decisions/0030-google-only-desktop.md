# 0030. Google-only desktop sessions

This decision replaces device credential storage in [ADR 0029](0029-personal-postgres.md). See [setup and migration](../cloud.md).

## Decision

Use Google authorization for every fresh interactive process. Keep v1 Drive key and optional profile compatibility. Owner verification, the installation identity, PostgreSQL and private S3 remain authoritative. Never persist a local workspace password, workspace key or reusable desktop session. Closing to the tray leaves the process alive.

[Setup](../../crates/server/src/setup.rs) exchanges a one-use window code, holds the active services and rejects fresh setup after sign-out. [Cloud connection](../../crates/services/src/cloud.rs) binds the session digest to that database handle. Stale cookies and session bearer tokens cannot reopen the workspace. A scoped integration token can operate only while an owner has unlocked the process.

[Device work](../../crates/services/src/personal.rs) uses separate local encryption keys derived from the workspace key. Explicit import requires the old device key. Preserve original encrypted data. Pre-login drafts exist only in memory.

## Consequences

A fresh launch requires network access and the user’s Google account. A saved Drive profile allows connection without retyping the URLs. Access to both Drive files can reveal the database password and indirectly the storage credentials. Require informed opt-in and encourage independent recovery copies. An exported recovery file is sensitive. OS paging and crash dumps remain risks.

The foreground CLI follows the same interactive model. Explicit maintenance and disaster recovery inputs remain separate. Verify all three platforms before release using the [qualification checklist](../google-only-implementation-plan.md#acceptance-and-rollout).
