# ADR 0011 — Staged surfaces are GA; their flags become opt-out

- **Status**: accepted
- **Date**: 2026-12

## Context

ADR 0010 shipped the knowledge workspace, project phases, the agent context plane and
public share links behind flags that were opt-in in production, so a deploy could never
turn on a surface a team had not chosen. Each surface has since been hardened through its
closure passes, and the product is presented as complete: a default deployment that hides
four of its largest surfaces is not the product the README describes. No release before
this one was tagged, so no existing team was promised the opt-in behaviour.

## Decision

The four `VERK_<FLAG>` switches stay, but they are **opt-out in every environment**
([`lib/feature-flags.ts`](../../lib/feature-flags.ts)): on unless set to `0`. They are now
kill switches — the recovery path for a bad rollout — rather than rollout gates. ADR 0010
is superseded in that one respect; its reasoning about reversibility still holds.

A switched-off surface now disappears whole, so the flag means one thing everywhere:

- its pages, as before;
- its REST routes: [`proxy.ts`](../../proxy.ts) answers 404 under `.../knowledge/`;
- its MCP tools and resources: not registered, so absent from `tools/list`;
- its GraphQL fields: they answer `NOT_FOUND`.

`VERK_COLLABORATION_URL` is unchanged — on only when set.

## Consequences

- A fresh deploy shows the complete product; there is nothing to switch on.
- Turning a surface off is still one environment change — now `=0` — and takes effect on
  the next request, with no migration and no rollback.
- Self-hosters who prefer the old posture set the flags to `0` themselves.
- The flags can be removed in a later cleanup pass once no operator relies on them.

## References

- Supersedes the opt-in rule of [ADR 0010](0010-staged-rollout-flags.md).
- The flag table: [docs/knowledge-phases-agents.md](../knowledge-phases-agents.md).
