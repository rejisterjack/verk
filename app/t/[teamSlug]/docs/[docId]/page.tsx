import { notFound, permanentRedirect } from "next/navigation";

import { prisma } from "@/lib/db";
import { canonicalKnowledgePagePath } from "@/lib/knowledge/links";
import { requireTeamBySlug } from "@/lib/rbac";

/**
 * Legacy team-doc URL. Pre-migration bookmarks and external links land here and
 * are permanently redirected to the page's canonical workspace URL — the compat
 * list links out directly, so this route exists only so old URLs keep working.
 * Revision history stays under the team route (`…/docs/{id}/history`).
 */
export default async function LegacyDocRedirectPage({
  params,
}: {
  params: Promise<{ teamSlug: string; docId: string }>;
}) {
  const { teamSlug, docId } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }

  const doc = await prisma.document.findFirst({
    where: { id: docId, teamId: teamCtx.team.id },
    select: { id: true, spaceId: true },
  });

  if (!doc) notFound();

  const workspace = teamCtx.team.workspaceId
    ? await prisma.workspace.findUnique({
        where: { id: teamCtx.team.workspaceId },
        select: { slug: true },
      })
    : null;

  // A page without a canonical target (defensive only — the backfill migrated
  // everything) falls back to the compat list rather than 404-ing a bookmark.
  permanentRedirect(
    canonicalKnowledgePagePath({
      workspaceSlug: workspace?.slug,
      spaceId: doc.spaceId,
      pageId: doc.id,
    }) ?? `/t/${teamSlug}/docs`,
  );
}
