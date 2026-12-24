import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { inboxUnreadCount } from "@/lib/services/notifications";
import { BrowserInboxAlerts } from "@/components/browser-inbox-alerts";
import { AppSidebar } from "@/components/app-sidebar";
import { AppearanceSync } from "@/components/appearance-sync";
import { ClarityIdentify } from "@/components/clarity-identify";
import { LiveIssueRefresh } from "@/components/live-issue-refresh";
import { TeamKeyProvider } from "@/components/team-key-provider";
import { KeyboardShell } from "@/components/app/keyboard-shell";
import { MobileTopBar } from "@/components/app/mobile-top-bar";
import { SidebarDrawerProvider } from "@/components/app/sidebar-drawer";
import { GlobalCreateIssue } from "@/components/global-create-issue";
import { auth } from "@/lib/auth";
import { listUserTeams } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { listFavorites } from "@/lib/services/favorites";
import { effectivePreferences } from "@/lib/services/preferences";
import { getWorkflow } from "@/lib/services/workflow";
import { appearanceOf } from "@/lib/preferences";
import { resolveTeamKey } from "@/lib/team-key";

export default async function TeamLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  const team = await prisma.team.findUnique({ where: { slug: teamSlug } });

  if (!team) notFound();

  const membership = await prisma.membership.findUnique({
    where: { userId_teamId: { userId: session.user.id, teamId: team.id } },
  });

  if (!membership) notFound();

  const memberships = await listUserTeams(session.user.id);

  // Every team has a workspace (enforced at the database). Read it for the sidebar;
  // viewing a page must never create or assign organisations.
  const workspace = await prisma.workspace
    .findUnique({ where: { id: team.workspaceId } })
    .catch(() => null);

  // Makes sure the team has its statuses (creates the five defaults for a brand-new team).
  await getWorkflow(team.id).catch(() => undefined);

  const [favorites, inboxCount, preferences] = await Promise.all([
    listFavorites(session.user.id, team.id, teamSlug).catch(() => []),
    inboxUnreadCount(session.user.id, team.workspaceId),
    // The workspace's display defaults under this member's own; the document keeps to them.
    effectivePreferences(team.workspaceId, session.user.id).catch(() => null),
  ]);

  return (
    <TeamKeyProvider teamKey={resolveTeamKey(team)}>
      <BrowserInboxAlerts teamId={team.id} teamSlug={teamSlug} workspaceId={team.workspaceId} userId={session.user.id} />
      <KeyboardShell
        estimateScale={team.estimateScale}
        teamId={team.id}
        teamSlug={teamSlug}
      >
        {preferences ? (
          <AppearanceSync
            appearance={appearanceOf(preferences)}
            workspaceId={team.workspaceId}
          />
        ) : null}
        <ClarityIdentify userId={session.user.id} />
        <SidebarDrawerProvider>
          <div
            className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface"
            data-team-shell=""
          >
            <MobileTopBar
              canCreate={membership.role !== "GUEST"}
              teamName={team.name}
            />
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <Suspense
                fallback={
                  <aside className="hidden h-full w-[var(--sidebar-w)] shrink-0 lg:flex" />
                }
              >
                <AppSidebar
                  favorites={favorites.map((item) => ({
                    id: item.id,
                    kind: item.kind,
                    label: item.label,
                    href: item.href,
                    folder: item.folder,
                  }))}
                  inboxCount={inboxCount}
                  role={membership.role}
                  teamName={team.name}
                  teamSlug={teamSlug}
                  teams={memberships.map((m) => ({
                    slug: m.team.slug,
                    name: m.team.name,
                  }))}
                  triageEnabled={team.triageEnabled}
                  workspaceSlug={workspace?.slug}
                />
              </Suspense>
              <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background lg:my-2 lg:mr-2 lg:h-[calc(100%-1rem)] lg:overflow-hidden lg:rounded-lg lg:border lg:border-separator/80 lg:shadow-sm">
                <LiveIssueRefresh teamId={team.id} />
                {children}
              </main>
              {membership.role !== "GUEST" ? (
                <Suspense fallback={null}>
                  <GlobalCreateIssue teamId={team.id} teamSlug={teamSlug} />
                </Suspense>
              ) : null}
            </div>
          </div>
        </SidebarDrawerProvider>
      </KeyboardShell>
    </TeamKeyProvider>
  );
}
