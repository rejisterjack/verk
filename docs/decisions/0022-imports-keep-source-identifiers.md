# ADR 0022 — Imports keep the source's identifiers, creators and dates

- **Status**: accepted
- **Date**: 2026-12

## Context

The Linear importer created every row through `createIssue`. That path is right for new work and
wrong for replayed history: it assigns the next number from the team's counter, so `ENG-123` in
Linear became `ENG-<next>` here and every old link, branch name and mention pointed at the wrong
issue; it stamps `createdAt` with the import time and the importer as the creator, so age, SLA and
cycle history were wrong; and it runs triage rules, estimate checks, notifications, a domain event
and automations for each row. The relation map also knew `blocks`, `related` and `duplicate` only,
so Linear's `blockedBy` relations were dropped without a word.

## Decision

- **A separate write path for imports.** [`createImportedIssue`](../../lib/services/import-write.ts)
  writes what it is given: the number, the creator, `createdAt`/`updatedAt` and the lifecycle dates.
  It records nothing: no triage rule, estimate check, notification, event or automation. The
  creator is subscribed, as the creator of a new issue is.
- **The counter moves past the import.** After each row, `Team.issueCounter` is raised to at least
  the imported number plus one (`GREATEST`), so the next new issue cannot collide.
- **Numbers are kept only where they are unambiguous.** A row keeps its number when its identifier
  carries one of the team's keys, current or former ([`lib/team-key.ts`](../../lib/team-key.ts)).
  When the team already uses that number the write is refused (409) and the importer gives the
  issue the next free number and says so in its report; an identifier from another team's key is
  imported under a new number.
- **The source's own facts come along.** The Linear API import
  ([`lib/import/linear-pages.ts`](../../lib/import/linear-pages.ts)) now asks for `createdAt`,
  `updatedAt`, `startedAt`, `completedAt`, `canceledAt`, the creator's email and the state's type.
  The creator is the source's when they are a member, else the importer. An issue is put in triage
  only when its Linear state was the Triage state; a finished issue with no recorded dates is
  stamped at its creation time, as a new issue created finished would be.
- **Relations:** `blockedBy` maps to `BLOCKED_BY`. Linear's `similar` is a suggestion, not a
  relation; it is counted and not kept. Any other type Verk cannot keep is reported, never skipped
  silently.
- **Runs are recorded.** `ImportRun` and `ImportMapping` ([`prisma/schema.prisma`](../../prisma/schema.prisma))
  hold a run's stage, cursor, counts and report, and map every source record to the row it became,
  so the job-based, resumable import can re-run as a no-op and can rewrite old links.

## Consequences

- Old `KEY-n` links, branch names and commit mentions open the same issue after a migration.
- Imported issues raise no events: webhooks and automations do not fire for history. The run emits
  one `import.completed` event when the job-based import lands.
- Numbers are only preservable in a team that does not already use them; the dry run of the
  job-based import will require a fresh team and say why.
- Archived issues arrive archived, where they stay until somebody deletes them: the 30-day
  recovery window is for deleted issues only, so no maintenance run can purge imported history.
- [`tests/unit/import-write.test.ts`](../../tests/unit/import-write.test.ts) and
  [`tests/unit/linear-import-service.test.ts`](../../tests/unit/linear-import-service.test.ts) hold
  these rules.
