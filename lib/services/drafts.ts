import { parseDateTime, toZoned } from "@internationalized/date";

import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import {
  type DraftFields,
  draftTitle,
  draftToIssueInput,
  isBlankDraft,
  MAX_DRAFTS_PER_USER,
  sanitizeDraftFields,
} from "@/lib/drafts";
import { AuthError } from "@/lib/errors";
import { readableIssueScope } from "@/lib/services/guest-scope";
import { createIssue } from "@/lib/services/issues";

export async function resolveParent(
  teamId: string,
  userId: string,
  raw?: string,
) {
  if (!raw?.trim()) return undefined;
  const match = /^(?:([a-z0-9_-]+)-)?([1-9]\d*)$/i.exec(raw.trim());
  const key = match?.[1]?.toUpperCase();
  const number = Number(match?.[2]);
  const issue =
    number > 0 && number <= 2147483647
      ? await prisma.issue.findFirst({
          where: {
            teamId,
            number,
            archivedAt: null,
            ...(await readableIssueScope(teamId, userId)),
            ...(key
              ? { team: { OR: [{ key }, { keyAliases: { some: { key } } }] } }
              : {}),
          },
          select: { id: true },
        })
      : null;

  if (!issue)
    throw new AuthError(
      "Parent issue was not found in this team",
      "BAD_REQUEST",
      400,
    );

  return issue.id;
}

export function consumeDraft(teamId: string, userId: string, id: string) {
  return async (tx: Prisma.TransactionClient) => {
    const deleted = await tx.issueDraft.deleteMany({
      where: { id, userId, teamId },
    });

    if (!deleted.count)
      throw new AuthError(
        "Draft has already been published or removed",
        "CONFLICT",
        409,
      );
  };
}

export function finishComposer(
  teamId: string,
  userId: string,
  fields: DraftFields,
  draftId?: string | null,
) {
  if (!fields.repeatFrequency)
    return draftId ? consumeDraft(teamId, userId, draftId) : undefined;
  const zone = fields.repeatZone;

  function instant(local?: string) {
    if (!local || !zone)
      throw new AuthError(
        "Choose a time for the next issue",
        "BAD_REQUEST",
        400,
      );
    try {
      return toZoned(parseDateTime(local), zone, "reject").toDate();
    } catch {
      throw new AuthError(
        "Choose a valid, unambiguous local time for this series",
        "BAD_REQUEST",
        400,
      );
    }
  }
  const repeat = {
    action: "repeat",
    frequency: fields.repeatFrequency,
    every: Number(fields.repeatEvery),
    timeZone: zone,
    at: instant(fields.repeatAt),
    endsAt: fields.repeatEnd ? instant(fields.repeatEnd) : null,
  };

  return async (tx: Prisma.TransactionClient, id: string) => {
    const { changeSchedule } = await import("@/lib/services/issue-schedules");

    await changeSchedule(teamId, userId, id, repeat, new Date(), undefined, tx);
    if (draftId) await consumeDraft(teamId, userId, draftId)(tx);
  };
}

/** Every query is scoped to the author: a draft is private even from team admins. */
export async function listDrafts(teamId: string, userId: string) {
  const rows = await prisma.issueDraft.findMany({
    where: { teamId, userId },
    orderBy: { updatedAt: "desc" },
    take: MAX_DRAFTS_PER_USER,
  });

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    fields: sanitizeDraftFields(row.fields),
    updatedAt: row.updatedAt,
    contextKey: row.contextKey ?? null,
  }));
}

/**
 * The draft the composer keeps for one place it was opened from (a project, a
 * cycle, a parent issue): the newest with that key, so closing and reopening
 * from the same place resumes exactly what was typed there.
 */
export async function findContextDraft(
  teamId: string,
  userId: string,
  contextKey: string,
) {
  const key = normalizeContextKey(contextKey);

  if (!key) return null;
  const row = await prisma.issueDraft.findFirst({
    where: { teamId, userId, contextKey: key },
    orderBy: { updatedAt: "desc" },
  });

  return row
    ? {
        id: row.id,
        title: row.title,
        fields: sanitizeDraftFields(row.fields),
        updatedAt: row.updatedAt,
        contextKey: row.contextKey ?? null,
      }
    : null;
}

/** A context key is a short opaque string; anything longer or empty is ignored. */
export function normalizeContextKey(key: string | null | undefined) {
  const value = key?.trim() ?? "";

  return value ? value.slice(0, 120) : null;
}

export async function countDrafts(teamId: string, userId: string) {
  return prisma.issueDraft.count({ where: { teamId, userId } });
}

/**
 * Create a draft, or update `draftId` when it is yours. Blank drafts are
 * refused. A `contextKey` ties a new draft to where the composer was opened.
 */
export async function saveDraft(
  teamId: string,
  userId: string,
  input: unknown,
  draftId?: string | null,
  contextKey?: string | null,
) {
  const fields = sanitizeDraftFields(input);

  if (isBlankDraft(fields)) {
    throw new AuthError(
      "Add a title or description before saving a draft",
      "BAD_REQUEST",
      400,
    );
  }
  const data = {
    title: draftTitle(fields),
    fields: fields as unknown as Prisma.InputJsonValue,
  };

  if (draftId) {
    const existing = await prisma.issueDraft.findFirst({
      where: { id: draftId, teamId, userId },
      select: { id: true },
    });

    if (!existing) throw new AuthError("Draft not found", "NOT_FOUND", 404);

    return prisma.issueDraft.update({ where: { id: draftId }, data });
  }
  const count = await prisma.issueDraft.count({ where: { teamId, userId } });

  if (count >= MAX_DRAFTS_PER_USER) {
    throw new AuthError(
      `You can keep up to ${MAX_DRAFTS_PER_USER} drafts. Delete or publish one first.`,
      "LIMIT",
      409,
    );
  }

  // One live draft per place: a new one for the same context replaces the old.
  const context = normalizeContextKey(contextKey);

  if (context) {
    const stale = await prisma.issueDraft.findFirst({
      where: { teamId, userId, contextKey: context },
      select: { id: true },
    });

    if (stale) {
      return prisma.issueDraft.update({
        where: { id: stale.id },
        data: { ...data, updatedAt: new Date() },
      });
    }
  }

  return prisma.issueDraft.create({
    data: { teamId, userId, ...data, contextKey: context },
  });
}

export async function deleteDraft(
  teamId: string,
  userId: string,
  draftId: string,
) {
  const result = await prisma.issueDraft.deleteMany({
    where: { id: draftId, teamId, userId },
  });

  if (!result.count) throw new AuthError("Draft not found", "NOT_FOUND", 404);
}

/**
 * Turn a draft into a real issue with the normal creation rules, then delete it. If creation
 * fails (missing title, a label that no longer exists, ...) the draft is kept untouched.
 */
export async function publishDraft(
  teamId: string,
  userId: string,
  draftId: string,
) {
  const draft = await prisma.issueDraft.findFirst({
    where: { id: draftId, teamId, userId },
  });

  if (!draft) throw new AuthError("Draft not found", "NOT_FOUND", 404);
  const fields: DraftFields = sanitizeDraftFields(draft.fields);
  const parentId = await resolveParent(teamId, userId, fields.parentIssue);

  return createIssue(
    teamId,
    userId,
    { ...draftToIssueInput(fields), parentId },
    finishComposer(teamId, userId, fields, draftId),
  );
}
