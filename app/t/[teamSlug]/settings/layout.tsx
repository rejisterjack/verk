import { notFound } from "next/navigation";

import { SettingsNav } from "@/components/settings-nav";
import { prisma } from "@/lib/db";
import { requireTeamBySlug } from "@/lib/rbac";

export default async function SettingsLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }

  const canAdmin =
    teamCtx.membership.role === "ADMIN" || teamCtx.membership.role === "OWNER";
  const workspace = await prisma.workspace
    .findUnique({
      where: { id: teamCtx.team.workspaceId },
      select: { slug: true },
    })
    .catch(() => null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SettingsNav
        canAdmin={canAdmin}
        teamSlug={teamSlug}
        workspaceSlug={workspace?.slug}
      />
      <div className="verk-scroll-thin min-w-0 flex-1 overflow-y-auto">
        {children}
      </div>
    </div>
  );
}
