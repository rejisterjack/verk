import {PlanningUpdatePreferences} from "@/components/planning-update-preferences";
import { PlanningArchiveButton } from "@/components/planning-archive-button";
import { revalidatePath } from "next/cache";
import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { ConfirmDelete } from "@/components/confirm-delete";
import { FavoriteButton } from "@/components/favorite-button";
import { ViewToolbar } from "@/components/page-header";
import {
  CreateDocumentForm,
  UpdateDocumentForm,
} from "@/components/docs-forms";
import { MarkdownBody } from "@/components/markdown-body";
import {
  AddDependencyForm,
  AddMilestoneForm,
  PostProjectUpdateForm,
  ProjectSettingsForm,
} from "@/components/project-detail-forms";
import { StatusChip } from "@/components/status-chip";
import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";
import { deleteDocumentAction } from "@/lib/actions/documents";
import {
  linkProjectTeamAction,
  unlinkProjectTeamAction,
} from "@/lib/actions/planning";
import { requireTeamBySlug } from "@/lib/rbac";
import { siblingTeams } from "@/lib/services/planning";
import { favoriteIds } from "@/lib/services/favorites";
import * as membersService from "@/lib/services/members";
import { listProjectStates } from "@/lib/services/project-states";
import * as projectsService from "@/lib/services/projects";
import * as dependencyService from "@/lib/services/project-dependencies";
import {
  addProjectUpdate,
  changeProjectUpdate,
  listDocuments,
  listProjectUpdates,
} from "@/lib/services/surface";
import { issueKeyFor } from "@/lib/team-key";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ teamSlug: string; projectId: string }>;
}) {
  const { teamSlug, projectId } = await params;
  let teamCtx: Awaited<ReturnType<typeof requireTeamBySlug>>;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }

  const teamId = teamCtx.team.id;
  const { role, guestProjectIds } = teamCtx.membership;

  if (
    role === "GUEST" &&
    guestProjectIds.length &&
    !guestProjectIds.includes(projectId)
  )
    notFound();
  const project = await projectsService.getProject(
    teamId,
    projectId,
    teamCtx.user.id,
  );
  const resources = await projectsService.projectResources(teamId, projectId);

  if (!project) notFound();

  const percent = projectsService.projectProgress(project.issues);
  const canAdmin =
    teamCtx.membership.role === "ADMIN" || teamCtx.membership.role === "OWNER";

  const [
    allUpdates,
    members,
    initiatives,
    documents,
    starred,
    allProjects,
    dependencies,
    report,
    siblings,
    projectStates,
  ] = await Promise.all([
    listProjectUpdates(teamId, projectId, role !== "GUEST"),
    membersService.listMembers(teamId),
    projectsService.listInitiatives(teamId,teamCtx.membership),
    listDocuments(teamId),
    favoriteIds(teamCtx.user.id, teamId, "project"),
    projectsService.listProjects(teamId, teamCtx.user.id),
    dependencyService.listDependencies(teamId, teamCtx.user.id),
    dependencyService.dependencyReport(teamId, teamCtx.user.id),
    siblingTeams(teamId, teamCtx.user.id),
    listProjectStates(teamId),
  ]);
  const candidates = siblings.filter(
    (team) => !project.contributors.some((link) => link.team.id === team.id),
  );
  const updates = allUpdates.filter((row) => !row.archivedAt);
  const archivedUpdates = allUpdates.filter(
    (row) => row.archivedAt && (canAdmin || row.authorId === teamCtx.user.id),
  );
  const projectDocs = documents.filter((doc) => doc.projectId === projectId);
  const waitsOn = dependencies.filter((dep) => dep.projectId === projectId);
  const blocks = dependencies.filter((dep) => dep.dependsOnId === projectId);
  const conflicts = report.conflicts.filter(
    (item) => item.projectId === projectId,
  );
  const canEdit = teamCtx.membership.role !== "GUEST";
  const dependencyOptions = allProjects
    .filter(
      (item) =>
        item.id !== projectId &&
        !waitsOn.some((dep) => dep.dependsOnId === item.id),
    )
    .map((item) => ({ id: item.id, label: item.name }));

  async function postUpdate(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug);
    if (actor.team.id !== teamId || actor.membership.role === "GUEST")
      notFound();
    const id = String(formData.get("id") ?? "");
    const data = {
      body: String(formData.get("body") ?? ""),
      health: String(formData.get("health") ?? "ON_TRACK"),
    };
    if (id) {
      const archive = formData.get("archive");
      await changeProjectUpdate(
        teamId,
        projectId,
        id,
        actor.user.id,
        actor.membership.role,
        {
          ...(archive === null ? data : { archived: archive === "true" }),
          expectedUpdatedAt: formData.get("expectedUpdatedAt"),
        },
      );
    } else await addProjectUpdate(teamId, projectId, actor.user.id, data);
    redirect(`/t/${teamSlug}/projects/${projectId}`);
  }

  async function addDependency(formData: FormData) {
    "use server";
    const currentMember = await requireTeamBySlug(teamSlug, "MEMBER");
    if (currentMember.team.id !== teamId) notFound();
    const dependsOnId = String(formData.get("dependsOnId") ?? "");

    if (!dependsOnId) return;
    try {
      await dependencyService.addDependency(
        teamId,
        projectId,
        dependsOnId,
        currentMember.membership.role,
      );
    } catch {
      // A loop, duplicate or unknown project: the list below simply stays as it was.
    }
    redirect(`/t/${teamSlug}/projects/${projectId}`);
  }

  async function removeDependency(formData: FormData) {
    "use server";
    const currentMember = await requireTeamBySlug(teamSlug, "MEMBER");
    if (currentMember.team.id !== teamId) notFound();
    await dependencyService.removeDependency(
      teamId,
      projectId,
      String(formData.get("dependsOnId") ?? ""),
      currentMember.membership.role,
    );
    redirect(`/t/${teamSlug}/projects/${projectId}`);
  }

  async function removeProject() {
    "use server";
    const currentMember = await requireTeamBySlug(teamSlug, "ADMIN");
    if (currentMember.team.id !== teamId) notFound();
    await projectsService.deleteProject(teamId, projectId);
    redirect(`/t/${teamSlug}/projects`);
  }

  async function addMilestone(formData: FormData) {
    "use server";
    const currentMember = await requireTeamBySlug(teamSlug, "MEMBER");
    if (currentMember.team.id !== teamId) notFound();
    const name = String(formData.get("name") ?? "").trim();

    if (!name) return;
    const targetRaw = String(formData.get("targetDate") ?? "");

    await projectsService.createMilestone(teamId, projectId, {
      name,
      targetDate: targetRaw ? new Date(targetRaw) : null,
    });
    redirect(`/t/${teamSlug}/projects/${projectId}`);
  }

  async function editMilestone(data: FormData) {
    "use server";
    const current = await requireTeamBySlug(teamSlug, "MEMBER");
    if (current.team.id !== teamId) notFound();
    await projectsService.updateMilestone(teamId, projectId, String(data.get("id")), {
      name: data.get("name"), targetDate: data.get("targetDate") || null,
    });
    revalidatePath("/t/" + teamSlug + "/projects/" + projectId);
  }

  async function removeMilestone(formData: FormData) {
    "use server";
    const currentMember = await requireTeamBySlug(teamSlug, "MEMBER");
    if (currentMember.team.id !== teamId) notFound();
    await projectsService.deleteMilestone(
      teamId,
      projectId,
      String(formData.get("id") ?? ""),
    );
    redirect(`/t/${teamSlug}/projects/${projectId}`);
  }

  async function saveProject(formData: FormData) {
    "use server";
    const currentMember = await requireTeamBySlug(teamSlug, "MEMBER");
    if (currentMember.team.id !== teamId) notFound();
    const targetRaw = String(formData.get("targetDate") ?? "");
    const startRaw = String(formData.get("startDate") ?? "");
    const leadId = String(formData.get("leadId") ?? "");
    const initiativeId = String(formData.get("initiativeId") ?? "");

    const statusIdRaw = String(formData.get("statusId") ?? "").trim();
    const statusRaw = String(formData.get("status") ?? "").trim();

    await projectsService.updateProject(teamId, projectId, {
      name: String(formData.get("name") ?? ""),
      summary: String(formData.get("summary") ?? ""),
      ...(statusIdRaw
        ? { statusId: statusIdRaw }
        : { status: statusRaw || "BACKLOG" }),
      leadId: leadId || null,
      initiativeId: initiativeId || null,
      initiativeIds: formData.getAll("initiativeIds").map(String),
      revision: Number(formData.get("revision")),
      startDate: startRaw ? new Date(startRaw) : null,
      targetDate: targetRaw ? new Date(targetRaw) : null,
    });
    redirect(`/t/${teamSlug}/projects/${projectId}`);
  }

  return (
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        actions={
          <>
            {canAdmin && project.teamId === teamId && (
              <PlanningArchiveButton
                teamId={teamCtx.team.id}
                kind="project"
                id={projectId}
                archived={Boolean(project.archivedAt)}
              />
            )}
            <FavoriteButton
              initial={starred.has(projectId)}
              kind="project"
              targetId={projectId}
              teamSlug={teamSlug}
            />
          </>
        }
        description={`${project.customStatus?.name ?? project.status.replaceAll("_", " ")} · ${percent}% · ${project.issues.length} issues`}
        title={project.name}
      />
      <div className="flex flex-1 flex-col lg:flex-row">
        <div className="min-w-0 flex-1 border-b border-separator lg:border-b-0 lg:border-r">
          {resources && resources.initiativeLinks.length > 0 && (
            <section className="border-b border-separator px-4 py-3">
              <h2 className="text-[12px] font-medium text-muted">
                Initiatives
              </h2>
              <ul>
                {resources.initiativeLinks.map(({ initiative }) => (
                  <li key={initiative.id} className="text-[13px]">
                    {initiative.name}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {resources && resources.files.length > 0 && (
            <section className="border-b border-separator px-4 py-3">
              <h2 className="mb-2 text-[12px] font-medium text-muted">
                Files and links
              </h2>
              <ul className="space-y-2">
                {resources.files.map((file) => (
                  <li key={file.id}>
                    <a
                      className="text-[13px] text-accent hover:underline"
                      href={file.url}
                      rel="noopener noreferrer"
                    >
                      {file.name}
                    </a>
                    {file.size !== null && (
                      <span className="ml-2 text-[12px] text-muted">
                        {Math.ceil(file.size / 1024)} KB
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="border-b border-separator px-4 py-3">
            <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-muted">
              Documents
            </h2>
            <ul className="mb-3 space-y-3 text-[13px]">
              {projectDocs.map((doc) => (
                <li key={doc.id}>
                  <p className="font-medium">{doc.title}</p>
                  <div className="mt-1">
                    <MarkdownBody text={doc.body} />
                  </div>
                  <UpdateDocumentForm
                    body={doc.body}
                    documentId={doc.id}
                    lockProjectId={projectId}
                    redirectTo={`/t/${teamSlug}/projects/${projectId}`}
                    teamId={teamId}
                    teamSlug={teamSlug}
                    title={doc.title}
                  />
                  <form action={deleteDocumentAction} className="mt-2">
                    <input name="documentId" type="hidden" value={doc.id} />
                    <input
                      name="redirectTo"
                      type="hidden"
                      value={`/t/${teamSlug}/projects/${projectId}`}
                    />
                    <input name="teamSlug" type="hidden" value={teamSlug} />
                    <Button
                      className="h-7 text-[12px]"
                      size="sm"
                      type="submit"
                      variant="danger"
                    >
                      Delete
                    </Button>
                  </form>
                </li>
              ))}
              {projectDocs.length === 0 ? (
                <li className="text-muted">None yet.</li>
              ) : null}
            </ul>
            <CreateDocumentForm
              hiddenProjectId={projectId}
              redirectTo={`/t/${teamSlug}/projects/${projectId}`}
              teamSlug={teamSlug}
            />
            <div className="mt-5 border-t border-separator pt-4">
              <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-muted">
                Timeline
              </h2>
              <ul className="space-y-1 text-[13px]">
                {[
                  ...updates.map((update) => ({
                    at: update.createdAt,
                    label: update.body,
                  })),
                  ...project.milestones
                    .filter((milestone) => milestone.targetDate)
                    .map((milestone) => ({
                      at: milestone.targetDate!,
                      label: milestone.name,
                    })),
                ]
                  .sort((a, b) => a.at.getTime() - b.at.getTime())
                  .map((item) => (
                    <li key={item.label + item.at.toISOString()}>
                      <span className="text-muted">
                        {item.at.toISOString().slice(0, 10)}
                      </span>
                      <span className="text-muted"> · </span>
                      {item.label}
                    </li>
                  ))}
              </ul>
            </div>
            <div className="mt-5 border-t border-separator pt-4">
              <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-muted">
                Issues
              </h2>
              <div className="divide-y divide-separator">
                {[
                  ...project.milestones.map((milestone) => ({
                    id: milestone.id,
                    name: milestone.name,
                    issues: project.issues.filter(
                      (issue) => issue.milestoneId === milestone.id,
                    ),
                  })),
                  {
                    id: "none",
                    name: "No milestone",
                    issues: project.issues.filter(
                      (issue) => !issue.milestoneId,
                    ),
                  },
                ]
                  // An empty milestone header above a populated "No milestone"
                  // group reads as a parent/child pair — only show real groups.
                  .filter((group) => group.issues.length > 0)
                  .map((group) => (
                    <div key={group.id} className="py-2">
                      <p className="px-1 text-[11px] uppercase tracking-wide text-muted">
                        {group.name}
                      </p>
                      {group.issues.map((issue) => (
                        <NextLink
                          key={issue.id}
                          className="flex h-[var(--row-h)] items-center gap-3 text-[13px] hover:bg-default/40"
                          href={`/t/${teamSlug}/issues/${issue.number}`}
                        >
                          <span className="w-16 shrink-0 font-mono text-[11px] text-muted">
                            {issueKeyFor(teamCtx.team, issue.number)}
                          </span>
                          <span
                            className="min-w-0 flex-1 truncate font-medium"
                            title={issue.title}
                          >
                            {issue.title}
                          </span>
                          <StatusChip status={issue.status} />
                        </NextLink>
                      ))}
                    </div>
                  ))}
                {project.issues.length === 0 ? (
                  <p className="py-4 text-[13px] text-muted">
                    No issues in this project yet.
                  </p>
                ) : null}
              </div>
            </div>
          </section>
          <section className="border-b border-separator px-4 py-3">
            <h2 id="updates" className="mb-2 text-[12px] font-medium uppercase tracking-wide text-muted">
              Updates
            </h2>
 {canEdit&&!project.archivedAt&&<PlanningUpdatePreferences teamId={teamId} teamSlug={teamSlug} resource={{kind:"project",id:projectId}}/>}
            {canEdit &&project.teamId===teamId&& <PostProjectUpdateForm action={postUpdate} />}
            <ul className="mt-3 divide-y divide-separator text-[13px]">
              {updates.map((update) => (
                <li id={update.id} key={update.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">
                      {
                        {
                          ON_TRACK: "On track",
                          AT_RISK: "At risk",
                          OFF_TRACK: "Off track",
                        }[update.health]
                      }
                    </span>
                    <span className="text-xs text-muted">
                      {update.author.name ?? update.author.email} ·{" "}
                      {update.createdAt.toLocaleDateString()}
                      {update.editedAt ? " · edited" : ""}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words">
                    {update.body}
                  </p>
                  {canEdit &&
                    ((canAdmin && project.teamId === teamId) || update.authorId === teamCtx.user.id) && (
                      <details>
                        <summary className="cursor-pointer text-xs text-muted">
                          Edit or archive
                        </summary>
                        <PostProjectUpdateForm
                          action={postUpdate}
                          update={{
                            id: update.id,
                            body: update.body,
                            health: update.health,
                            updatedAt: update.updatedAt.toISOString(),
                          }}
                        />
                        <form action={postUpdate} className="mt-2">
                          <input type="hidden" name="id" value={update.id} />
                          <input type="hidden" name="archive" value="true" />
                          <input
                            type="hidden"
                            name="expectedUpdatedAt"
                            value={update.updatedAt.toISOString()}
                          />
                          <Button type="submit" variant="ghost" size="sm">
                            Archive update
                          </Button>
                        </form>
                      </details>
                    )}
                </li>
              ))}
            </ul>
            {!!archivedUpdates.length && (
              <details className="mt-3 text-[13px]">
                <summary className="cursor-pointer text-muted">
                  Archived updates ({archivedUpdates.length})
                </summary>
                {archivedUpdates.map((update) => (
                  <form
                    key={update.id}
                    action={postUpdate}
                    className="flex items-center justify-between gap-3 border-b border-separator py-2"
                  >
                    <p className="min-w-0 break-words">{update.body}</p>
                    <input type="hidden" name="id" value={update.id} />
                    <input type="hidden" name="archive" value="false" />
                    <input
                      type="hidden"
                      name="expectedUpdatedAt"
                      value={update.updatedAt.toISOString()}
                    />
                    <Button type="submit" size="sm" variant="ghost">
                      Restore
                    </Button>
                  </form>
                ))}
              </details>
            )}
          </section>
          <section className="border-b border-separator px-4 py-3">
            <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-muted">
              Dependencies
            </h2>
            {conflicts.map((item) => (
              <p
                key={item.dependsOnId + item.kind}
                className="mb-1 text-[12px] text-warning"
              >
                {item.message}
              </p>
            ))}
            <p className="text-[11px] uppercase tracking-wide text-muted">
              Depends on
            </p>
            <ul className="mb-2 space-y-1 text-[13px]">
              {waitsOn.map((dep) => (
                <li key={dep.id} className="flex items-center gap-2">
                  <NextLink
                    className="flex-1 hover:text-accent"
                    href={`/t/${teamSlug}/projects/${dep.dependsOnId}`}
                  >
                    {dep.dependsOnName}
                  </NextLink>
                  {canEdit ? (
                    <form action={removeDependency}>
                      <input
                        name="dependsOnId"
                        type="hidden"
                        value={dep.dependsOnId}
                      />
                      <Button
                        className="h-7 text-[12px]"
                        size="sm"
                        type="submit"
                        variant="danger"
                      >
                        Remove
                      </Button>
                    </form>
                  ) : null}
                </li>
              ))}
              {waitsOn.length === 0 ? (
                <li className="text-muted">Nothing.</li>
              ) : null}
            </ul>
            <p className="text-[11px] uppercase tracking-wide text-muted">
              Blocks
            </p>
            <ul className="space-y-1 text-[13px]">
              {blocks.map((dep) => (
                <li key={dep.id}>
                  <NextLink
                    className="hover:text-accent"
                    href={`/t/${teamSlug}/projects/${dep.projectId}`}
                  >
                    {dep.projectName}
                  </NextLink>
                </li>
              ))}
              {blocks.length === 0 ? (
                <li className="text-muted">Nothing.</li>
              ) : null}
            </ul>
            {canEdit ? (
              <AddDependencyForm
                action={addDependency}
                options={dependencyOptions}
              />
            ) : null}
          </section>
          <section className="px-4 py-3">
            <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-muted">
              Milestones
            </h2>
            <ul className="space-y-1 text-[13px]">
              {project.milestones.map((m) => (
                <li key={m.id} className="flex items-center gap-2 text-muted">
                  <span className="flex-1">
                    {m.name}
                    {m.targetDate
                      ? ` · ${m.targetDate.toISOString().slice(0, 10)}`
                      : ""}
                  </span>
                  {canEdit && project.teamId === teamId && !project.archivedAt && <>
                  <details className="text-xs">
                    <summary className="cursor-pointer">Edit</summary>
                    <form action={editMilestone} className="mt-2 grid gap-2">
                      <input name="id" type="hidden" value={m.id} />
                      <input className="rounded-md border border-separator bg-background p-2" aria-label="Milestone name" name="name" required maxLength={120} defaultValue={m.name} />
                      <input className="rounded-md border border-separator bg-background p-2" aria-label="Target date" type="date" name="targetDate" defaultValue={m.targetDate?.toISOString().slice(0,10)} />
                      <Button type="submit">Save milestone</Button>
                    </form>
                  </details>
                  <form action={removeMilestone}>
                    <input name="id" type="hidden" value={m.id} />
                    <Button
                      className="h-7 text-[12px]"
                      size="sm"
                      type="submit"
                      variant="danger"
                    >
                      Delete
                    </Button>
                  </form>
                  </>}
                </li>
              ))}
            </ul>
            {canEdit && project.teamId === teamId && !project.archivedAt && <AddMilestoneForm action={addMilestone} />}
          </section>
        </div>
        <aside className="w-full shrink-0 px-4 py-3 lg:w-72">
          <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted">
            Properties
          </p>
          {canEdit && project.teamId === teamId ? (
            <ProjectSettingsForm
              key={project.revision}
              action={saveProject}
              projectStates={projectStates.map((s) => ({
                id: s.id,
                label: s.name,
              }))}
              initiatives={initiatives}
              members={members}
              project={project}
            />
          ) : (
            <p className="text-sm text-muted">
              {project.status.toLowerCase().replaceAll("_", " ")} ·{" "}
              {project.lead?.name || "No lead"}
            </p>
          )}
          <p className="mt-4 mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">
            Teams
          </p>
          <ul className="space-y-1 text-[13px]">
            <li className="flex items-center gap-2">
              <span className="font-medium text-foreground">
                {project.team.name}
              </span>
              <span className="text-[11px] text-muted">Owner</span>
            </li>
            {project.contributors.map((entry) => (
              <li key={entry.team.id} className="text-foreground">
                {entry.team.name}
                {canAdmin && project.teamId === teamId && (
                  <form
                    className="inline"
                    action={unlinkProjectTeamAction.bind(
                      null,
                      teamSlug,
                      projectId,
                    )}
                  >
                    <button
                      name="teamId"
                      value={entry.team.id}
                      className="ml-2 text-xs text-muted hover:underline"
                      aria-label={"Unlink " + entry.team.name}
                    >
                      Unlink
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
          {canAdmin && project.teamId === teamId && candidates.length ? (
            <form
              action={linkProjectTeamAction.bind(null, teamSlug, projectId)}
              className="mt-4 space-y-2 text-sm"
            >
              <SelectField
                fullWidth
                hideLabel
                className="w-full"
                label="Contributing team"
                name="teamId"
                options={candidates.map((team) => ({
                  id: team.id,
                  label: team.name,
                }))}
                placeholder="Contributing team"
                size="sm"
              />
              <Button
                className="h-7 w-full text-[12px]"
                size="sm"
                type="submit"
              >
                Link team
              </Button>
            </form>
          ) : null}
          {canAdmin && project.teamId === teamId ? (
            <form action={removeProject} className="mt-4">
              <ConfirmDelete
                submit
                label="Delete project"
                prompt="Delete project? Its issues are kept."
                size="sm"
                triggerClassName="h-7 text-[12px]"
              />
            </form>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
