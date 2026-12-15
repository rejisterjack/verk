# ADR 0010 — New surfaces ship behind opt-in production flags

- **Status**: superseded by [ADR 0011](0011-staged-surfaces-ga-opt-out-flags.md) as to the opt-in rule; its reversibility reasoning still applies
- **Date**: 2026-12

## Context

Large staged surfaces — the knowledge workspace, project phases, the agent
context plane, public share links — land in a deployment that real teams
already use. A deploy must never silently turn on a surface a team has not
chosen, and backing a surface out must not require a migration.

## Decision

Each staged surface sits behind a `VERK_<FLAG>` (`lib/feature-flags.ts`):
`VERK_KNOWLEDGE_WORKSPACE`, `VERK_PHASES`, `VERK_AGENT_CONTEXT`,
`VERK_PUBLIC_SHARING` (and `VERK_COLLABORATION_URL`, which is on only when
set). Flags are **opt-in in production** (`=1`) and **opt-out in dev/test**
(`=0`), and they are read at request time — no migration is ever required to
back out. The per-workspace admin toggle for sharing still applies on top of
the deployment flag. The flag table lives in
[docs/knowledge-phases-agents.md](../knowledge-phases-agents.md).

## Consequences

- A deploy never changes what a team sees without an operator decision.
- Turning a surface off is one env change and a restart — the recovery story
  for a bad rollout.
- Dev and CI exercise the full product by default, so flag-gated code is never
  untested.
- Once a surface is GA, its flag is removable in a cleanup pass — until then,
  every new surface repeats this pattern.
