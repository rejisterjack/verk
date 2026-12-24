import { AutomationsSection } from "@/components/automations-section";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";

export default async function AutomationsSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="When something happens to an issue and it matches your conditions, apply actions automatically. Automations never trigger other automations. Admins only."
        title="Automations"
      />
      <AutomationsSection teamSlug={teamSlug} />
    </SettingsPage>
  );
}

