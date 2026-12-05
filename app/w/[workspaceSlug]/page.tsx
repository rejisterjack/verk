import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import {
  AddWorkspaceTeamForm,
  RenameWorkspaceForm,
} from "@/components/workspace-forms";
import { WorkspaceMembers } from "@/components/workspace-members";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ROLE_LABELS } from "@/lib/labels";
import { roleAtLeast } from "@/lib/roles";
import {
  createTeamInWorkspace,
  listWorkspaceInvites,
} from "@/lib/services/workspaces";

export default async function WorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<{ team?: string }>;
}) {
  const { workspaceSlug } = await params;
  const query = await searchParams;
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  const membership = await prisma.workspaceMember.findFirst({
    where: {
      userId: session.user.id,
      workspace: { slug: workspaceSlug },
    },
    include: {
      workspace: {
        include: {
          teams: {
            where: {
              OR: [
                { memberships: { some: { userId: session.user.id } } },
                { isPrivate: false },
              ],
            },
            select: {
              id: true,
              name: true,
              slug: true,
              parentId: true,
              isPrivate: true,
            },
            orderBy: { name: "asc" },
          },
        },
      },
    },
  });

  if (!membership) notFound();

  const workspaceId = membership.workspace.id;

  async function rename(formData: FormData) {
    "use server";
    const session = await auth();

    if (!session?.user?.id) redirect("/login");
    const actor = await prisma.workspaceMember.findFirst({
      where: { userId: session.user.id, workspaceId },
    });

    if (!actor || !roleAtLeast(actor.role, "ADMIN")) return;
    const name = String(formData.get("name") ?? "").trim();

    if (!name) return;
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: { name },
    });
    redirect(`/w/${workspaceSlug}`);
  }

  const [members, invites] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    listWorkspaceInvites(workspaceId),
  ]);
  const canAdmin = roleAtLeast(membership.role, "ADMIN");
  const teams = membership.workspace.teams;
  const returnTeam =
    (query.team ? teams.find((t) => t.slug === query.team) : undefined) ??
    teams[0];
  const backHref = returnTeam ? `/t/${returnTeam.slug}/issues` : "/t";
  const backLabel = returnTeam
    ? `← Back to ${returnTeam.name}`
    : "← Back to teams";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* App-native sticky top header */}
      <header className="sticky top-0 z-20 border-b border-separator bg-background/95 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-4xl items-center justify-between gap-4 px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <NextLink
              className="inline-flex h-7 shrink-0 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={backHref}
            >
              {backLabel}
            </NextLink>
            <span className="hidden h-4 w-px bg-separator sm:block" />
            <span className="hidden truncate text-[13px] font-semibold tracking-tight text-foreground sm:block">
              Workspace
            </span>
          </div>

          <NextLink
            className="inline-flex h-7 shrink-0 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={returnTeam ? `/account?team=${returnTeam.slug}` : "/account"}
          >
            Account
          </NextLink>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-4 py-6 md:px-6 md:py-8">
        {/* Page title */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator pb-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-[18px] font-semibold tracking-tight text-foreground">
                {membership.workspace.name}
              </h1>
              <span className="rounded-full border border-separator bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted">
                {ROLE_LABELS[membership.role] ?? membership.role}
              </span>
            </div>
            <p className="mt-0.5 text-[13px] text-muted">
              Manage teams, workspace members, and invitations across your
              organization.
            </p>
          </div>
        </div>

        {/* Summary KPI strip */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Teams
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
              {teams.length}
            </p>
          </div>
          <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Members
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
              {members.length}
            </p>
          </div>
          <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Pending invites
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
              {invites.length}
            </p>
          </div>
        </section>

        {/* Teams */}
        <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-foreground">
                Teams
              </h2>
              <p className="text-[12px] text-muted">
                Jump into any team or create a new one in this workspace.
              </p>
            </div>
          </div>

          {canAdmin ? (
            <div className="rounded-lg border border-separator bg-surface/50 p-3">
              <AddWorkspaceTeamForm
                action={async (formData) => {
                  "use server";
                  const session = await auth();

                  if (!session?.user?.id) redirect("/login");
                  const actor = await prisma.workspaceMember.findFirst({
                    where: { userId: session.user.id, workspaceId },
                  });

                  if (!actor || !roleAtLeast(actor.role, "ADMIN")) return;
                  const name = String(formData.get("name") ?? "").trim();

                  if (!name) return;
                  const team = await createTeamInWorkspace(workspaceId, name);

                  redirect(`/t/${team.slug}/issues`);
                }}
              />
            </div>
          ) : null}

          {teams.length === 0 ? (
            <EmptyState
              description="Create your first team above to start tracking issues."
              title="No teams yet"
            />
          ) : (
            <ul className="divide-y divide-separator rounded-lg border border-separator bg-background">
              {teams.map((team) => (
                <li key={team.id}>
                  <NextLink
                    className={`flex items-center justify-between gap-3 py-2.5 pr-3.5 text-[13px] transition-colors hover:bg-default/50 ${
                      team.parentId ? "pl-8" : "pl-3.5"
                    }`}
                    href={`/t/${team.slug}/issues`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="truncate font-medium text-foreground">
                        {team.name}
                      </span>
                      {team.parentId ? (
                        <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
                          Sub-team
                        </span>
                      ) : null}
                      {team.isPrivate ? (
                        <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
                          Private
                        </span>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-[12px] font-medium text-accent">
                      Open →
                    </span>
                  </NextLink>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Members */}
        <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <div>
            <h2 className="text-[14px] font-semibold text-foreground">
              Members
            </h2>
            <p className="text-[12px] text-muted">
              Invite teammates and manage workspace-level roles.
            </p>
          </div>
          <WorkspaceMembers
            actorRole={membership.role}
            canAdmin={canAdmin}
            invites={invites.map((invite) => ({
              id: invite.id,
              email: invite.email,
              role: invite.role,
            }))}
            members={members.map((member) => ({
              id: member.id,
              role: member.role,
              user: {
                name: member.user.name,
                email: member.user.email,
              },
            }))}
            workspaceSlug={workspaceSlug}
          />
        </section>

        {/* Workspace settings */}
        {canAdmin ? (
          <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
            <div>
              <h2 className="text-[14px] font-semibold text-foreground">
                Workspace settings
              </h2>
              <p className="text-[12px] text-muted">
                Update the display name for this workspace.
              </p>
            </div>
            <RenameWorkspaceForm
              action={rename}
              name={membership.workspace.name}
            />
          </section>
        ) : null}
      </main>
    </div>
  );
}
