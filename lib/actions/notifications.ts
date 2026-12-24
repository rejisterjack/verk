"use server";

import { revalidatePath } from "next/cache";

import { requireTeamBySlug } from "@/lib/rbac";
import { setDeliveryChannel, setMutedTypes } from "@/lib/services/notifications";

/** Save which notification types the signed-in user wants muted. `muted` is the full list. */
export async function saveNotificationPrefsAction(
  teamSlug: string,
  muted: string[],
  channel: "inbox" | "email" | "browser" = "inbox",
) {
  const { user } = await requireTeamBySlug(teamSlug, "GUEST");

  try {
    if (channel !== "inbox" && channel !== "email" && channel !== "browser")
      return { error: "Unknown delivery channel" };
    const saved = channel === "inbox"
      ? await setMutedTypes(user.id, muted)
      : await setDeliveryChannel(user.id, channel, muted);

    revalidatePath(`/t/${teamSlug}/settings/notifications`);

    return { ok: true as const, muted: saved };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Could not save",
    };
  }
}
