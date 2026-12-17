import { notFound, redirect } from "next/navigation";

import { issuePath, parseIdentifier } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { resolveTeamForUser } from "@/lib/services/linear-urls";

/**
 * `/{workspace}/issue/ENG-123` and `/{workspace}/issue/ENG-123/fix-login`: Linear's issue URL.
 * It only redirects to the canonical `/t/{team}/issues/{n}`; the key may be an old one.
 */
export default async function LinearIssueUrl({
  params,
}: {
  params: Promise<{
    workspaceSlug: string;
    identifier: string;
    slug?: string[];
  }>;
}) {
  const { workspaceSlug, identifier } = await params;
  const parsed = parseIdentifier(identifier);

  if (!parsed) notFound();
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/issue/${identifier}`)}`,
  );
  const team = await resolveTeamForUser(workspaceSlug, parsed.key, user.id);

  if (!team) notFound();
  redirect(issuePath(team.slug, parsed.number));
}
