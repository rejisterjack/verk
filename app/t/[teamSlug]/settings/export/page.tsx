import { notFound } from "next/navigation";

import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { requireTeamBySlug } from "@/lib/rbac";

const linkClass =
  "inline-flex h-8 items-center rounded-md border border-separator bg-surface px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-default";

export default async function ExportSettingsPage({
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
  const api = `/api/teams/${teamCtx.team.id}/export`;

  return (
    <SettingsPage width="sm">
      <SettingsHeader
        description="Download every issue in this team. CSV opens in Excel or Sheets; JSON keeps the same fields for scripts."
        title="Export"
      />
      <div className="space-y-4 text-sm">
        <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="font-semibold text-foreground">Issues</h2>
          <div className="flex flex-wrap gap-2">
            <a className={linkClass} href={`${api}?format=csv`}>
              Download CSV
            </a>
            <a className={linkClass} href={`${api}?format=json`}>
              Download JSON
            </a>
            <a className={linkClass} href={`${api}?format=csv&archived=1`}>
              CSV including archived
            </a>
          </div>
          <p className="text-[12px] leading-relaxed text-muted">
            Includes key, title, description, status, priority, estimate, due
            date, assignee, creator, project, cycle, labels, parent and
            timestamps. Capped at 20,000 issues; the file name says when it was
            cut. Spreadsheet formulas in titles are neutralized.
          </p>
        </section>
        <section className="space-y-1.5 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="font-semibold text-foreground">API</h2>
          <p className="text-[12px] leading-relaxed text-muted">
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-foreground">
              GET {api}?format=csv|json&amp;archived=1
            </code>{" "}
            with a session or an API key (member role or above).
          </p>
        </section>
      </div>
    </SettingsPage>
  );
}
