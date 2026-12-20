import NextLink from "next/link";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import {
  AddWorkspaceTeamForm,
  RenameWorkspaceForm,
} from "@/components/workspace-forms";
import { WorkspaceMembers } from "@/components/workspace-members";
import { WorkspaceGovernance } from "@/components/workspace-governance";
import { WorkspaceCredentials } from "@/components/workspace-credentials";
import { WorkspaceDefaultsForm } from "@/components/workspace-preference-forms";
import { saveWorkspacePreferenceDefaultsAction } from "@/lib/actions/preferences";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ROLE_LABELS } from "@/lib/labels";
import { roleAtLeast } from "@/lib/roles";
import { PortfolioView } from "@/components/portfolio-view";
import {
  createTeamInWorkspace,
  listWorkspaceInvites,
} from "@/lib/services/workspaces";
import {
  createWorkspaceInitiative,
  deleteWorkspaceInitiative,
  updateWorkspaceInitiative,
  workspacePortfolio,
} from "@/lib/services/portfolio";
import { listIntegrationCredentials } from "@/lib/services/integration-credentials";
import { listServiceAccounts } from "@/lib/services/service-accounts";
import { listApprovalPolicies } from "@/lib/services/approval-policies";
import { listChangeProposals } from "@/lib/services/change-proposals";
import {
  listWorkspaceKeys,
  revokeWorkspaceKey,
} from "@/lib/services/workspace-api-keys";
import {
  listWorkspaceOAuthGrants,
  revokeWorkspaceOAuthGrant,
} from "@/lib/services/oauth";
import { workspacePreferenceDefaults } from "@/lib/services/preferences";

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

  // Both are re-checked here: a credential page's buttons are only as trusted as the actor
  // they resolve on their own, never as the page that rendered them.
  async function adminActor() {
    "use server";
    const session = await auth();

    if (!session?.user?.id) redirect("/login");
    const actor = await prisma.workspaceMember.findFirst({
      where: { userId: session.user.id, workspaceId },
      include: { user: { select: { id: true, name: true, email: true } } },
    });

    if (!actor || !roleAtLeast(actor.role, "ADMIN")) {
      throw new Error("Workspace administration required");
    }

    return { role: actor.role, who: actor.user };
  }

  async function revokeKey(keyId: string) {
    "use server";
    const { role, who } = await adminActor();

    await revokeWorkspaceKey(workspaceId, keyId, role, who);
    revalidatePath(`/w/${workspaceSlug}`);
  }

  async function revokeGrant(keyId: string) {
    "use server";
    const { role, who } = await adminActor();

    await revokeWorkspaceOAuthGrant(workspaceId, keyId, role, who);
    revalidatePath(`/w/${workspaceSlug}`);
  }

  async function createPortfolioInitiative(formData: FormData) {
    "use server";
    const session = await auth();

    if (!session?.user?.id) redirect("/login");
    const actor = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: session.user.id } },
    });

    if (!actor) notFound();
    await createWorkspaceInitiative(workspaceId, session.user.id, actor.role, {
      teamId: String(formData.get("teamId") ?? ""),
      name: String(formData.get("name") ?? ""),
      targetDate: String(formData.get("targetDate") ?? "") || null,
    });
    redirect(`/w/${workspaceSlug}`);
  }

  async function updatePortfolioInitiative(formData: FormData) {
    "use server";
    const session = await auth();

    if (!session?.user?.id) redirect("/login");
    const actor = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: session.user.id } },
    });

    if (!actor) notFound();
    await updateWorkspaceInitiative(
      workspaceId,
      String(formData.get("initiativeId") ?? ""),
      session.user.id,
      actor.role,
      {
        name: String(formData.get("name") ?? ""),
        health: String(formData.get("health") ?? "ON_TRACK"),
        targetDate: String(formData.get("targetDate") ?? "") || null,
      },
    );
    redirect(`/w/${workspaceSlug}`);
  }

  async function deletePortfolioInitiative(formData: FormData) {
    "use server";
    const session = await auth();

    if (!session?.user?.id) redirect("/login");
    const actor = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: session.user.id } },
    });

    if (!actor) notFound();
    await deleteWorkspaceInitiative(
      workspaceId,
      String(formData.get("initiativeId") ?? ""),
      session.user.id,
      actor.role,
    );
    redirect(`/w/${workspaceSlug}`);
  }

  const canAdmin = roleAtLeast(membership.role, "ADMIN");
  const [
    members,
    invites,
    portfolio,
    credentials,
    serviceAccounts,
    policies,
    proposals,
    workspaceKeys,
    oauthGrants,
  ] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    listWorkspaceInvites(workspaceId),
    workspacePortfolio(workspaceId, session.user.id),
    canAdmin
      ? listIntegrationCredentials(workspaceId, membership.role)
      : Promise.resolve([]),
    canAdmin
      ? listServiceAccounts(workspaceId, membership.role)
      : Promise.resolve([]),
    canAdmin
      ? listApprovalPolicies(workspaceId, membership.role)
      : Promise.resolve([]),
    canAdmin
      ? listChangeProposals(workspaceId, membership.role)
      : Promise.resolve([]),
    canAdmin ? listWorkspaceKeys(workspaceId, membership.role) : [],
    canAdmin
      ? listWorkspaceOAuthGrants(workspaceId, membership.role)
      : Promise.resolve([]),
  ]);
  const preferenceDefaults = canAdmin
    ? await workspacePreferenceDefaults(workspaceId)
    : {};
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

          <div className="flex shrink-0 items-center gap-2">
            <NextLink
              className="inline-flex h-7 shrink-0 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/w/${workspaceSlug}/knowledge`}
            >
              Knowledge
            </NextLink>
            <NextLink
              className="inline-flex h-7 shrink-0 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={
                returnTeam ? `/account?team=${returnTeam.slug}` : "/account"
              }
            >
              Account
            </NextLink>
          </div>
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

        {/* Portfolio: aggregate health per team + cross-team initiatives */}
        <PortfolioView
          canAdmin={canAdmin}
          createAction={createPortfolioInitiative}
          deleteAction={deletePortfolioInitiative}
          payload={portfolio}
          teams={teams.map((team) => ({ id: team.id, label: team.name }))}
          updateAction={updatePortfolioInitiative}
          workspaceId={workspaceId}
        />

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
                      <span
                        className="truncate font-medium text-foreground"
                        title={team.name}
                      >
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
          <>
            <WorkspaceCredentials
              grants={oauthGrants.map((grant) => ({
                id: grant.id,
                appName: grant.oauthApp?.name ?? "Unknown app",
                selfRegistered: grant.oauthApp?.isDynamic ?? false,
                holder:
                  grant.createdBy.name ??
                  grant.createdBy.email ??
                  grant.createdBy.id,
                team: grant.team.name,
                access: grant.role === "GUEST" ? "Read only" : "Read and write",
                createdAt: grant.createdAt,
                lastUsedAt: grant.lastUsedAt,
              }))}
              keys={workspaceKeys.map((key) => ({
                id: key.id,
                name: key.name,
                prefix: key.prefix,
                readOnly: key.readOnly,
                teamCount: key.allowedTeamIds.length,
                holder:
                  key.membership.user.name ??
                  key.membership.user.email ??
                  key.membership.user.id,
                createdAt: key.createdAt,
                lastUsedAt: key.lastUsedAt,
              }))}
              revokeGrant={revokeGrant}
              revokeKey={revokeKey}
            />
            <WorkspaceGovernance
              initialCredentials={credentials}
              initialPolicies={policies}
              initialProposals={proposals}
              initialServiceAccounts={serviceAccounts}
              teams={teams.map((team) => ({ id: team.id, label: team.name }))}
              workspaceId={workspaceId}
            />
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
            <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
              <div>
                <h2 className="text-[14px] font-semibold text-foreground">
                  Display defaults
                </h2>
                <p className="text-[12px] text-muted">
                  What every member starts from: accent, density, contrast and
                  how the issue list opens. Each member can override any of
                  these under their own appearance settings; a field left at the
                  product default is not set.
                </p>
              </div>
              <WorkspaceDefaultsForm
                action={async (formData) => {
                  "use server";
                  await saveWorkspacePreferenceDefaultsAction(
                    workspaceId,
                    formData,
                  );
                }}
                defaults={preferenceDefaults}
              />
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
