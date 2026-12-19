# ADR 0024 — Linear-shaped URLs become the canonical ones

- **Status**: accepted
- **Date**: 2026-12

## Context

Linear-shaped URLs already resolve ([`lib/linear-urls.ts`](../../lib/linear-urls.ts)):
`/{workspace}/issue/ENG-123/slug`, `/{workspace}/team/ENG/board`, the project, cycle, inbox,
my-issues, initiative, document, view and settings routes all redirect (307) to the canonical
`/t/{teamSlug}/…` pages. But the address bar, the "Copy link" action and every link the app renders
still hand out `/t/…`. A transparent replacement has to give people the URLs they expect to see.

## Decision

- **In the last phase, the Linear-shaped routes become canonical.** The page implementations move
  under `app/[workspaceSlug]/…`: team pages keyed by team key (current or an alias), the issue page
  keyed by identifier and slug, projects and cycles in Linear's `name-slug-id` form.
- **`/t/{teamSlug}/…` answers 200 for one release, then 301** to the matching canonical URL, so
  bookmarks and old links keep working and search engines follow.
- **The tab mapping is fixed at the same time:** `/team/KEY/active` opens the Active tab and
  `/team/KEY/backlog` the Backlog tab, through `?tab=`, instead of the whole list and a status
  filter.
- Redirects never reveal a team: an unknown workspace or key, or a team the visitor is not in, is a
  404, as it is today.

## Consequences

- Links copied after the switch look like Linear's; links copied before keep working forever.
- The move touches every page under `app/t/`, so it is scheduled after the navigation and settings
  work, and it lands behind the parity journeys in [linear-replacement-plan.md](../linear-replacement-plan.md).
- `TeamKeyAlias` already keeps a renamed key resolving; the canonical routes rely on it.
