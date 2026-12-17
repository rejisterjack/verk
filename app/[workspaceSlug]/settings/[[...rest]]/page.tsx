import { notFound, redirect } from "next/navigation";

import { isAccountSettings, settingsPath } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import {
  firstTeamForUser,
  resolveTeamForUser,
} from "@/lib/services/linear-urls";

/**
 * `/{workspace}/settings/...`: Linear's settings. Account pages open `/account`; a path that
 * names a team (`settings/teams/ENG/...`) opens that team's settings; everything else opens the
 * first team's settings page of the same name, or its settings home.
 */
export default async function LinearSettingsUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string; rest?: string[] }>;
}) {
  const { workspaceSlug, rest } = await params;
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/settings${rest ? `/${rest.join("/")}` : ""}`)}`,
  );

  if (isAccountSettings(rest)) redirect("/account");

  if (rest?.[0]?.toLowerCase() === "teams" && rest[1]) {
    const named = await resolveTeamForUser(workspaceSlug, rest[1], user.id);

    if (!named) notFound();
    redirect(settingsPath(named.slug, rest.slice(2)));
  }
  const team = await firstTeamForUser(workspaceSlug, user.id);

  if (!team) notFound();
  redirect(settingsPath(team.slug, rest));
}