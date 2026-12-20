"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { ConflictError } from "@/lib/errors";
import { requireTeamBySlug } from "@/lib/rbac";
import { formToDraftFields } from "@/lib/drafts";
import { finishComposer, resolveParent } from "@/lib/services/drafts";
import * as issuesService from "@/lib/services/issues";
import * as labelsService from "@/lib/services/labels";

function formNullId(formData: FormData, key: string) {
  const v = String(formData.get(key) || "");

  return v || null;
}

function formLabelIds(formData: FormData): string[] {
  return formData
    .getAll("labelIds")
    .map(String)
    .filter((id) => id.length > 0);
}

export async function createIssueAction(teamSlug: string, formData: FormData) {
  const { team, user } = await requireTeamBySlug(teamSlug, "MEMBER");
  const title = String(formData.get("title") ?? "");
  const description = String(formData.get("description") ?? "");
  const status = String(formData.get("status") || "BACKLOG");
  const priority = String(formData.get("priority") || "NONE");
  const estimate = String(formData.get("estimate") || "NONE");
  const startRaw = String(formData.get("startDate") || "");
  const dueRaw = String(formData.get("dueDate") || "");
  const assigneeId = formNullId(formData, "assigneeId");
  const cycleId = formNullId(formData, "cycleId");
  const projectId = formNullId(formData, "projectId");
  const milestoneId = formNullId(formData, "milestoneId");
  const workflowStatusId = formNullId(formData, "workflowStatusId");
  const labelIds = formLabelIds(formData);
  // "Parent issue" takes ENG-12, eng-12 or just 12; a number that matches nothing is an error
  // shown in the composer, before anything is created. The property picker submits the
  // parent's id directly (`parentId`), which wins over the identifier.
  const parentRaw = String(formData.get("parentIssue") ?? "").trim();
  const parentFromPicker = formNullId(formData, "parentId");
  const draftId = formNullId(formData, "draftId");
  // Pictures uploaded from the composer before the issue existed.
  const attachmentIds = formData
    .getAll("attachmentIds")
    .map(String)
    .filter((id) => id.length > 0);

  try {
    const parentId =
      parentFromPicker ?? (await resolveParent(team.id, user.id, parentRaw));
    const issue = await issuesService.createIssue(
      team.id,
      user.id,
      {
        title,
        description,
        status,
        priority,
        estimate,
        startDate: startRaw ? new Date(startRaw) : null,
        dueDate: dueRaw ? new Date(dueRaw) : null,
        assigneeId,
        cycleId,
        projectId,
        milestoneId,
        workflowStatusId,
        labelIds,
        parentId,
        ...(attachmentIds.length ? { attachmentIds } : {}),
      },
      finishComposer(team.id, user.id, formToDraftFields(formData), draftId),
    );

    if (draftId) revalidatePath(`/t/${teamSlug}/drafts`);
    revalidatePath(`/t/${teamSlug}/issues`);
    revalidatePath(`/t/${teamSlug}/board`);

    return { number: issue.number, id: issue.id };
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;

    return {
      error: error instanceof Error ? error.message : "Failed to create issue",
    };
  }
}

export async function updateIssueAction(
  teamSlug: string,
  issueNumber: number,
  formData: FormData,
) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug);
  const existing = await issuesService.getIssueByNumber(team.id, issueNumber);

  if (!existing) return { error: "Issue not found" };

  const payload: Record<string, unknown> = {};

  for (const key of [
    "title",
    "description",
    "status",
    "priority",
    "estimate",
  ] as const) {
    if (formData.has(key)) payload[key] = String(formData.get(key));
  }
  for (const key of ["assigneeId", "cycleId", "projectId"] as const) {
    if (formData.has(key)) payload[key] = formNullId(formData, key);
  }
  if (formData.has("kind")) {
    payload.kind = String(formData.get("kind"));
  }
  if (formData.has("phaseId")) {
    payload.phaseId = formNullId(formData, "phaseId");
  }
  if (formData.has("startDate")) {
    const startRaw = String(formData.get("startDate") || "");

    payload.startDate = startRaw ? new Date(startRaw) : null;
  }
  if (formData.has("dueDate")) {
    const dueRaw = String(formData.get("dueDate") || "");

    payload.dueDate = dueRaw ? new Date(dueRaw) : null;
  }
  if (formData.has("milestoneId")) {
    payload.milestoneId = formNullId(formData, "milestoneId");
  }
  if (formData.has("workflowStatusId")) {
    payload.workflowStatusId = formNullId(formData, "workflowStatusId");
  }
  if (formData.has("visibility")) {
    const visibility = String(formData.get("visibility"));

    if (visibility === "TEAM" || visibility === "RESTRICTED") {
      payload.visibility = visibility;
    }
  }
  if (formData.get("readersTouched") === "1") {
    payload.readerIds = formData
      .getAll("readerIds")
      .map(String)
      .filter((id) => id.length > 0);
  }
  if (formData.has("revision")) {
    const revision = Number(formData.get("revision"));

    if (Number.isFinite(revision)) payload.revision = revision;
  }

  try {
    // Return the saved row so the editor tracks its revision without waiting for
    // a route refresh; back-to-back saves would otherwise conflict.
    const saved = await issuesService.updateIssue(
      team.id,
      existing.id,
      payload,
      membership.role,
      user.id,
    );

    if (formData.get("labelsTouched") === "1") {
      await labelsService.setIssueLabels(
        team.id,
        existing.id,
        formLabelIds(formData),
        user.id,
      );
    }

    revalidatePath(`/t/${teamSlug}/issues`);
    revalidatePath(`/t/${teamSlug}/board`);
    // The issue page itself is not revalidated here: the action's response would
    // wait for that page to render again before "Saved" can show. The editor
    // tracks the saved revision itself and refreshes the page in the background.

    return { ok: true as const, revision: saved?.revision };
  } catch (error) {
    if (error instanceof ConflictError) {
      const details = error.details as { issue?: unknown } | undefined;

      return { conflict: true as const, issue: details?.issue ?? null };
    }

    return {
      error: error instanceof Error ? error.message : "Failed to update issue",
    };
  }
}

export async function triageIssueAction(
  teamSlug: string,
  issueId: string,
  action: "accept" | "decline" | "snooze" | "duplicate",
  formData?: FormData,
) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug);

  if (action === "snooze") {
    // Linear snoozes to a time of your choosing: an hour, tomorrow morning or next week.
    const choice = String(formData?.get("until") ?? "1h");
    const until = new Date();

    if (choice === "1d") {
      until.setDate(until.getDate() + 1);
      until.setHours(9, 0, 0, 0);
    } else if (choice === "1w") {
      until.setDate(until.getDate() + 7);
      until.setHours(9, 0, 0, 0);
    } else {
      until.setTime(Date.now() + 60 * 60 * 1000);
    }
    await issuesService.snoozeIssueTriage(team.id, issueId, until);
  } else if (action === "duplicate") {
    // "Mark as duplicate" asks which issue to merge into; the issue is canceled as a duplicate.
    const raw = String(formData?.get("canonical") ?? "").trim();
    const number = Number(raw.replace(/^.*?(\d+)$/, "$1"));
    const canonical = Number.isInteger(number)
      ? await issuesService.getIssueByNumber(team.id, number)
      : null;

    if (!canonical || canonical.id === issueId) {
      throw new Error(`Issue "${raw}" was not found`);
    }
    const { markIssueAsDuplicate } = await import("@/lib/services/relations");

    await markIssueAsDuplicate(
      team.id,
      issueId,
      canonical.id,
      membership.role,
      user.id,
    );
  } else {
    await issuesService.updateIssue(
      team.id,
      issueId,
      { status: action === "accept" ? "TODO" : "CANCELLED" },
      membership.role,
      user.id,
    );
  }

  revalidatePath(`/t/${teamSlug}/triage`);
  revalidatePath(`/t/${teamSlug}/issues`);
}

export async function deleteIssueAction(teamSlug: string, issueNumber: number) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug);
  const existing = await issuesService.getIssueByNumber(team.id, issueNumber);

  if (!existing) return { error: "Issue not found" };
  try {
    await issuesService.deleteIssue(
      team.id,
      existing.id,
      membership.role,
      user.id,
    );
    revalidatePath(`/t/${teamSlug}/issues`);
    revalidatePath(`/t/${teamSlug}/board`);
    redirect(`/t/${teamSlug}/issues`);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;

    return {
      error: error instanceof Error ? error.message : "Failed to delete issue",
    };
  }
}

function revalidateIssueViews(teamSlug: string, issueNumber?: number) {
  revalidatePath(`/t/${teamSlug}/issues`);
  revalidatePath(`/t/${teamSlug}/board`);
  if (issueNumber != null) {
    revalidatePath(`/t/${teamSlug}/issues/${issueNumber}`);
  }
}

export async function archiveIssueAction(
  teamSlug: string,
  issueNumber: number,
) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug);
  const existing = await issuesService.getIssueByNumber(team.id, issueNumber);

  if (!existing) return { error: "Issue not found" };
  try {
    await issuesService.archiveIssue(
      team.id,
      existing.id,
      membership.role,
      user.id,
    );
    revalidateIssueViews(teamSlug, issueNumber);

    return { ok: true as const };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Failed to archive issue",
    };
  }
}

export async function restoreIssueAction(
  teamSlug: string,
  issueNumber: number,
) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug);
  const existing = await issuesService.getIssueByNumber(team.id, issueNumber);

  if (!existing) return { error: "Issue not found" };
  try {
    await issuesService.restoreIssue(
      team.id,
      existing.id,
      membership.role,
      user.id,
    );
    revalidateIssueViews(teamSlug, issueNumber);

    return { ok: true as const };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Failed to restore issue",
    };
  }
}

/** Bulk edit from the list. Returns per-issue results so the UI can show failures. */
export async function bulkIssuesAction(
  teamSlug: string,
  input: {
    ids: string[];
    action: "update" | "archive" | "restore" | "delete";
    patch?: Record<string, unknown>;
  },
) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug);

  try {
    const result = await issuesService.bulkUpdateIssues(
      team.id,
      input,
      membership.role,
      user.id,
    );

    revalidateIssueViews(teamSlug);

    return { ok: result.ok, failed: result.failed };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Bulk update failed",
    };
  }
}

export async function reorderIssueAction(
  teamSlug: string,
  issueId: string,
  status: string,
  order: number,
  workflowStatusId?: string | null,
) {
  const { team, user, membership } = await requireTeamBySlug(teamSlug);

  try {
    await issuesService.reorderIssue(
      team.id,
      {
        issueId,
        status,
        order,
        ...(workflowStatusId ? { workflowStatusId } : {}),
      },
      undefined,
      { role: membership.role, userId: user.id! },
    );
    revalidatePath(`/t/${teamSlug}/board`);
    revalidatePath(`/t/${teamSlug}/issues`);

    return { ok: true };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Failed to reorder",
    };
  }
}
