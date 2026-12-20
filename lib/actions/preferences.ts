"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { parsePreferences, type PreferencePatch } from "@/lib/preferences";
import { auth } from "@/lib/auth";
import {
  adoptBrowserPreferences,
  clearMemberPreferences,
  setMemberPreferences,
  setWorkspacePreferenceDefaults,
} from "@/lib/services/preferences";

async function actorId(): Promise<string> {
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  return session.user.id;
}

/** Every page that shows or applies preferences re-renders with the stored values. */
function refresh() {
  revalidatePath("/t/[teamSlug]", "layout");
  revalidatePath("/w/[workspaceSlug]", "layout");
  revalidatePath("/[workspaceSlug]", "layout");
}

/** Workspace admins only: replaces the workspace's defaults with the form's keys. */
export async function saveWorkspacePreferenceDefaultsAction(
  workspaceId: string,
  formData: FormData,
): Promise<void> {
  const userId = await actorId();
  const patch = parsePreferences(Object.fromEntries(formData));

  await setWorkspacePreferenceDefaults(workspaceId, userId, patch);
  refresh();
}

/**
 * A member's own overrides. Each field is one key; `__clear` lists the keys to give back to
 * the workspace default.
 */
export async function saveMyPreferencesAction(
  workspaceId: string,
  formData: FormData,
): Promise<void> {
  const userId = await actorId();
  const raw = Object.fromEntries(formData);
  const clear = String(raw.__clear ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
  const patch: PreferencePatch = { ...parsePreferences(raw) };

  for (const key of clear) patch[key as keyof PreferencePatch] = null;

  await setMemberPreferences(workspaceId, userId, patch);
  refresh();
}

/** Every override of the member goes, so the workspace's defaults apply to them again. */
export async function clearMyPreferencesAction(
  workspaceId: string,
): Promise<void> {
  const userId = await actorId();

  await clearMemberPreferences(workspaceId, userId);
  refresh();
}

/** The migration from a browser's own appearance to the member's stored overrides. */
export async function adoptBrowserPreferencesAction(
  workspaceId: string,
  browser: unknown,
): Promise<void> {
  const userId = await actorId();

  await adoptBrowserPreferences(workspaceId, userId, browser);
  refresh();
}
