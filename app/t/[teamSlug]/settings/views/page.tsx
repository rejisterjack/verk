import { ViewsSection } from "@/components/views-section";
import { SettingsPage } from "@/components/settings-page";

export default async function ViewsSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;

  return (
    <SettingsPage width="md">
      <ViewsSection teamSlug={teamSlug} />
    </SettingsPage>
  );
}

