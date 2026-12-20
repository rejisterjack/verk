import { notFound } from "next/navigation";

import { AppearanceSettings } from "@/components/appearance-settings";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { requireTeamBySlug } from "@/lib/rbac";
import { preferenceView } from "@/lib/services/preferences";

export default async function AppearanceSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }

  const view = await preferenceView(teamCtx.team.workspaceId, teamCtx.user.id);

  return (
    <SettingsPage width="sm">
      <SettingsHeader
        description="How the app looks and lists issues: the workspace's defaults, with your own choices on top. Saved to your account, so they follow you across devices."
        title="Appearance and display"
      />
      <AppearanceSettings
        defaults={view.defaults}
        overrides={view.overrides}
        workspaceId={teamCtx.team.workspaceId}
      />
    </SettingsPage>
  );
}
