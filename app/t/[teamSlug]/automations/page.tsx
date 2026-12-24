import { ViewToolbar } from "@/components/page-header";
import { AutomationsSection } from "@/components/automations-section";

/** Linear-style `/automations`: the team's automation rules as a first-class page. */
export default async function TeamAutomationsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewToolbar
        description="When something happens to an issue and it matches your conditions, apply actions automatically. Automations never trigger other automations."
        title="Automations"
      />
      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <div className="mx-auto w-full max-w-3xl">
          <AutomationsSection teamSlug={teamSlug} />
        </div>
      </div>
    </div>
  );
}
