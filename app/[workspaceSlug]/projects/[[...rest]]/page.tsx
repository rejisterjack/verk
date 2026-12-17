import { notFound, redirect } from "next/navigation";

import { projectsPath } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { firstTeamForUser } from "@/lib/services/linear-urls";

/** `/{workspace}/projects[/all]`: Linear's workspace project list. Opens the first team's projects. */
export default async function LinearProjectsUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string; rest?: string[] }>;
}) {
  const { workspaceSlug, rest } = await params;
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/projects${rest ? `/${rest.join("/")}` : ""}`)}`,
  );
  const team = await firstTeamForUser(workspaceSlug, user.id);

  if (!team) notFound();
  redirect(projectsPath(team.slug));
}