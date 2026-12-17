import { notFound, redirect } from "next/navigation";

import { teamViewPath } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { resolveTeamForUser } from "@/lib/services/linear-urls";

/**
 * `/{workspace}/team/ENG`, `/{workspace}/team/ENG/board`, `/{workspace}/team/ENG/active/...`:
 * Linear's team URLs. They redirect to the matching `/t/{team}/...` page; an old key works too.
 */
export default async function LinearTeamUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string; teamKey: string; view?: string[] }>;
}) {
  const { workspaceSlug, teamKey, view } = await params;
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/team/${teamKey}${view ? `/${view.join("/")}` : ""}`)}`,
  );
  const team = await resolveTeamForUser(workspaceSlug, teamKey, user.id);

  if (!team) notFound();
  redirect(teamViewPath(team.slug, view?.[0]));
}
