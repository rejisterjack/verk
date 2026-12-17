import { notFound, redirect } from "next/navigation";

import { cyclePath, trailingId } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { resolveCycleForUser } from "@/lib/services/linear-urls";

/** `/{workspace}/cycle/{name-slug-id}`: Linear's cycle URL, redirected to the team's cycle page. */
export default async function LinearCycleUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string; cycle: string }>;
}) {
  const { workspaceSlug, cycle } = await params;
  const cycleId = trailingId(cycle);

  if (!cycleId) notFound();
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/cycle/${cycle}`)}`,
  );
  const found = await resolveCycleForUser(workspaceSlug, cycleId, user.id);

  if (!found) notFound();
  redirect(cyclePath(found.teamSlug, cycleId));
}
