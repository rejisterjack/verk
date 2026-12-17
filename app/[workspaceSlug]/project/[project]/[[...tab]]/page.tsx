import { notFound, redirect } from "next/navigation";

import { projectPath, trailingId } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { resolveProjectForUser } from "@/lib/services/linear-urls";

/**
 * `/{workspace}/project/{name-slug-id}[/overview|issues|updates]`: Linear's project URL. The id is
 * the whole segment or its last dash part; every tab opens the project page.
 */
export default async function LinearProjectUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string; project: string; tab?: string[] }>;
}) {
  const { workspaceSlug, project, tab } = await params;
  const projectId = trailingId(project);

  if (!projectId) notFound();
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/project/${project}${tab ? `/${tab.join("/")}` : ""}`)}`,
  );
  const found = await resolveProjectForUser(workspaceSlug, projectId, user.id);

  if (!found) notFound();
  redirect(projectPath(found.teamSlug, projectId));
}
