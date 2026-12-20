# ADR 0002 — The installed PWA is the only client

- **Status**: superseded by [ADR 0026](0026-installed-clients-beside-the-pwa.md); its one-implementation and web-first-offline reasoning still applies
- **Date**: 2026-10 (founding decision; recorded 2026-12)

## Context

A tracker is used on desktop and phone. The conventional answer is Electron +
native apps, which means separate build pipelines, store accounts, signing
certificates, and release channels — for a solo-maintained product.

## Decision

The installable Progressive Web App **is** the desktop and mobile client
(`components/pwa/`, Serwist service worker). There is no Electron, iOS, or
Android shell to build, sign, or publish. Offline support is designed for the
web: an IndexedDB cache and outbox (`lib/offline/`) rather than a native
database, and installed-app shortcuts plus share-to-Verk for the app-like
entry points.

## Consequences

- One release channel: a deploy reaches every installed client.
- No store accounts, certificates, or review cycles.
- Offline had to be built browser-first — which is where ADR 0009 comes from.
- Install friction (browser install prompt, iOS add-to-home-screen) is the
  trade-off; the docs walk users through it.
