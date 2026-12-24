import { NotificationSettings } from "@/components/notification-settings";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { requireTeamBySlug } from "@/lib/rbac";
import { deliverySettings } from "@/lib/services/notifications";

export default async function NotificationSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  const { user } = await requireTeamBySlug(teamSlug, "GUEST");
  const settings = await deliverySettings(user.id);

  return (
    <SettingsPage width="sm">
      <SettingsHeader
        description="Manage notification types across your teams and enable desktop alerts on this device."
        title="Notifications"
      />
      <NotificationSettings initialMuted={settings} teamSlug={teamSlug} userId={user.id} />
    </SettingsPage>
  );
}
