import type { DomainEvent } from "@/lib/generated/prisma/client";
import type { IssueChange } from "@/lib/automations";

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import {
  type EventContext,
  registerEventHandlers,
} from "@/lib/services/event-handlers";
import { updatedFromOf } from "@/lib/webhook-envelope";

/**
 * Consumers of issue and comment facts. Services only record the fact; what reacts to it
 * (webhooks, inbox, Slack, activity, automations) is decided here, in this order, so a
 * new consumer never means editing the mutation that produced the event.
 *
 * Each handler is isolated by the dispatcher, so the order below is the only coupling: a
 * failed handler is logged with its event id and skipped. Automations run last on purpose:
 * they write straight to the issue and must never re-trigger themselves.
 */

/** The scalar shape handlers read from an issue; rows fetched with includes fit it too. */
type IssueRow = {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  estimate: string;
  assigneeId: string | null;
  projectId: string | null;
  cycleId: string | null;
  parentId: string | null;
  dueDate: Date | null;
};

type TeamRow = {
  slug: string;
  id: string;
  name: string;
  triageEnabled: boolean;
  triageAutoApply: boolean | null;
  triageOwnerId: string | null;
  triageRotation: unknown;
  timezone:string;
  slackChannelId: string | null;
  slackWebhookUrl: string | null;
};

type IssueCreatedSnapshot = { issue: IssueRow };
type IssueUpdatedSnapshot = {
  before: IssueRow;
  after: IssueRow | null;
  changes: Record<string, unknown>;
};
type IssueSnapshot = { issue: IssueRow | null };
type CommentSnapshot = { comment: unknown; issueTitle: string };
type ParentChangedPayload = { parentId: string | null };
type ParentChangedSnapshot = { previousParentId: string | null };
type LabeledPayload = { added: string[]; before: string; after: string };
type AttachmentPayload = { issueId: string; name: string };
type CommentPayload = { issueId: string; body: string };

const ACTIVITY_FIELDS = [
  "title",
  "description",
  "status",
  "priority",
  "estimate",
  "dueDate",
  "assigneeId",
  "cycleId",
  "projectId",
  "parentId",
] as const;

function snapshot<T>(value: unknown): T {
  return (value ?? {}) as T;
}

function payload<T>(event: DomainEvent): T {
  return (event.payload ?? {}) as T;
}

function asText(value: unknown) {
  if (value == null || value === "") return "";
  if (value instanceof Date) return value.toISOString();

  return String(value);
}

/** Automations, activity and notifications are attributed to a person; system events skip them. */
function actorId(event: DomainEvent): string | undefined {
  return event.actorId ?? undefined;
}

/** The team row for this event, read once per dispatch and shared by its handlers. */
async function teamFor(context: EventContext): Promise<TeamRow | null> {
  if (!context.cache.has("team")) {
    context.cache.set(
      "team",
      await prisma.team.findUnique({ where: { id: context.event.teamId } }),
    );
  }

  return (context.cache.get("team") ?? null) as TeamRow | null;
}

async function dispatchWebhooks(
  type: string,
  event: DomainEvent,
  body: unknown,
  extra?: { updatedFrom?: Record<string, unknown> | null },
) {
  const { dispatchWebhooks: dispatch } =
    await import("@/lib/services/webhooks");

  await dispatch(event.teamId, type, body, {
    ...extra,
    actorId: event.actorId,
  });
}

async function recordActivity(
  issueId: string,
  actor: string,
  field: string,
  fromValue: string,
  toValue: string,
) {
  const { recordActivity: record } = await import("@/lib/services/surface");

  await record(issueId, actor, field, fromValue, toValue);
}

async function notifySlack(team: TeamRow | null, text: string) {
  const { notifyTeamSlack } = await import("@/lib/services/surface");

  await notifyTeamSlack(team, text);
}

async function runAutomationsFor(
  event: DomainEvent,
  change: IssueChange | "created",
) {
  const actor = actorId(event);

  if (!actor || !event.resourceId) return { automationsRan: 0 };
  const { runAutomations } = await import("@/lib/services/automations");

  return {
    // The event id makes a rule run once per event, however many times it is delivered.
    automationsRan: await runAutomations(
      event.teamId,
      event.resourceId,
      change,
      actor,
      0,
      { eventId: event.id },
    ),
  };
}

registerEventHandlers("issue.created", [
  {
    name: "webhooks",
    run: async ({ event, snapshot: raw }) => {
      const { issue } = snapshot<IssueCreatedSnapshot>(raw);

      await dispatchWebhooks("issue.created", event, issue);
    },
  },
  {
    name: "triage",
    run: async (context) => {
      const { issue } = snapshot<IssueCreatedSnapshot>(context.snapshot);
      const team = await teamFor(context);

      if (!team?.triageAutoApply || team.triageEnabled === false) return;
      const { suggestTriage } = await import("@/lib/ai");
      const labels = await prisma.label.findMany({
        where: { teamId: context.event.teamId },
        select: { id: true, name: true },
      });
      const suggestion = await suggestTriage(
        issue.title,
        issue.description,
        labels.map((label) => label.name),
      );

      if (suggestion.source !== "ai") return;
      await prisma.issue.update({
        where: { id: issue.id },
        data: { priority: suggestion.priority },
      });
      const chosen = labels.filter((label) =>
        suggestion.labels.includes(label.name),
      );

      if (chosen.length) {
        await prisma.issueLabel.createMany({
          data: chosen.map((label) => ({
            issueId: issue.id,
            labelId: label.id,
          })),
          skipDuplicates: true,
        });
      }
    },
  },
  {
    name: "triage-owner",
    run: async (context) => {
      const { issue } = snapshot<IssueCreatedSnapshot>(context.snapshot);
      const team = await teamFor(context);

      if (issue.assigneeId || !team?.triageEnabled) return;
      const {dutyOwner} = await import("./triage-queue");
      const {discussionScope} = await import("./guest-scope");
      const recipient = await dutyOwner(team,context.event.createdAt);
      if (!recipient || recipient === context.event.actorId) return;
      const queued = await prisma.issue.count({where:{
        ...(await discussionScope(team.id,recipient)),id:issue.id,triageAt:{lte:new Date()},archivedAt:null,
      }});
      if (!queued) return;
      const { emailInboxNotices, filterUnmuted } =
        await import("@/lib/services/notifications");
      const [owner] = await filterUnmuted([recipient], "ASSIGNED");

      if (!owner) return;
      await prisma.notification.create({
        data: {
          userId: owner,
          teamId: context.event.teamId,
          issueId: issue.id,
          type: "ASSIGNED",
          title: `Triage: ${issue.title}`,
        },
      });
      await emailInboxNotices({
        userIds: [owner],
        type: "ASSIGNED",
        title: `Triage: ${issue.title}`,
        issueId: issue.id,
      });
    },
  },
  {
    name: "slack",
    run: async (context) => {
      const { issue } = snapshot<IssueCreatedSnapshot>(context.snapshot);

      await notifySlack(await teamFor(context), `Created: ${issue.title}`);
    },
  },
  {
    name: "assignee-email",
    run: async ({ event, snapshot: raw }) => {
      const { issue } = snapshot<IssueCreatedSnapshot>(raw);

      if (!issue.assigneeId || issue.assigneeId === event.actorId) return;
      const { emailInboxNotices } =
        await import("@/lib/services/notifications");

      await emailInboxNotices({
        userIds: [issue.assigneeId],
        type: "ASSIGNED",
        title: `Assigned: ${issue.title}`,
        issueId: issue.id,
      });
    },
  },
  {
    name: "activity",
    run: async ({ event, snapshot: raw }) => {
      const { issue } = snapshot<IssueCreatedSnapshot>(raw);
      const actor = actorId(event);

      if (!actor) return;
      await recordActivity(issue.id, actor, "created", "", issue.title);
    },
  },
  {
    name: "automations",
    run: async ({ event }) => runAutomationsFor(event, "created"),
  },
]);

registerEventHandlers("issue.updated", [
  {
    name: "assignee-notification",
    run: async ({ event, snapshot: raw }) => {
      const { before, after, changes } = snapshot<IssueUpdatedSnapshot>(raw);
      const actor = actorId(event);

      if (!after || !event.resourceId || !after.assigneeId) return;
      if (!changes.assigneeId || changes.assigneeId === before.assigneeId)
        return;
      const { notifyIssueSubscribers } =
        await import("@/lib/services/notifications");

      await notifyIssueSubscribers({
        teamId: event.teamId,
        issueId: event.resourceId,
        actorId: actor,
        recipientId:after.assigneeId,
        eventId:event.id,
        type: "ASSIGNED",
        title: `Assigned: ${after.title}`,
      });
    },
  },
  {
    name: "status-notification",
    run: async ({ event, snapshot: raw }) => {
      const { before, after, changes } = snapshot<IssueUpdatedSnapshot>(raw);
      const actor = actorId(event);

      // A team rule closing an issue has no actor, and still tells the subscribers.
      if (!after || !event.resourceId) return;
      if (!changes.status || changes.status === before.status) return;
      const { notifyIssueSubscribers } =
        await import("@/lib/services/notifications");

      await notifyIssueSubscribers({
        teamId: event.teamId,
        issueId: event.resourceId,
        actorId: actor ?? null,
        eventId:event.id,
        type: "STATUS_CHANGED",
        title: `Status changed: ${after.title}`,
      });
    },
  },
  {
    name: "activity",
    run: async ({ event, snapshot: raw }) => {
      const { before, changes } = snapshot<IssueUpdatedSnapshot>(raw);
      const actor = actorId(event);

      if (!actor || !event.resourceId) return;
      const previous = before as unknown as Record<string, unknown>;

      for (const field of ACTIVITY_FIELDS) {
        if (
          changes[field] !== undefined &&
          asText(changes[field]) !== asText(previous[field])
        ) {
          await recordActivity(
            event.resourceId,
            actor,
            field,
            asText(previous[field]),
            asText(changes[field]),
          );
        }
      }
    },
  },
  {
    name: "slack-assigned",
    run: async (context) => {
      const { before, after, changes } = snapshot<IssueUpdatedSnapshot>(
        context.snapshot,
      );

      if (!after) return;
      if (!changes.assigneeId || changes.assigneeId === before.assigneeId)
        return;
      await notifySlack(await teamFor(context), `Assigned: ${after.title}`);
    },
  },
  {
    name: "slack-status",
    run: async (context) => {
      const { before, after, changes } = snapshot<IssueUpdatedSnapshot>(
        context.snapshot,
      );

      if (!after) return;
      if (!changes.status || changes.status === before.status) return;
      await notifySlack(
        await teamFor(context),
        `Status ${before.status} → ${changes.status}: ${after.title}`,
      );
    },
  },
  {
    name: "github-pr-comment",
    run: async ({ event, snapshot: raw }) => {
      const { before, changes } = snapshot<IssueUpdatedSnapshot>(raw);

      if (!event.resourceId) return;
      if (!changes.status || changes.status === before.status) return;

      try {
        const { commentOnLinkedPullRequest } = await import("@/lib/github");

        await commentOnLinkedPullRequest(
          event.resourceId,
          String(changes.status),
        );
      } catch (error) {
        logger.error(
          "github.pr_comment_failed",
          { issueId: event.resourceId },
          error,
        );
      }
    },
  },
  {
    name: "webhooks",
    run: async ({ event, snapshot: raw }) => {
      const { before, after, changes } = snapshot<IssueUpdatedSnapshot>(raw);

      if (after) {
        await dispatchWebhooks("issue.updated", event, after, {
          updatedFrom: updatedFromOf(before, changes),
        });
      }
    },
  },
  {
    name: "automations",
    run: async ({ event, snapshot: raw }) => {
      const { before, after, changes } = snapshot<IssueUpdatedSnapshot>(raw);

      if (!after) return { automationsRan: 0 };

      return runAutomationsFor(event, {
        statusChanged: Boolean(
          changes.status && changes.status !== before.status,
        ),
        priorityChanged: Boolean(
          changes.priority && changes.priority !== before.priority,
        ),
        assigneeChanged: Boolean(
          changes.assigneeId && changes.assigneeId !== before.assigneeId,
        ),
        dueChanged: Boolean(
          changes.dueDate !== undefined &&
          String(changes.dueDate ?? "") !== String(before.dueDate ?? ""),
        ),
        cycleChanged: Boolean(
          changes.cycleId !== undefined && changes.cycleId !== before.cycleId,
        ),
      });
    },
  },
]);

registerEventHandlers("issue.deleted", [
  {
    name: "webhooks",
    run: async ({ event }) => {
      await dispatchWebhooks("issue.deleted", event, {
        id: event.resourceId,
      });
    },
  },
]);

for (const type of ["issue.archived", "issue.restored"] as const) {
  const archived = type === "issue.archived";

  registerEventHandlers(type, [
    {
      name: "activity",
      run: async ({ event }) => {
        const actor = actorId(event);

        if (!actor || !event.resourceId) return;
        await recordActivity(
          event.resourceId,
          actor,
          "archived",
          archived ? "" : "archived",
          archived ? "archived" : "",
        );
      },
    },
    {
      name: "webhooks",
      run: async ({ event, snapshot: raw }) => {
        const { issue } = snapshot<IssueSnapshot>(raw);

        await dispatchWebhooks(type, event, issue);
      },
    },
  ]);
}
for(const type of ["projectUpdate.created","initiativeUpdate.created","projectUpdate.updated","initiativeUpdate.updated"]){
 registerEventHandlers(type,[{name:"planning-subscribers",run:async({event})=>{
 const {distributeUpdate}=await import("./planning-subscriptions");
 await distributeUpdate(event)
 }}])
}
for (const type of [
  "release.created",
  "release.updated",
  "release.deleted",
  "releaseNote.created",
  "releaseNote.updated",
  "initiativeUpdate.created",
  "initiativeUpdate.updated",
]) {
  registerEventHandlers(type, [
    {
      name: "webhooks",
      run: async ({ event, snapshot: raw }) => {
        const body = { ...snapshot<Record<string, unknown>>(raw) };
        delete body.deliveryKey;
        delete body.projectSnapshot;
        await dispatchWebhooks(type, event, body);
      },
    },
  ]);
}

registerEventHandlers("comment.updated", [
  {
    name: "webhooks",
    run: async ({ event, snapshot: raw }) => {
      const { comment, previous } = snapshot<{
        comment: unknown;
        previous: Record<string, unknown>;
      }>(raw);
      await dispatchWebhooks("comment.updated", event, comment, {
        updatedFrom: previous,
      });
    },
  },
]);
registerEventHandlers("comment.deleted", [
  {
    name: "webhooks",
    run: async ({ event }) => {
      const { issueId, ids } = payload<{ issueId: string; ids: string[] }>(
        event,
      );
      for (const id of ids)
        await dispatchWebhooks("comment.deleted", event, { id, issueId });
    },
  },
]);
registerEventHandlers("comment.created", [
  {
    name: "subscribers",
    run: async ({ event, snapshot: raw }) => {
      const { issueTitle } = snapshot<CommentSnapshot>(raw);
      const { issueId, body } = payload<CommentPayload>(event);
      const actor = actorId(event);

      if (!actor) return;
      const { notifyIssueSubscribers } =
        await import("@/lib/services/notifications");

      await notifyIssueSubscribers({
        teamId: event.teamId,
        issueId,
        actorId: actor,
        eventId:event.id,
        type: "COMMENTED",
        title: `New comment on ${issueTitle}`,
        body: body.slice(0, 200),
      });
    },
  },
  {
    name: "mentions",
    run: async ({ event, snapshot: raw }) => {
      const { issueTitle } = snapshot<CommentSnapshot>(raw);
      const { issueId, body } = payload<CommentPayload>(event);
      const actor = actorId(event);

      if (actor)
        await notifyMentions(event.teamId, issueId, actor, body, issueTitle,event.id);
    },
  },
  {
    name: "webhooks",
    run: async ({ event, snapshot: raw }) => {
      const { comment } = snapshot<CommentSnapshot>(raw);

      await dispatchWebhooks("comment.created", event, comment);
    },
  },
  {
    name: "slack",
    run: async (context) => {
      const { issueTitle } = snapshot<CommentSnapshot>(context.snapshot);

      await notifySlack(await teamFor(context), `Comment on ${issueTitle}`);
    },
  },
  {
    name: "automations",
    run: async ({ event }) =>
      runAutomationsFor(event, { commentCreated: true }),
  },
]);

for (const type of ["attachment.created", "attachment.deleted"] as const) {
  registerEventHandlers(type, [
    {
      name: "activity",
      run: async ({ event }) => {
        const { issueId, name } = payload<AttachmentPayload>(event);
        const actor = actorId(event);

        if (!actor) return;
        await recordActivity(issueId, actor, type, "", name);
      },
    },
    {
      name: "webhooks",
      run: async ({ event }) => {
        const { issueId, name } = payload<AttachmentPayload>(event);

        await dispatchWebhooks(type, event, {
          id: event.resourceId,
          issueId,
          name,
        });
      },
    },
  ]);
}

registerEventHandlers("cycle.advanced", [
  {
    name: "webhooks",
    run: async ({ event }) => {
      await dispatchWebhooks("cycle.advanced", event, {
        cycleId: payload<{ cycleId: string }>(event).cycleId,
        ...payload<{
          targetCycleId?: string;
          advanceId?: string;
          carried?: number;
        }>(event),
      });
    },
  },
]);

// The cycle's own lifecycle, as facts a consumer can follow alongside `cycle.advanced`.
for (const type of [
  "cycle.paused",
  "cycle.resumed",
  "cycle.activated",
  "cycle.scheduled",
] as const) {
  registerEventHandlers(type, [
    {
      name: "webhooks",
      run: async ({ event }) => {
        await dispatchWebhooks(type, event, {
          cycleId: event.resourceId,
          ...payload<Record<string, unknown>>(event),
        });
      },
    },
  ]);
}

registerEventHandlers("issue.parent_changed", [
  {
    name: "activity",
    run: async ({ event, snapshot: raw }) => {
      const actor = actorId(event);

      if (!actor || !event.resourceId) return;
      const { previousParentId } = snapshot<ParentChangedSnapshot>(raw);
      const { parentId } = payload<ParentChangedPayload>(event);
      const ids = [previousParentId, parentId].filter(Boolean) as string[];
      const numbers = await prisma.issue.findMany({
        where: { id: { in: ids } },
        select: { id: true, number: true },
      });
      const label = (id: string | null) =>
        id ? `#${numbers.find((row) => row.id === id)?.number ?? "?"}` : "";

      await recordActivity(
        event.resourceId,
        actor,
        "parent",
        label(previousParentId),
        label(parentId),
      );
    },
  },
  {
    name: "webhooks",
    run: async ({ event }) => {
      await dispatchWebhooks("issue.updated", event, {
        id: event.resourceId,
        parentId: payload<ParentChangedPayload>(event).parentId,
      });
    },
  },
]);

registerEventHandlers("issue.labeled", [
  {
    name: "activity",
    run: async ({ event }) => {
      const { before, after } = payload<LabeledPayload>(event);
      const actor = actorId(event);

      if (!actor || !event.resourceId || before === after) return;
      await recordActivity(event.resourceId, actor, "labels", before, after);
    },
  },
  {
    name: "automations",
    run: async ({ event }) => {
      const { added } = payload<LabeledPayload>(event);

      if (!added.length) return { automationsRan: 0 };

      return runAutomationsFor(event, { labelsAdded: added });
    },
  },
]);

/** Tell the people @-mentioned in a comment, unless they muted mentions. */
async function notifyMentions(
  teamId: string,
  issueId: string,
  authorId: string,
  body: string,
  title: string,
  eventId:string,
) {
  const members = await prisma.membership.findMany({
    where: { teamId, user:{disabled:false} },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  const text = body.toLowerCase().replace(/```[\s\S]*?```|`[^`]*`/g," ");
  const mentionedToken = (token:string) => {
    let start = text.indexOf("@"+token);
    while (start>=0) {
      const left = text[start-1] ?? "";
      const right = text[start+token.length+1] ?? "";
      if (!/[\p{L}\p{N}_@]/u.test(left) && !/[\p{L}\p{N}_@-]/u.test(right)) return true;
      start = text.indexOf("@"+token,start+1);
    }
    return false;
  };
  const mentioned = members.filter((member) => {
    if (member.userId === authorId) return false;
    const email = member.user.email.toLowerCase();
    const name = (member.user.name ?? "").trim().toLowerCase();

    return (
      mentionedToken(email) ||
      (name.length > 0 && mentionedToken(name))
    );
  });

  if (!mentioned.length) return;

  const { emailInboxNotices, filterUnmuted } =
    await import("@/lib/services/notifications");
  const wanted = new Set(
    await filterUnmuted(
      mentioned.map((member) => member.userId),
      "MENTIONED",
    ),
  );
  const recipients = mentioned.filter((member) => wanted.has(member.userId));

  if (!recipients.length) return;

  const inserted = await prisma.notification.createManyAndReturn({
    skipDuplicates:true,select:{userId:true},
    data: recipients.map((member) => ({
      deliveryKey:[eventId,"MENTIONED",member.userId].join(":"),
      userId: member.userId,
      teamId,
      issueId,
      type: "MENTIONED" as const,
      title: `Mentioned: ${title}`,
      body: body.slice(0, 200),
    })),
  });

  await emailInboxNotices({
    userIds: inserted.map((member) => member.userId),
    type: "MENTIONED",
    title: `Mentioned: ${title}`,
    body: body.slice(0, 200),
    issueId,
  });
}
type ProjectUpdateSnapshot = {
  update: { id: string; projectId: string; health: string };
  projectName?: string;
  previous?: Record<string, unknown>;
};
for (const type of ["projectUpdate.created", "projectUpdate.updated"]) {
  registerEventHandlers(type, [
    {
      name: "webhooks",
      run: async ({ event, snapshot: raw }) => {
        const { update, previous } = snapshot<ProjectUpdateSnapshot>(raw);
        await dispatchWebhooks(type, event, update, { updatedFrom: previous });
      },
    },
    {
      name: "legacy-project-webhook",
      run: async ({ event, snapshot: raw }) => {
        if (type !== "projectUpdate.created") return;
        const { update } = snapshot<ProjectUpdateSnapshot>(raw);
        await dispatchWebhooks("project.updated", event, update);
      },
    },
    {
      name: "slack",
      run: async (ctx) => {
        if (type !== "projectUpdate.created") return;
        const { update, projectName } = snapshot<ProjectUpdateSnapshot>(
          ctx.snapshot,
        );
        const team = await teamFor(ctx);
        await notifySlack(
          team,
          `Project update on ${projectName}: ${update.health}. ${process.env.AUTH_URL ?? ""}/t/${team?.slug ?? ""}/projects/${update.projectId}`,
        );
      },
    },
  ]);
}
