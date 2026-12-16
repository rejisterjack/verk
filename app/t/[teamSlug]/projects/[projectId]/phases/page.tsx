import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronRightIcon } from "@heroicons/react/24/outline";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { agentContextEnabled, phasesEnabled } from "@/lib/feature-flags";
import { requireTeamBySlug } from "@/lib/rbac";
import { instantiatePhaseTemplate } from "@/lib/services/phase-templates";
import {
  createPhase,
  evaluatePhase,
  listPhases,
  projectPhaseAnalytics,
  transitionPhase,
} from "@/lib/services/phases";
import { prisma } from "@/lib/db";

export default async function ProjectPhasesPage({
  params,
}: {
  params: Promise<{ teamSlug: string; projectId: string }>;
}) {
  if (!phasesEnabled()) notFound();
  const { teamSlug, projectId } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const project = await prisma.project.findFirst({
    where: { id: projectId, teamId: teamCtx.team.id },
    select: { id: true, name: true },
  });

  if (!project) notFound();

  const canEdit = teamCtx.membership.role !== "GUEST";
  const teamId = teamCtx.team.id;
  const phases = await listPhases(projectId, teamId);
  const evaluations = await Promise.all(
    phases.map((phase) => evaluatePhase(phase.id, teamId).catch(() => null)),
  );
  const [analytics, templates] = await Promise.all([
    projectPhaseAnalytics(projectId, teamId).catch(() => null),
    prisma.phaseTemplate
      .findMany({
        where: { workspaceId: teamCtx.team.workspaceId },
        orderBy: { name: "asc" },
        select: { id: true, name: true, description: true },
      })
      .catch(() => []),
  ]);

  async function instantiateTemplateAction(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");
    const templateId = String(formData.get("templateId") ?? "");

    if (templateId) {
      await instantiatePhaseTemplate(
        ctx.user.id!,
        ctx.team.id,
        projectId,
        ctx.membership.role,
        templateId,
      );
    }
    redirect(`/t/${teamSlug}/projects/${projectId}/phases`);
  }

  /** Workspace admins: capture the project's current phases as a reusable template. */
  async function saveTemplateAction(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");
    const team = await prisma.team.findUnique({
      where: { id: ctx.team.id },
      select: { workspaceId: true },
    });
    const membership = team?.workspaceId
      ? await prisma.workspaceMember.findUnique({
          where: {
            workspaceId_userId: {
              workspaceId: team.workspaceId,
              userId: ctx.user.id!,
            },
          },
          select: { role: true },
        })
      : null;
    const { createPhaseTemplate } =
      await import("@/lib/services/phase-templates");

    await createPhaseTemplate(
      ctx.user.id!,
      team!.workspaceId!,
      membership?.role ?? null,
      {
        name: String(formData.get("name") ?? ""),
        description: String(formData.get("description") ?? ""),
        phases: phases.map((phase) => ({
          name: phase.name,
          goal: phase.goal,
        })),
      },
    );
    redirect(`/t/${teamSlug}/projects/${projectId}/phases`);
  }

  async function deleteTemplateAction(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");
    const team = await prisma.team.findUnique({
      where: { id: ctx.team.id },
      select: { workspaceId: true },
    });
    const membership = team?.workspaceId
      ? await prisma.workspaceMember.findUnique({
          where: {
            workspaceId_userId: {
              workspaceId: team.workspaceId,
              userId: ctx.user.id!,
            },
          },
          select: { role: true },
        })
      : null;
    const { deletePhaseTemplate } =
      await import("@/lib/services/phase-templates");

    await deletePhaseTemplate(
      team!.workspaceId!,
      membership?.role ?? null,
      String(formData.get("templateId") ?? ""),
    );
    redirect(`/t/${teamSlug}/projects/${projectId}/phases`);
  }

  async function createPhaseAction(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");

    await createPhase(
      projectId,
      ctx.team.id,
      ctx.user.id!,
      ctx.membership.role,
      {
        name: String(formData.get("name") ?? ""),
        goal: String(formData.get("goal") ?? ""),
      },
    );
    redirect(`/t/${teamSlug}/projects/${projectId}/phases`);
  }

  async function transitionAction(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");

    await transitionPhase(
      ctx.user.id!,
      String(formData.get("phaseId") ?? ""),
      ctx.team.id,
      String(formData.get("to") ?? "") as never,
      { role: ctx.membership.role },
    );
    redirect(`/t/${teamSlug}/projects/${projectId}/phases`);
  }

  const statusPill: Record<string, string> = {
    PLANNED: "border-separator bg-surface text-muted",
    ACTIVE: "border-accent/40 bg-accent-soft text-accent-soft-foreground",
    COMPLETED: "border-success/40 bg-success-soft text-success-soft-foreground",
    CANCELLED: "border-danger/40 bg-danger-soft text-danger-soft-foreground",
  };

  return (
    <div className="flex flex-col">
      <ViewToolbar
        actions={
          <>
            <NextLink
              className="rounded px-2 py-1 text-[12px] text-accent hover:bg-default"
              href={`/t/${teamSlug}/projects/${projectId}`}
            >
              ← {project.name}
            </NextLink>
            <NextLink
              className="rounded px-2 py-1 text-[12px] text-accent hover:bg-default"
              href={`/t/${teamSlug}/projects/${projectId}/roadmap`}
            >
              Roadmap
            </NextLink>
          </>
        }
        description="Ordered phases with evidence-based gates. Activate to capture a baseline; complete only when every requirement is satisfied."
        title="Phases"
      />
      <div className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 md:px-6">
        {canEdit ? (
          <form
            action={createPhaseAction}
            className="flex flex-wrap items-center gap-2 rounded-xl border border-separator bg-overlay p-4 shadow-sm"
          >
            <input
              required
              aria-label="Phase name"
              className="h-8 min-w-0 flex-1 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
              name="name"
              placeholder="New phase name"
            />
            <input
              aria-label="Goal (Markdown)"
              className="h-8 min-w-0 flex-1 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
              name="goal"
              placeholder="Goal (Markdown, optional)"
            />
            <button
              className="h-8 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent/90"
              type="submit"
            >
              Create phase
            </button>
          </form>
        ) : null}

        {canEdit && templates.length > 0 ? (
          <form
            action={instantiateTemplateAction}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-separator bg-surface/50 p-3"
          >
            <select
              aria-label="Phase template"
              className="h-8 min-w-0 flex-1 rounded-md border border-separator bg-background px-2 text-[13px] text-foreground"
              name="templateId"
            >
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
            <button
              className="h-8 rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground hover:bg-default"
              type="submit"
            >
              Create phases from template
            </button>
          </form>
        ) : null}

        {canEdit ? (
          <details className="group rounded-lg border border-separator bg-surface/50 p-3">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12px] font-medium text-muted transition-colors [&::-webkit-details-marker]:hidden hover:text-foreground">
              <ChevronRightIcon className="size-3 shrink-0 transition-transform group-open:rotate-90" />
              Manage templates
            </summary>
            <div className="mt-3 space-y-3">
              <form
                action={saveTemplateAction}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  required
                  aria-label="Template name"
                  className="h-8 min-w-[180px] flex-1 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
                  name="name"
                  placeholder="Template name (captures current phases)"
                />
                <input
                  aria-label="Template description"
                  className="h-8 min-w-[160px] flex-1 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
                  name="description"
                  placeholder="Description (optional)"
                />
                <button
                  className="h-8 rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground hover:bg-default"
                  type="submit"
                >
                  Save current phases as template
                </button>
              </form>
              {templates.length > 0 ? (
                <ul className="space-y-1.5 text-[12px]">
                  {templates.map((template) => (
                    <li
                      key={template.id}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="text-foreground">
                        {template.name}
                        {template.description ? (
                          <span className="ml-2 text-muted">
                            {template.description}
                          </span>
                        ) : null}
                      </span>
                      <form action={deleteTemplateAction}>
                        <input
                          name="templateId"
                          type="hidden"
                          value={template.id}
                        />
                        <button
                          className="text-[11px] font-medium text-danger hover:underline"
                          type="submit"
                        >
                          Delete
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12px] text-muted">
                  No templates yet — save the current phases as one.
                </p>
              )}
            </div>
          </details>
        ) : null}

        {phases.length === 0 ? (
          <EmptyState
            description="Phases are opt-in — create the first one to start gated planning."
            title="No phases yet"
          />
        ) : (
          <ol className="space-y-4">
            {phases.map((phase, index) => {
              const evaluation = evaluations[index];

              return (
                <li
                  key={phase.id}
                  className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5">
                        <span className="text-[12px] tabular-nums text-muted">
                          {index + 1}.
                        </span>
                        <h2 className="text-[16px] font-semibold text-foreground">
                          <NextLink
                            className="hover:text-accent hover:underline"
                            href={`/t/${teamSlug}/projects/${projectId}/phases/${phase.id}`}
                          >
                            {phase.name}
                          </NextLink>
                        </h2>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusPill[phase.status] ?? ""}`}
                        >
                          {phase.status.toLowerCase()}
                        </span>
                        {agentContextEnabled() ? (
                          <a
                            className="ml-auto text-[12px] text-accent hover:underline"
                            href={`/t/${teamSlug}/agent/brief?kind=phase&id=${phase.id}`}
                          >
                            Agent brief
                          </a>
                        ) : null}
                      </div>
                      {phase.goal ? (
                        <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-[12px] text-muted">
                          {phase.goal}
                        </p>
                      ) : null}
                      <p className="mt-1 text-[12px] tabular-nums text-muted">
                        {phase._count.issues}{" "}
                        {phase._count.issues === 1 ? "issue" : "issues"} ·{" "}
                        {phase.requirementStats.satisfied}/
                        {phase.requirementStats.total} requirements
                        {evaluation
                          ? ` · ${evaluation.progress.issuesDone}/${evaluation.progress.issuesTotal} done`
                          : ""}
                      </p>
                      {analytics
                        ? (() => {
                            const stats = analytics.phases.find(
                              (entry) => entry.phaseId === phase.id,
                            );

                            if (!stats) return null;

                            return (
                              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                                {stats.scope.overdue > 0 ? (
                                  <span className="rounded-full border border-danger/40 bg-danger-soft px-2 py-0.5 text-danger-soft-foreground">
                                    {stats.scope.overdue} overdue
                                  </span>
                                ) : null}
                                {stats.drift &&
                                stats.drift.added + stats.drift.removed > 0 ? (
                                  <span className="rounded-full border border-warning/40 bg-warning-soft px-2 py-0.5 text-warning-soft-foreground">
                                    drift +{stats.drift.added}/-
                                    {stats.drift.removed}
                                  </span>
                                ) : null}
                                {stats.requirements.total > 0 &&
                                stats.requirements.ready ? (
                                  <span className="rounded-full border border-success/40 bg-success-soft px-2 py-0.5 text-success-soft-foreground">
                                    gate ready
                                  </span>
                                ) : null}
                                {stats.approvals.complete > 0 ? (
                                  <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-muted">
                                    {stats.approvals.complete} approval
                                    {stats.approvals.complete === 1 ? "" : "s"}
                                  </span>
                                ) : null}
                              </p>
                            );
                          })()
                        : null}
                    </div>
                    {canEdit ? (
                      <div className="flex shrink-0 items-center gap-2">
                        {phase.status === "PLANNED" ? (
                          <form action={transitionAction}>
                            <input
                              name="phaseId"
                              type="hidden"
                              value={phase.id}
                            />
                            <input name="to" type="hidden" value="ACTIVE" />
                            <button
                              className="h-7 rounded-md bg-accent px-2.5 text-[12px] font-medium text-accent-foreground"
                              type="submit"
                            >
                              Activate
                            </button>
                          </form>
                        ) : null}
                        {phase.status === "ACTIVE" ? (
                          <form action={transitionAction}>
                            <input
                              name="phaseId"
                              type="hidden"
                              value={phase.id}
                            />
                            <input name="to" type="hidden" value="COMPLETED" />
                            <button
                              className="h-7 rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground hover:bg-default"
                              type="submit"
                            >
                              Complete
                            </button>
                          </form>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {evaluation && evaluation.requirements.length > 0 ? (
                    <ul className="space-y-1.5 text-[12px]">
                      {evaluation.requirements.map((req) => (
                        <li key={req.id} className="flex items-center gap-2">
                          <span
                            className={`inline-block h-1.5 w-1.5 rounded-full ${req.satisfied ? "bg-success" : "bg-warning"}`}
                          />
                          <span className="text-foreground">{req.label}</span>
                          <span className="text-muted">
                            {req.type.toLowerCase()}
                            {req.blocker ? ` — ${req.blocker}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
