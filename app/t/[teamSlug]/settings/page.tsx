import { notFound } from "next/navigation";

import {
  SettingsHeader,
  SettingsPage as SettingsShell,
} from "@/components/settings-page";
import {
  TeamDeleteForm,
  TeamSettingsForm,
} from "@/components/team-settings-form";
import { deleteTeamAction, updateTeamAction } from "@/lib/actions/teams";
import { isDemoMode } from "@/lib/utils";
import { listUserTeams, requireTeamBySlug } from "@/lib/rbac";
import { listMembers } from "@/lib/services/members";

export default async function SettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }
  const { team, membership } = teamCtx;
  const canAdmin = membership.role === "ADMIN" || membership.role === "OWNER";
  const members = canAdmin ? await listMembers(team.id) : [];
  const teams = canAdmin
    ? (await listUserTeams(teamCtx.user.id))
        .filter((membership) => membership.team.id !== team.id)
        .map((membership) => ({
          id: membership.team.id,
          label: membership.team.name,
        }))
    : [];

  return (
    <SettingsShell className="space-y-8" width="sm">
      <SettingsHeader
        description="Manage team name, identifier, estimates, and ownership."
        title="Team settings"
      />

      {canAdmin ? (
        <TeamSettingsForm
          action={async (formData) => {
            "use server";
            await updateTeamAction(teamSlug, formData);
          }}
          members={members}
          team={team}
          teams={teams}
        />
      ) : (
        <p className="text-muted text-sm">
          {team.name} · Only admins can edit team settings.
        </p>
      )}

      {membership.role === "OWNER" && !isDemoMode() ? (
        <TeamDeleteForm
          action={async (formData) => {
            "use server";
            await deleteTeamAction(teamSlug, formData);
          }}
          teamSlug={team.slug}
        />
      ) : null}

      {isDemoMode() ? (
        <p className="text-sm text-muted">
          Demo mode is on — team deletion is disabled. Shared demo data resets
          daily via cron (secret-gated). Do not put real secrets here.
        </p>
      ) : null}
    </SettingsShell>
  );
}
