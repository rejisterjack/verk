import { notFound } from "next/navigation";

import { ProjectStatesEditor } from "@/components/project-states-editor";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { requireTeamBySlug } from "@/lib/rbac";
import {
  listProjectStates,
  projectStateCounts,
} from "@/lib/services/project-states";

export default async function ProjectStatusesSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "ADMIN");
  } catch {
    notFound();
  }

  const [states, counts] = await Promise.all([
    listProjectStates(teamCtx.team.id, { includeArchived: true }),
    projectStateCounts(teamCtx.team.id),
  ]);

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="Manage workspace-wide project statuses. Every status maps to a lifecycle category (backlog, planned, started, paused, completed, or canceled) so older clients and reports stay aligned."
        title="Project statuses"
      />
      <ProjectStatesEditor
        initialStates={states.map((s) => ({
          id: s.id,
          name: s.name,
          type: s.type,
          color: s.color,
          description: s.description,
          position: s.position,
          indefinite: s.indefinite,
          archivedAt: s.archivedAt ? s.archivedAt.toISOString() : null,
          count: counts.get(s.id) ?? 0,
        }))}
        teamId={teamCtx.team.id}
      />
    </SettingsPage>
  );
}
