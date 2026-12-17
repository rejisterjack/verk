import { notFound, redirect } from "next/navigation";

import { initiativesPath } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { firstTeamForUser } from "@/lib/services/linear-urls";

/** `/{workspace}/initiatives[/...]`: Linear's initiatives list. Opens the first team's initiatives. */
export default async function LinearInitiativesUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string }>;
}) {
  const { workspaceSlug } = await params;
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/initiatives`)}`,
  );
  const team = await firstTeamForUser(workspaceSlug, user.id);

  if (!team) notFound();
  redirect(initiativesPath(team.slug));
}