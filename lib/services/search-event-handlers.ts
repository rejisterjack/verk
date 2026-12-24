import type { DomainEvent } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { registerEventHandlers } from "@/lib/services/event-handlers";
import {
  indexSearchDocument,
  removeSearchDocument,
} from "@/lib/services/search-index";

/**
 * Search stays fresh by riding the domain events: every mutation already records a
 * versioned fact, and this consumer turns it into an index write within the same
 * request lifecycle — comfortably inside the five-second freshness target. Handlers are
 * isolated by the dispatcher and the indexer queues a durable repair on failure, so a
 * search problem can never touch the mutation that produced the event.
 */

type IssueSnapshot = {
  id: string;
  number?: number;
  title: string;
  description?: string;
  visibility?: string;
  archivedAt?: Date | null;
  projectId?: string | null;
  creatorId?: string;
  assigneeId?: string | null;
};

type IssueUpdatedSnapshot = { after: IssueSnapshot | null };

/** The fields the index needs, re-read when an event snapshot is thin. */
async function issueDoc(event: DomainEvent, issue: IssueSnapshot) {
  const full =
    issue.number !== undefined &&
    issue.creatorId !== undefined &&
    issue.visibility !== undefined
      ? issue
      : await prisma.issue.findUnique({ where: { id: issue.id } });

  if (!full) return;
  await indexSearchDocument({
    teamId: event.teamId,
    kind: "issue",
    resourceId: full.id,
    issueId: full.id,
    issueNumber: full.number,
    projectId: full.projectId,
    creatorId: full.creatorId,
    assigneeId: full.assigneeId,
    isRestricted: full.visibility === "RESTRICTED",
    title: full.title,
    body: full.description,
    archivedAt: full.archivedAt,
  });
}

registerEventHandlers(
  "issue.created",
  [
    {
      name: "search-index",
      run: async ({ event, snapshot }) => {
        const { issue } = (snapshot ?? {}) as { issue?: IssueSnapshot };

        if (issue) await issueDoc(event, issue);
      },
    },
  ],
  { before: "automations" },
);

registerEventHandlers(
  "issue.updated",
  [
    {
      name: "search-index",
      run: async ({ event, snapshot }) => {
        const { after } = (snapshot ?? {}) as IssueUpdatedSnapshot;

        if (after) await issueDoc(event, after);
      },
    },
  ],
  { before: "automations" },
);

for (const type of ["issue.archived", "issue.restored", "issue.transferred_in"] as const) {
  registerEventHandlers(type, [
    {
      name: "search-index",
      run: async ({ event, snapshot }) => {
        const { issue } = (snapshot ?? {}) as { issue?: IssueSnapshot };

        if (issue) await issueDoc(event, issue);
      },
    },
  ]);
}

registerEventHandlers("issue.deleted", [
  {
    name: "search-index",
    run: async ({ event }) => {
      if (!event.resourceId) return;
      await removeSearchDocument(event.teamId, "issue", event.resourceId);
      // The issue's comments leave with it.
      await prisma.searchDocument
        .deleteMany({
          where: { teamId: event.teamId, issueId: event.resourceId },
        })
        .catch(() => undefined);
    },
  },
]);

type CommentPayload = { issueId?: string; body?: string };
type CommentSnapshot = { comment?: { id: string } };

registerEventHandlers("comment.deleted", [
  {
    name: "search-index",
    run: async ({ event }) => {
      for (const id of (event.payload as { ids: string[] }).ids)
        await removeSearchDocument(event.teamId, "comment", id);
    },
  },
]);

for (const type of ["comment.created", "comment.updated"])
  registerEventHandlers(
    type,
    [
      {
        name: "search-index",
        run: async ({ event, snapshot }) => {
          const { comment } = (snapshot ?? {}) as CommentSnapshot;
          const { issueId, body } = (event.payload ?? {}) as CommentPayload;

          if (!comment || !issueId) return;
          const issue = await prisma.issue.findUnique({
            where: { id: issueId },
          });

          if (!issue) return;
          await indexSearchDocument({
            teamId: event.teamId,
            kind: "comment",
            resourceId: comment.id,
            issueId: issue.id,
            issueNumber: issue.number,
            projectId: issue.projectId,
            creatorId: issue.creatorId,
            assigneeId: issue.assigneeId,
            isRestricted: issue.visibility === "RESTRICTED",
            // The comment row presents as its issue: title for display, body for the text.
            title: issue.title,
            body: body ?? "",
            archivedAt: issue.archivedAt,
          });
        },
      },
    ],
    { before: "automations" },
  );

/** Planning resources carry thin payloads; one indexed read keeps their docs complete. */
async function reindexResource(
  event: DomainEvent,
  kind: "project" | "initiative" | "cycle" | "release",
) {
  const id = event.resourceId;

  if (!id) return;

  if (kind === "project") {
    const row = await prisma.project.findUnique({
      where: { id },
      select: { id: true, name: true, summary: true },
    });

    if (row)
      await indexSearchDocument({
        teamId: event.teamId,
        kind,
        resourceId: row.id,
        projectId: row.id,
        title: row.name,
        body: row.summary,
      });

    return;
  }
  if (kind === "initiative") {
    const row = await prisma.initiative.findUnique({
      where: { id },
      select: { id: true, name: true },
    });

    if (row)
      await indexSearchDocument({
        teamId: event.teamId,
        kind,
        resourceId: row.id,
        title: row.name,
      });

    return;
  }
  if (kind === "cycle") {
    const row = await prisma.cycle.findUnique({
      where: { id },
      select: { id: true, name: true, startDate: true, endDate: true },
    });

    if (row)
      await indexSearchDocument({
        teamId: event.teamId,
        kind,
        resourceId: row.id,
        title: row.name,
        body: `${row.startDate.toISOString().slice(0, 10)} → ${row.endDate.toISOString().slice(0, 10)}`,
      });

    return;
  }
  const row = await prisma.release.findUnique({
    where: { id },
    select: { id: true, name: true, targetDate: true },
  });

  if (row)
    await indexSearchDocument({
      teamId: event.teamId,
      kind,
      resourceId: row.id,
      title: row.name,
      body: row.targetDate
        ? `Target ${row.targetDate.toISOString().slice(0, 10)}`
        : "",
    });
}

for (const [type, kind] of [
  ["project.created", "project"],
  ["project.updated", "project"],
  ["initiative.created", "initiative"],
  ["initiative.updated", "initiative"],
  ["cycle.created", "cycle"],
  ["cycle.updated", "cycle"],
  ["release.created", "release"],
  ["release.updated", "release"],
] as const) {
  registerEventHandlers(type, [
    {
      name: "search-index",
      run: async ({ event }) => reindexResource(event, kind),
    },
  ]);
}

for (const [type, kind] of [
  ["project.deleted", "project"],
  ["initiative.deleted", "initiative"],
  ["cycle.deleted", "cycle"],
  ["release.deleted", "release"],
] as const) {
  registerEventHandlers(type, [
    {
      name: "search-index",
      run: async ({ event }) => {
        if (event.resourceId)
          await removeSearchDocument(event.teamId, kind, event.resourceId);
      },
    },
  ]);
}
