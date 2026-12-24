import { ViewToolbar } from "@/components/page-header";
import { ViewsSection } from "@/components/views-section";

/** Linear-style `/views`: the team's saved views as a first-class page. */
export default async function TeamViewsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewToolbar
        description="Create custom views using filters to show only the issues you want to see. Save, share and favorite them for faster team collaboration."
        title="Views"
      />
      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <div className="mx-auto w-full max-w-3xl">
          <ViewsSection teamSlug={teamSlug} />
        </div>
      </div>
    </div>
  );
}
