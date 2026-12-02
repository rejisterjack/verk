import { notFound } from "next/navigation";

import { CsvImport } from "@/components/csv-import";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { SettingsTabs } from "@/components/settings-tabs";
import { requireTeamBySlug } from "@/lib/rbac";

export default async function CsvImportPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;

  try {
    await requireTeamBySlug(teamSlug, "MEMBER");
  } catch {
    notFound();
  }

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="Any CSV: Jira, GitHub, Asana, Trello or a spreadsheet. You check the column mapping and a preview before anything is created."
        title="Import from CSV"
      />
      <SettingsTabs
        tabs={[
          {
            label: "Linear",
            href: `/t/${teamSlug}/settings/import`,
            active: false,
          },
          {
            label: "CSV (Jira, GitHub, Asana…)",
            href: `/t/${teamSlug}/settings/import/csv`,
            active: true,
          },
        ]}
      />
      <div className="rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <CsvImport teamSlug={teamSlug} />
      </div>
    </SettingsPage>
  );
}
