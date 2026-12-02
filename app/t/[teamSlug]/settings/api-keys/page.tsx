import { notFound } from "next/navigation";

import { ApiKeysSettings } from "@/components/api-keys-settings";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { SettingsTabs } from "@/components/settings-tabs";
import { requireTeamBySlug } from "@/lib/rbac";
import * as apiKeysService from "@/lib/services/api-keys";

export default async function ApiKeysPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "MEMBER");
  } catch {
    notFound();
  }

  const canAdmin =
    teamCtx.membership.role === "ADMIN" || teamCtx.membership.role === "OWNER";

  const keys = canAdmin
    ? await apiKeysService.listApiKeys(teamCtx.team.id, teamCtx.membership.role)
    : [];

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="Manage Bearer keys for /api/mcp, /api/agent, and the REST API."
        title="API & keys"
      />
      <SettingsTabs
        tabs={[
          {
            label: "API keys",
            href: `/t/${teamSlug}/settings/api-keys`,
            active: true,
          },
          {
            label: "REST & events reference",
            href: `/t/${teamSlug}/settings/api`,
            active: false,
          },
        ]}
      />
      <ApiKeysSettings
        canAdmin={canAdmin}
        grantableRoles={["GUEST", "MEMBER", "ADMIN"]}
        keys={keys}
        teamSlug={teamSlug}
      />
    </SettingsPage>
  );
}
