import { notFound, redirect } from "next/navigation";

import { savedViewPath, trailingId } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { resolveSavedViewForUser } from "@/lib/services/linear-urls";

/** `/{workspace}/view/{name-slug-id}`: Linear's saved view. Opens the issue list with that view. */
export default async function LinearViewUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string; view: string; tab?: string[] }>;
}) {
  const { workspaceSlug, view, tab } = await params;
  const viewId = trailingId(view);

  if (!viewId) notFound();
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/view/${view}${tab ? `/${tab.join("/")}` : ""}`)}`,
  );
  const found = await resolveSavedViewForUser(workspaceSlug, viewId, user.id);

  if (!found) notFound();
  redirect(savedViewPath(found.teamSlug, viewId));
}