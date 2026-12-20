import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";

import { SettingsPage } from "@/components/settings-page";
import { ViewsManager } from "@/components/views-settings-forms";
import { requireTeamBySlug } from "@/lib/rbac";
import * as cyclesService from "@/lib/services/cycles";
import * as membersService from "@/lib/services/members";
import * as projectsService from "@/lib/services/projects";
import * as viewsService from "@/lib/services/views";
import { getWorkflow } from "@/lib/services/workflow";

function collectFilters(formData: FormData) {
  const filterJson: Record<string, string> = {};
  const workflowStatusId = String(formData.get("workflowStatusId") ?? "");
  const priority = String(formData.get("priority") ?? "");
  const cycleId = String(formData.get("cycleId") ?? "");
  const assigneeId = String(formData.get("assigneeId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");

  if (workflowStatusId) filterJson.workflowStatusId = workflowStatusId;
  if (priority) filterJson.priority = priority;
  if (cycleId) filterJson.cycleId = cycleId;
  if (assigneeId) filterJson.assigneeId = assigneeId;
  if (projectId) filterJson.projectId = projectId;

  return filterJson;
}

function revalidateViews(teamSlug: string) {
  revalidatePath(`/t/${teamSlug}`, "layout");
  revalidatePath(`/t/${teamSlug}/settings/views`);
}

async function currentMember(teamSlug: string, teamId: string) {
  const actor = await requireTeamBySlug(teamSlug, "MEMBER");

  if (actor.team.id !== teamId) notFound();

  return actor.user.id;
}

export default async function ViewsSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }

  const teamId = teamCtx.team.id;
  const viewerId = teamCtx.user.id;
  const [views, workflows, cycles, members, projects] = await Promise.all([
    viewsService.listViews(teamId, viewerId),
    getWorkflow(teamId),
    cyclesService.listCycles(teamId),
    membersService.listMembers(teamId),
    projectsService.listProjects(teamId),
  ]);

  const workflowOpts = workflows.map((w) => ({ id: w.id, label: w.name }));
  const cycleOpts = cycles.map((c) => ({ id: c.id, label: c.name }));
  const memberOpts = members.map((m) => ({
    id: m.user.id,
    label: m.user.name ?? m.user.email,
  }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));

  async function createViewAction(formData: FormData) {
    "use server";
    const name = String(formData.get("name") ?? "").trim();
    const layout = String(formData.get("layout") ?? "LIST") as "LIST" | "BOARD";

    if (!name) return;
    await viewsService.createView(
      teamId,
      {
        name,
        layout,
        filterJson: collectFilters(formData),
        pinned: formData.get("pinned") === "on",
        shared: formData.get("shared") === "on",
      },
      await currentMember(teamSlug, teamId),
    );
    revalidateViews(teamSlug);
  }

  async function updateViewAction(viewId: string, formData: FormData) {
    "use server";
    const preserveFilter = formData.get("preserveFilter") === "1";

    await viewsService.updateView(
      teamId,
      viewId,
      {
        name: String(formData.get("name") ?? "").trim() || undefined,
        layout: String(formData.get("layout") ?? "LIST") as "LIST" | "BOARD",
        pinned: formData.get("pinned") === "on",
        ...(preserveFilter ? {} : { filterJson: collectFilters(formData) }),
        ...(formData.has("manageSharing")
          ? { shared: formData.get("shared") === "on" }
          : {}),
      },
      await currentMember(teamSlug, teamId),
    );
    revalidateViews(teamSlug);
  }

  async function togglePinAction(viewId: string, nextPinned: boolean) {
    "use server";
    await viewsService.updateView(
      teamId,
      viewId,
      { pinned: nextPinned },
      await currentMember(teamSlug, teamId),
    );
    revalidateViews(teamSlug);
  }

  async function deleteViewAction(viewId: string) {
    "use server";
    await viewsService.deleteView(
      teamId,
      viewId,
      await currentMember(teamSlug, teamId),
    );
    revalidateViews(teamSlug);
  }

  return (
    <SettingsPage width="md">
      <ViewsManager
        cycles={cycleOpts}
        members={memberOpts}
        projects={projectOpts}
        teamSlug={teamSlug}
        views={views.map((v) => ({
          id: v.id,
          name: v.name,
          layout: v.layout,
          pinned: v.pinned,
          shared: v.shared,
          canShare: v.ownerId === viewerId,
          filterJson: v.filterJson,
        }))}
        workflows={workflowOpts}
        onCreate={createViewAction}
        onDelete={deleteViewAction}
        onTogglePin={togglePinAction}
        onUpdate={updateViewAction}
      />
    </SettingsPage>
  );
}
