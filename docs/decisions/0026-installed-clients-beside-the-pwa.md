# ADR 0026 — Installed clients ship beside the PWA

- **Status**: accepted — superseded by [0028](0028-rust-desktop-rewrite.md) as to what an installed client is
- **Date**: 2026-12
- **Supersedes**: [ADR 0002](0002-pwa-only-no-native-shells.md)

## Context

ADR 0002 made the installable PWA the only desktop and mobile client, to avoid
build pipelines, store accounts and signing certificates. The
[master plan](../linear-master-plan.md) now targets full replacement, and two
of its requirements cannot be met from a browser tab: native notifications and
deep links that survive process death, and file handling that feels like a
real app. A team replacing an installed client expects an installed client.

What ADR 0002 got right stays true: one domain implementation, offline designed
for the web first ([ADR 0009](0009-offline-outbox-supersession.md)), no
second business logic.

## Decision

- **The PWA remains a first-class client** and the default. Nothing about it
  changes.
- **Installed hosts are added around the same application:** Tauri for Windows,
  macOS and Linux; Capacitor for iOS and Android. A host loads the Verk web
  application from a trusted origin and adds only a narrow native bridge —
  notifications, deep links, file picking, secure session storage.
- **One contract for every host** (`D40` in the
  [remaining-work plan](../linear-remaining-development.md)): server selection,
  authenticated handoff, app links, background work, offline storage, version
  negotiation and logout cleanup. A capability a platform lacks degrades
  explicitly; it is never simulated.
- **Offline stays the web outbox.** Hosts share the IndexedDB cache and outbox
  rather than a native database, so queued writes behave identically on every
  client. Multiple desktop windows must not dispatch one write twice.
- **Signing and public distribution are gated** on platform accounts,
  certificates and approval (row 10.26). The host, packaging and signing code
  exist before any distribution is attempted, and nothing is distributed until
  it has been qualified on real devices.

## Consequences

- Build pipelines, signing certificates and release channels come back — the
  cost ADR 0002 avoided. They are confined to the host packages (`D41`,
  `D42`) and are optional: a deployment that wants only the PWA never builds
  them.
- The PWA's offline guarantees become a contract that native hosts must keep,
  which is a stronger constraint on `lib/offline/` than before.
- Until the hosts exist, product behaviour is unchanged: this decision changes
  what is in scope, not what a user can install today.
- ADR 0001 and [ADR 0014](0014-optional-container-packaging.md) are unaffected
  — they govern where the server runs, not which clients exist.