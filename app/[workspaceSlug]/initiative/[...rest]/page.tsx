import { notFound, redirect } from "next/navigation";

import { initiativesPath } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { firstTeamForUser } from "@/lib/services/linear-urls";

/**
 * `/{workspace}/initiative/{slug}[/...]`: Linear's initiative page. Verk has no initiative detail
 * page, so this opens the initiatives list.
 */
export default async function LinearInitiativeUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string; rest: string[] }>;
}) {
  const { workspaceSlug, rest } = await params;
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/initiative/${rest.join("/")}`)}`,
  );
  const team = await firstTeamForUser(workspaceSlug, user.id);

  if (!team) notFound();
  redirect(initiativesPath(team.slug));
}