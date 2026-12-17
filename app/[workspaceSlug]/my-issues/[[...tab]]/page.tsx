import { notFound, redirect } from "next/navigation";

import { myIssuesPath } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { firstTeamForUser } from "@/lib/services/linear-urls";

/**
 * `/{workspace}/my-issues[/assigned|created|subscribed|activity]`: Linear's personal issue list.
 * Every tab opens the assigned list for now; Verk has no created/subscribed view yet.
 */
export default async function LinearMyIssuesUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string; tab?: string[] }>;
}) {
  const { workspaceSlug, tab } = await params;
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/my-issues${tab ? `/${tab.join("/")}` : ""}`)}`,
  );
  const team = await firstTeamForUser(workspaceSlug, user.id);

  if (!team) notFound();
  redirect(myIssuesPath(team.slug, tab?.[0]));
}
