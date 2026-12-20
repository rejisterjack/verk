"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireTeamBySlug, requireUser } from "@/lib/rbac";
import * as teamsService from "@/lib/services/teams";
import { listUserTeams } from "@/lib/rbac";
import { acceptInvite } from "@/lib/services/members";

export async function createTeamAction(formData: FormData): Promise<void> {
  const name = String(formData.get("name") ?? "");
  const slug = String(formData.get("slug") ?? "") || undefined;

  // One transaction creates the workspace, the team and the creator's memberships —
  // onboarding can no longer strand a team without a workspace.
  const team = await teamsService.createTeam({ name, slug });

  redirect(`/t/${team.slug}/issues`);
}

/**
 * A Rules select posts `never` for a rule that is off, or a number of months. Anything else
 * (a hand-made request) is left for the validator to refuse.
 */
function rulePeriod(value: FormDataEntryValue | null): number | null {
  const text = String(value ?? "");
  const months = Number(text);

  return text !== "" && text !== "never" && Number.isFinite(months)
    ? months
    : null;
}

/** A cleared number field posts "", which is a setting switched off rather than zero. */
function numberOrNull(
  value: FormDataEntryValue | null,
  empty: number | null,
): number | null {
  const text = String(value ?? "").trim();
  const number = Number(text);

  return text === "" ? empty : Number.isFinite(number) ? number : empty;
}

export async function updateTeamAction(teamSlug: string, formData: FormData) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug, "ADMIN");
  const name = String(formData.get("name") ?? "") || undefined;
  const slug = String(formData.get("slug") ?? "") || undefined;
  const key = String(formData.get("key") ?? "").trim() || undefined;
  const weeksRaw = String(formData.get("cycleDurationWeeks") ?? "");
  const cycleDurationWeeks = weeksRaw
    ? Number.parseInt(weeksRaw, 10)
    : undefined;
  const githubRepoRaw = formData.has("githubRepo")
    ? String(formData.get("githubRepo") ?? "").trim()
    : undefined;
  const gitlabProjectRaw = formData.has("gitlabProject")
    ? String(formData.get("gitlabProject") ?? "").trim()
    : undefined;
  const slaKeys = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"] as const;
  const slaHours: Record<string, number> = {};
  let hasSla = false;
  const hasSlaFields = formData.has("sla_URGENT");

  for (const key of slaKeys) {
    const raw = String(formData.get(`sla_${key}`) ?? "");

    if (!raw) continue;
    const hours = Number(raw);

    if (Number.isFinite(hours)) {
      slaHours[key] = hours;
      hasSla = true;
    }
  }

  try {
    const updated = await teamsService.updateTeam(
      team.id,
      {
        name,
        slug,
        ...(key ? { key } : {}),
        ...(cycleDurationWeeks != null && Number.isFinite(cycleDurationWeeks)
          ? { cycleDurationWeeks }
          : {}),
        ...(githubRepoRaw !== undefined
          ? { githubRepo: githubRepoRaw || null }
          : {}),
        ...(gitlabProjectRaw !== undefined
          ? { gitlabProject: gitlabProjectRaw || null }
          : {}),
        ...(hasSlaFields
          ? { slaHours: hasSla ? slaHours : null }
          : hasSla
            ? { slaHours }
            : {}),
        ...(formData.has("cycleCooldownDays")
          ? {
              cycleCooldownDays: Number(formData.get("cycleCooldownDays") || 0),
            }
          : {}),
        ...(formData.has("cycleStartWeekday")
          ? {
              cycleStartWeekday: numberOrNull(
                formData.get("cycleStartWeekday"),
                null,
              ),
            }
          : {}),
        ...(formData.has("cycleStartHour")
          ? { cycleStartHour: numberOrNull(formData.get("cycleStartHour"), null) }
          : {}),
        ...(formData.has("upcomingCycles")
          ? { upcomingCycles: Number(formData.get("upcomingCycles") || 1) }
          : {}),
        ...(formData.has("cycleRolloverPolicy")
          ? { cycleRolloverPolicy: String(formData.get("cycleRolloverPolicy")) }
          : {}),
        ...(formData.has("cycleCarryCompletedCycles")
          ? {
              cycleCarryCompletedCycles: Number(
                formData.get("cycleCarryCompletedCycles") || 0,
              ),
            }
          : {}),
        ...(formData.has("cycleAutoAssignDueDate")
          ? {
              cycleAutoAssignDueDate:
                formData.get("cycleAutoAssignDueDate") === "true",
            }
          : {}),
        ...(formData.has("cycleDefaultAssigneeId")
          ? {
              cycleDefaultAssigneeId:
                String(formData.get("cycleDefaultAssigneeId") ?? "") || null,
            }
          : {}),
        ...(formData.has("slackWebhookUrl")
          ? {
              slackWebhookUrl:
                String(formData.get("slackWebhookUrl") ?? "").trim() || null,
            }
          : {}),
        ...(formData.has("slackTeamId")
          ? {
              slackTeamId:
                String(formData.get("slackTeamId") ?? "")
                  .trim()
                  .toUpperCase() || null,
            }
          : {}),
        ...(formData.has("slackChannelId")
          ? {
              slackChannelId:
                String(formData.get("slackChannelId") ?? "")
                  .trim()
                  .toUpperCase() || null,
            }
          : {}),
        githubMergeCompletes: formData.get("githubMergeCompletes") === "true",
        // The switch only posts when it is on, so a settings form that carries the cycle fields
        // is the one that decides; any other caller leaves the flag alone.
        ...(formData.has("cycleDurationWeeks")
          ? { cyclesEnabled: formData.get("cyclesEnabled") === "true" }
          : {}),
        isPrivate: formData.get("isPrivate") === "true",
        ...(formData.has("estimateScale")
          ? { estimateScale: String(formData.get("estimateScale")) as never }
          : {}),
        autoCloseParent: formData.get("autoCloseParent") === "true",
        subIssueInherit: formData.get("subIssueInherit") === "true",
        // Only a form that carries the Rules selects decides them.
        ...(formData.has("autoArchivePeriod")
          ? { autoArchivePeriod: rulePeriod(formData.get("autoArchivePeriod")) }
          : {}),
        ...(formData.has("autoClosePeriod")
          ? { autoClosePeriod: rulePeriod(formData.get("autoClosePeriod")) }
          : {}),
        ...(formData.has("parentId")
          ? {
              parentId: (() => {
                const parentId = String(formData.get("parentId") ?? "") || null;

                if (parentId === team.id) return null;

                return parentId;
              })(),
            }
          : {}),
        ...(formData.has("triageSetting")
          ? { triageEnabled: formData.has("triageEnabled") }
          : {}),
        ...(formData.has("triageOwnerId")
          ? {
              triageOwnerId:
                String(formData.get("triageOwnerId") ?? "").trim() || null,
            }
          : {}),
        ...(formData.has("timezone")
          ? { timezone: String(formData.get("timezone") ?? "UTC") || "UTC" }
          : {}),
        ...(formData.has("slaStartHour")
          ? { slaStartHour: Number(formData.get("slaStartHour") || 0) }
          : {}),
        ...(formData.has("slaEndHour")
          ? { slaEndHour: Number(formData.get("slaEndHour") || 24) }
          : {}),
        ...(formData.has("slaWeekdays")
          ? {
              slaWeekdays:
                String(formData.get("slaWeekdays") ?? "1,2,3,4,5") ||
                "1,2,3,4,5",
            }
          : {}),
      },
      membership.role,
      { id: user.id!, name: user.name, email: user.email },
    );

    revalidatePath(`/t/${teamSlug}`);
    if (updated.slug !== teamSlug) {
      redirect(`/t/${updated.slug}/settings`);
    }

    return { ok: true };
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;

    return {
      error: error instanceof Error ? error.message : "Failed to update team",
    };
  }
}

export async function deleteTeamAction(teamSlug: string, formData: FormData) {
  const confirm = String(formData.get("confirm") ?? "");
  const { team, membership } = await requireTeamBySlug(teamSlug, "OWNER");

  if (confirm !== team.slug) {
    return { error: "Type the team slug to confirm deletion" };
  }
  try {
    await teamsService.deleteTeam(team.id, membership.role);
    redirect("/onboarding");
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;

    return {
      error: error instanceof Error ? error.message : "Failed to delete team",
    };
  }
}

export async function acceptInviteAction(token: string) {
  const user = await requireUser();

  if (!user.email) {
    return { error: "Your account needs an email address" };
  }
  try {
    const team = await acceptInvite(token, user.id, user.email);

    redirect(`/t/${team.slug}/issues`);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;

    return {
      error: error instanceof Error ? error.message : "Failed to accept invite",
    };
  }
}

export async function getMyTeamsAction() {
  const user = await requireUser();

  return listUserTeams(user.id);
}
