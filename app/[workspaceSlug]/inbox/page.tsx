import { notFound, redirect } from "next/navigation";

import { inboxPath } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { firstTeamForUser } from "@/lib/services/linear-urls";

/** `/{workspace}/inbox`: Linear's workspace inbox. The team shell hosts the workspace-wide feed. */
export default async function LinearInboxUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string }>;
}) {
  const { workspaceSlug } = await params;
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/inbox`)}`,
  );
  const team = await firstTeamForUser(workspaceSlug, user.id, true);

  if (!team) notFound();
  redirect(inboxPath(team.slug));
}
