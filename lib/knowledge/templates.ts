import { normalizeMarkdown } from "@/lib/knowledge/markdown";

/**
 * Page templates. Templates only create editable defaults — a page created from one is
 * an ordinary draft with prefilled Markdown, never a locked structure.
 */

export type PageTemplate = {
  id: string;
  name: string;
  description: string;
  markdown: string;
};

const template = (
  id: string,
  name: string,
  description: string,
  markdown: string,
): PageTemplate => ({
  id,
  name,
  description,
  markdown: normalizeMarkdown(markdown),
});

export const PAGE_TEMPLATES: readonly PageTemplate[] = [
  template(
    "product-brief",
    "Product brief",
    "Problem, audience, goals, and success metrics",
    `# Brief: <name>

## Problem

What problem are we solving, and for whom?

## Evidence

- Customer ask:
- Data:

## Goals

1.
2.

## Non-goals

-

## Success metrics

| Metric | Target |
| ------ | ------ |
|        |        |

## Open questions

-
`,
  ),
  template(
    "feature-spec",
    "Feature spec",
    "Scope, behaviour, edge cases, and rollout",
    `# Feature spec: <name>

## Summary

One paragraph.

## Scope

- In:
- Out:

## Behaviour

### Happy path

1.

### Edge cases

-

## Rollout

Feature flag, staged release, rollback:

## Links

- Issue:
`,
  ),
  template(
    "rfc",
    "RFC",
    "Proposal with alternatives and a decision deadline",
    `# RFC: <title>

- Status: Draft
- Author:
- Deciders:
- Decide by:

## Context

## Proposal

## Alternatives

1.

## Risks

-

## Decision

TBD
`,
  ),
  template(
    "adr",
    "ADR",
    "Architecture decision record",
    `# ADR-NNN: <title>

- Status: Proposed
- Date: YYYY-MM-DD

## Context

## Decision

## Consequences

- Positive:
- Negative:
`,
  ),
  template(
    "runbook",
    "Runbook",
    "Operational steps for a service or incident",
    `# Runbook: <system>

## Overview

## Alerts

| Alert | Meaning | Action |
| ----- | ------- | ------ |
|       |         |        |

## Common tasks

### Deploy

### Rollback

### Scale

## Escalation

- Owner:
- Secondary:
`,
  ),
  template(
    "meeting-notes",
    "Meeting notes",
    "Agenda, notes, decisions, action items",
    `# <Meeting> — YYYY-MM-DD

## Attendees

-

## Agenda

1.

## Notes

-

## Decisions

- [ ] Decision 1 — rationale

## Action items

- [ ] @who — what — by when
`,
  ),
  template(
    "release-notes",
    "Release notes",
    "Shipped, fixed, known issues",
    `# Release <version> — YYYY-MM-DD

## Shipped

-

## Fixed

-

## Known issues

-
`,
  ),
  template(
    "agent-instructions",
    "Agent instructions",
    "Context and constraints for coding agents",
    `# Agent instructions: <area>

## What this covers

## Invariants

-

## Do not

-

## How to verify

1.

## Related pages

-
`,
  ),
];

export function findPageTemplate(
  id: string | null | undefined,
): PageTemplate | null {
  if (!id) return null;

  return PAGE_TEMPLATES.find((t) => t.id === id) ?? null;
}
