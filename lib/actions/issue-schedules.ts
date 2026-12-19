"use server";
import { revalidatePath } from "next/cache";

import { requireTeamBySlug } from "@/lib/rbac";
import { AuthError } from "@/lib/errors";
import { changeSchedule } from "@/lib/services/issue-schedules";

export async function editSchedule(
  teamSlug: string,
  issueId: string,
  input: unknown,
) {
  const { team, user } = await requireTeamBySlug(teamSlug);

  try {
    await changeSchedule(team.id, user.id, issueId, input);
    revalidatePath(`/t/${teamSlug}`, "layout");

    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      error:
        error instanceof AuthError
          ? error.message
          : "Could not change the schedule. Refresh to check for changes.",
    };
  }
}
