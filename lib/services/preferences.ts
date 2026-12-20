import { cache } from "react";

import { parseAppearance } from "@/lib/appearance";
import {
  differencesFromDefault,
  parsePreferences,
  type PreferencePatch,
  type Preferences,
  resolvePreferences,
} from "@/lib/preferences";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { workspaceRoleOf } from "@/lib/services/effective-access";

/**
 * Workspace defaults and member overrides for how the app looks and lists issues (row 1.09).
 * Persistence for the keys `lib/preferences.ts` validates: a workspace admin writes the
 * defaults, a member writes their own overrides, and what applies is the product default under
 * the workspace's under the member's. The appearance used to live only in the browser's
 * localStorage; `adoptBrowserPreferences` is the migration — it stores a browser's choices as
 * the member's overrides once, and the cookie in `lib/appearance.ts` carries the resolved
 * value to every page afterwards.
 */

/** The workspace's defaults, only the keys it has set. */
export const workspacePreferenceDefaults = cache(
  async (workspaceId: string): Promise<Partial<Preferences>> =>
    parsePreferences(
      (
        await prisma.workspacePreference.findUnique({
          where: { workspaceId },
          select: { defaults: true },
        })
      )?.defaults,
    ),
);

/** A member's overrides, only the keys they have set. */
export const memberPreferences = cache(
  async (workspaceId: string, userId: string): Promise<Partial<Preferences>> =>
    parsePreferences(
      (
        await prisma.workspaceMemberPreference.findUnique({
          where: { workspaceId_userId: { workspaceId, userId } },
          select: { values: true },
        })
      )?.values,
    ),
);

/** What applies to a member in a workspace: the product defaults under the workspace's under theirs. */
export async function effectivePreferences(
  workspaceId: string,
  userId: string,
): Promise<Preferences> {
  const [defaults, overrides] = await Promise.all([
    workspacePreferenceDefaults(workspaceId),
    memberPreferences(workspaceId, userId),
  ]);

  return resolvePreferences(defaults, overrides);
}

async function assertWorkspaceAdmin(workspaceId: string, userId: string) {
  const role = await workspaceRoleOf(workspaceId, userId);

  if (role !== "ADMIN" && role !== "OWNER") {
    throw new AuthError(
      "Only workspace admins change its defaults",
      "FORBIDDEN",
      403,
    );
  }
}

async function assertSeat(workspaceId: string, userId: string) {
  if (!(await workspaceRoleOf(workspaceId, userId))) {
    throw new AuthError("Not a member of this workspace", "FORBIDDEN", 403);
  }
}

/**
 * Replaces the workspace's defaults with `patch` — every key at once, so clearing one is a
 * matter of leaving it out. An admin of the workspace only.
 */
export async function setWorkspacePreferenceDefaults(
  workspaceId: string,
  userId: string,
  patch: PreferencePatch,
): Promise<Preferences> {
  await assertWorkspaceAdmin(workspaceId, userId);

  const defaults = parsePreferences(patch);

  await prisma.workspacePreference.upsert({
    where: { workspaceId },
    create: { workspaceId, defaults, updatedById: userId },
    update: { defaults, updatedById: userId },
  });
  logger.info("preferences.defaults.updated", {
    workspaceId,
    keys: Object.keys(defaults),
  });

  return resolvePreferences(
    defaults,
    await memberPreferences(workspaceId, userId),
  );
}

/** Merges `patch` into the member's own overrides; a key sent as null is cleared. */
export async function setMemberPreferences(
  workspaceId: string,
  userId: string,
  patch: PreferencePatch,
): Promise<Preferences> {
  await assertSeat(workspaceId, userId);

  const current = await memberPreferences(workspaceId, userId);
  const next = { ...current, ...parsePreferences(patch) };

  for (const key of Object.keys(patch)) {
    if (patch[key as keyof PreferencePatch] === null) {
      delete next[key as keyof Preferences];
    }
  }

  await prisma.workspaceMemberPreference.upsert({
    where: { workspaceId_userId: { workspaceId, userId } },
    create: { workspaceId, userId, values: next },
    update: { values: next },
  });

  return resolvePreferences(
    await workspacePreferenceDefaults(workspaceId),
    next,
  );
}

/** Clears every override of the member, so the workspace's defaults apply to them again. */
export async function clearMemberPreferences(
  workspaceId: string,
  userId: string,
): Promise<Preferences> {
  await assertSeat(workspaceId, userId);

  await prisma.workspaceMemberPreference.deleteMany({
    where: { workspaceId, userId },
  });

  return effectivePreferences(workspaceId, userId);
}

/**
 * The migration from browser preferences: stores a browser's appearance as the member's
 * overrides, but only the keys that differ from the product default and only when the member
 * has no override of that key yet — a choice made on the server is never overwritten by an
 * old one left in a browser. Idempotent, so a settings page may call it on every visit.
 */
export async function adoptBrowserPreferences(
  workspaceId: string,
  userId: string,
  browser: unknown,
): Promise<Preferences | null> {
  if (!(await workspaceRoleOf(workspaceId, userId))) return null;

  const fromBrowser = differencesFromDefault(
    parseAppearance(browser) as Partial<Preferences>,
  );
  const current = await memberPreferences(workspaceId, userId);
  const adopted: Partial<Preferences> = {};

  for (const key of Object.keys(fromBrowser) as (keyof Preferences)[]) {
    if (current[key] === undefined && fromBrowser[key] !== undefined) {
      (adopted as Record<string, unknown>)[key] = fromBrowser[key];
    }
  }

  if (!Object.keys(adopted).length) return null;

  logger.info("preferences.adopted_from_browser", {
    workspaceId,
    keys: Object.keys(adopted),
  });

  await prisma.workspaceMemberPreference.upsert({
    where: { workspaceId_userId: { workspaceId, userId } },
    create: { workspaceId, userId, values: adopted },
    update: { values: { ...current, ...adopted } },
  });

  return resolvePreferences(await workspacePreferenceDefaults(workspaceId), {
    ...current,
    ...adopted,
  });
}

/** What the settings surface shows: what applies, and where each value comes from. */
export async function preferenceView(workspaceId: string, userId: string) {
  const [defaults, overrides] = await Promise.all([
    workspacePreferenceDefaults(workspaceId),
    memberPreferences(workspaceId, userId),
  ]);

  return {
    defaults,
    overrides,
    effective: resolvePreferences(defaults, overrides),
    canAdmin: ["ADMIN", "OWNER"].includes(
      (await workspaceRoleOf(workspaceId, userId)) ?? "",
    ),
  };
}
