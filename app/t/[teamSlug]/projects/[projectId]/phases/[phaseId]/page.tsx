import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { agentContextEnabled, phasesEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/db";
import { requireTeamBySlug } from "@/lib/rbac";
import { listTeamDocumentsForPrincipal } from "@/lib/services/knowledge-pages";
import {
  addPhaseRequirement,
  deletePhase,
  evaluatePhase,
  phaseReport,
  recordGateApproval,
  removePhaseRequirement,
  satisfyRequirement,
  transitionPhase,
  updatePhase,
  updatePhaseScope,
} from "@/lib/services/phases";

/**
 * Phase management: goal and dates, ordering, gate requirements (add, satisfy
 * evidence, remove), named approvals, scope in/out with baseline drift, and
 * transitions with the gate evaluation up front — admins can override blockers
 * with a mandatory reason. Every action flows through the phases service, so
 * the API, MCP, and this UI stay in lockstep.
 */
export default async function PhaseDetailPage({
  params,
}: {
  params: Promise<{ teamSlug: string; projectId: string; phaseId: string }>;
}) {
  if (!phasesEnabled()) notFound();
  const { teamSlug, projectId, phaseId } = await params;
  let ctx;

  try {
    ctx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const teamId = ctx.team.id;
  const canEdit = ctx.membership.role !== "GUEST";
  const isAdmin =
    ctx.membership.role === "ADMIN" || ctx.membership.role === "OWNER";

  const phase = await prisma.projectPhase.findFirst({
    where: { id: phaseId, projectId, teamId },
    include: {
      requirements: {
        orderBy: { createdAt: "asc" },
        include: {
          issue: { select: { number: true, title: true, status: true } },
          dependsOnPhase: { select: { name: true } },
          document: { select: { title: true } },
          milestone: { select: { name: true } },
        },
      },
    },
  });

  if (!phase) notFound();
  const phasePosition = phase.position;

  const [
    report,
    evaluation,
    projectIssues,
    milestones,
    phases,
    documents,
    members,
  ] = await Promise.all([
    phaseReport(phaseId, teamId),
    evaluatePhase(phaseId, teamId),
    prisma.issue.findMany({
      where: { projectId, archivedAt: null },
      select: {
        id: true,
        number: true,
        title: true,
        status: true,
        phaseId: true,
      },
      orderBy: { number: "asc" },
    }),
    prisma.milestone.findMany({
      where: { projectId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.projectPhase.findMany({
      where: { projectId, teamId },
      select: { id: true, name: true, position: true },
      orderBy: { position: "asc" },
    }),
    // Document targets for gate requirements go through the knowledge policy —
    // a restricted page's title is itself information.
    listTeamDocumentsForPrincipal(teamId, {
      type: "user",
      userId: ctx.user.id!,
    }).then((rows) => rows.map((row) => ({ id: row.id, title: row.title }))),
    prisma.membership.findMany({
      where: { teamId },
      include: { user: { select: { id: true, name: true } } },
    }),
  ]);

  const memberName = new Map(
    members.map((m) => [m.user.id, m.user.name ?? "Unknown"]),
  );
  const inPhase = projectIssues.filter((issue) => issue.phaseId === phaseId);
  const outOfPhase = projectIssues.filter((issue) => issue.phaseId === null);
  const back = `/t/${teamSlug}/projects/${projectId}/phases/${phaseId}`;

  async function editAction(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    await updatePhase(phaseId, actor.team.id, {
      name: String(formData.get("name") ?? ""),
      goal: String(formData.get("goal") ?? ""),
      startDate: formData.get("startDate")
        ? new Date(String(formData.get("startDate")))
        : null,
      endDate: formData.get("endDate")
        ? new Date(String(formData.get("endDate")))
        : null,
    });
    redirect(back);
  }

  async function moveAction(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    await updatePhase(phaseId, actor.team.id, {
      position: phasePosition + Number(formData.get("delta") ?? 0),
    });
    redirect(back);
  }

  async function addRequirementAction(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    await addPhaseRequirement(phaseId, actor.team.id, {
      type: String(formData.get("type") ?? ""),
      issueId: (formData.get("issueId") as string) || undefined,
      milestoneId: (formData.get("milestoneId") as string) || undefined,
      documentId: (formData.get("documentId") as string) || undefined,
      dependsOnPhaseId:
        (formData.get("dependsOnPhaseId") as string) || undefined,
      approverId: (formData.get("approverId") as string) || undefined,
      label: String(formData.get("label") ?? "") || undefined,
    } as never);
    redirect(back);
  }

  async function removeRequirementAction(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    await removePhaseRequirement(
      phaseId,
      actor.team.id,
      String(formData.get("requirementId") ?? ""),
    );
    redirect(back);
  }

  async function satisfyAction(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    await satisfyRequirement(
      actor.user.id!,
      phaseId,
      actor.team.id,
      String(formData.get("requirementId") ?? ""),
    );
    redirect(back);
  }

  async function approvalAction(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    await recordGateApproval(
      phaseId,
      actor.team.id,
      String(formData.get("kind") ?? "start") as "start" | "complete",
      actor.user.id!,
      { userId: actor.user.id!, role: actor.membership.role },
      String(formData.get("note") ?? "") || undefined,
    );
    redirect(back);
  }

  async function transitionAction(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    await transitionPhase(
      actor.user.id!,
      phaseId,
      actor.team.id,
      String(formData.get("to") ?? "") as never,
      {
        role: actor.membership.role,
        reason: String(formData.get("reason") ?? "") || undefined,
        override: formData.get("override") === "1",
      },
    );
    redirect(back);
  }

  async function scopeAddAction(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    await updatePhaseScope({
      workspaceId: actor.team.workspaceId,
      teamId: actor.team.id,
      phaseId,
      addIssueIds: [String(formData.get("issueId") ?? "")],
      removeIssueIds: [],
    });
    redirect(back);
  }

  async function scopeRemoveAction(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    await updatePhaseScope({
      workspaceId: actor.team.workspaceId,
      teamId: actor.team.id,
      phaseId,
      addIssueIds: [],
      removeIssueIds: [String(formData.get("issueId") ?? "")],
    });
    redirect(back);
  }

  /** Admins only: deleting removes the phase and its gate requirements. */
  async function deletePhaseAction() {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");

    if (
      actor.membership.role !== "ADMIN" &&
      actor.membership.role !== "OWNER"
    ) {
      throw new Error("Only admins can delete phases");
    }
    await deletePhase(phaseId, actor.team.id, actor.membership.role);
    redirect(`/t/${teamSlug}/projects/${projectId}/phases`);
  }

  const statusPill: Record<string, string> = {
    PLANNED: "border-separator bg-surface text-muted",
    ACTIVE: "border-accent/40 bg-accent-soft text-accent-soft-foreground",
    COMPLETED: "border-success/40 bg-success-soft text-success-soft-foreground",
    CANCELLED: "border-danger/40 bg-danger-soft text-danger-soft-foreground",
  };
  const input =
    "h-8 min-w-0 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground";
  const button =
    "h-8 rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground hover:bg-default";
  const card = "rounded-xl border border-separator bg-overlay p-4 shadow-sm";
  const cardTitle =
    "text-[12px] font-semibold uppercase tracking-wider text-muted";

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6 md:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <NextLink
            className="text-[12px] text-accent hover:underline"
            href={`/t/${teamSlug}/projects/${projectId}/phases`}
          >
            ← Phases
          </NextLink>
          <h1 className="mt-1 flex flex-wrap items-center gap-2.5 text-[18px] font-semibold text-foreground">
            {phase.name}
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusPill[phase.status] ?? ""}`}
            >
              {phase.status.toLowerCase()}
            </span>
          </h1>
          {phase.goal ? (
            <p className="mt-1 whitespace-pre-wrap text-[13px] text-muted">
              {phase.goal}
            </p>
          ) : null}
          <p className="mt-1 text-[12px] tabular-nums text-muted">
            {evaluation.progress.issuesDone}/{evaluation.progress.issuesTotal}{" "}
            issues done · {evaluation.blockers.length} blocker
            {evaluation.blockers.length === 1 ? "" : "s"}
            {report.baselineCapturedAt
              ? ` · baseline ${report.baselineCapturedAt.toISOString().slice(0, 10)}`
              : ""}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {agentContextEnabled() ? (
            <a
              className={button}
              href={`/t/${teamSlug}/agent/brief?kind=phase&id=${phase.id}`}
            >
              Agent brief
            </a>
          ) : null}
          {canEdit ? (
            <>
              <form action={moveAction}>
                <input name="delta" type="hidden" value={-1} />
                <button className={button} title="Move earlier" type="submit">
                  ↑
                </button>
              </form>
              <form action={moveAction}>
                <input name="delta" type="hidden" value={1} />
                <button className={button} title="Move later" type="submit">
                  ↓
                </button>
              </form>
            </>
          ) : null}
        </div>
      </div>

      {canEdit ? (
        <form
          action={editAction}
          className={`${card} flex flex-wrap items-end gap-2`}
        >
          <label className="min-w-[180px] flex-1 text-[11px] text-muted">
            Name
            <input
              className={`${input} mt-1 w-full`}
              defaultValue={phase.name}
              name="name"
            />
          </label>
          <label className="min-w-[220px] flex-[2] text-[11px] text-muted">
            Goal (Markdown)
            <input
              className={`${input} mt-1 w-full`}
              defaultValue={phase.goal}
              name="goal"
            />
          </label>
          <label className="text-[11px] text-muted">
            Start
            <input
              className={`${input} mt-1 w-full`}
              defaultValue={phase.startDate?.toISOString().slice(0, 10) ?? ""}
              name="startDate"
              type="date"
            />
          </label>
          <label className="text-[11px] text-muted">
            End
            <input
              className={`${input} mt-1 w-full`}
              defaultValue={phase.endDate?.toISOString().slice(0, 10) ?? ""}
              name="endDate"
              type="date"
            />
          </label>
          <button
            className={`${button} bg-accent text-accent-foreground`}
            type="submit"
          >
            Save
          </button>
        </form>
      ) : null}

      {canEdit &&
      phase.status !== "COMPLETED" &&
      phase.status !== "CANCELLED" ? (
        <section className={card}>
          <h2 className={cardTitle}>Transitions</h2>
          {phase.status === "PLANNED" ? (
            <form action={transitionAction} className="mt-2">
              <input name="to" type="hidden" value="ACTIVE" />
              <button
                className="h-8 rounded-md bg-accent px-2.5 text-[12px] font-medium text-accent-foreground"
                type="submit"
              >
                Activate (captures baseline)
              </button>
            </form>
          ) : null}
          {phase.status === "ACTIVE" ? (
            <form action={transitionAction} className="mt-2 space-y-2">
              <input name="to" type="hidden" value="COMPLETED" />
              {evaluation.blockers.length > 0 ? (
                <ul className="list-disc space-y-1 pl-5 text-[12px] text-warning">
                  {evaluation.blockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12px] text-success">
                  Gate ready — no blockers.
                </p>
              )}
              {isAdmin && evaluation.blockers.length > 0 ? (
                <label className="block text-[12px] text-muted">
                  <input
                    className="mr-1.5 accent-accent"
                    name="override"
                    type="checkbox"
                    value="1"
                  />
                  Override blockers (admin; audited)
                </label>
              ) : null}
              {isAdmin ? (
                <input
                  className={`${input} w-full`}
                  name="reason"
                  placeholder="Override reason (required to override)"
                />
              ) : null}
              <button className={button} type="submit">
                Complete phase
              </button>
            </form>
          ) : null}
        </section>
      ) : null}

      <section className={card}>
        <h2 className={cardTitle}>Gate requirements</h2>
        {phase.requirements.length === 0 ? (
          <p className="mt-2 text-[12px] text-muted">
            No requirements yet — an empty gate passes.
          </p>
        ) : (
          <ul className="mt-2 space-y-2 text-[12px]">
            {phase.requirements.map((requirement) => {
              const evaluated = evaluation.requirements.find(
                (row) => row.id === requirement.id,
              );
              const target = requirement.issue
                ? `#${requirement.issue.number} ${requirement.issue.title}`
                : (requirement.milestone?.name ??
                  requirement.document?.title ??
                  requirement.dependsOnPhase?.name ??
                  requirement.label ??
                  (requirement.approverId
                    ? (memberName.get(requirement.approverId) ?? "approver")
                    : ""));

              return (
                <li
                  key={requirement.id}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="text-foreground">
                    <span className="font-medium">
                      {requirement.type.toLowerCase()}
                    </span>{" "}
                    {target}
                    {evaluated?.satisfied ? (
                      <span className="ml-2 text-success">satisfied</span>
                    ) : evaluated?.blocker ? (
                      <span className="ml-2 text-warning">
                        — {evaluated.blocker}
                      </span>
                    ) : null}
                  </span>
                  {canEdit ? (
                    <span className="flex items-center gap-2">
                      {requirement.type === "EVIDENCE" &&
                      !requirement.satisfiedAt ? (
                        <form action={satisfyAction}>
                          <input
                            name="requirementId"
                            type="hidden"
                            value={requirement.id}
                          />
                          <button className={button} type="submit">
                            Mark evidence provided
                          </button>
                        </form>
                      ) : null}
                      <form action={removeRequirementAction}>
                        <input
                          name="requirementId"
                          type="hidden"
                          value={requirement.id}
                        />
                        <button className={button} type="submit">
                          Remove
                        </button>
                      </form>
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {canEdit ? (
          <form
            action={addRequirementAction}
            className="mt-3 flex flex-wrap items-end gap-2 border-t border-separator pt-3"
          >
            <label className="text-[11px] text-muted">
              Type
              <select
                className={`${input} mt-1 w-[130px]`}
                defaultValue="ISSUE"
                name="type"
              >
                {[
                  "ISSUE",
                  "FEATURE",
                  "MILESTONE",
                  "DOCUMENT",
                  "DEPENDENCY",
                  "EVIDENCE",
                  "APPROVAL",
                ].map((type) => (
                  <option key={type} value={type}>
                    {type.toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
            {(
              [
                [
                  "issueId",
                  "Issue / feature",
                  projectIssues.map((issue) => ({
                    value: issue.id,
                    label: `#${issue.number} ${issue.title}`,
                  })),
                ],
                [
                  "milestoneId",
                  "Milestone",
                  milestones.map((milestone) => ({
                    value: milestone.id,
                    label: milestone.name,
                  })),
                ],
                [
                  "documentId",
                  "Document",
                  documents.map((document) => ({
                    value: document.id,
                    label: document.title,
                  })),
                ],
                [
                  "dependsOnPhaseId",
                  "Depends on phase",
                  phases
                    .filter((other) => other.id !== phase.id)
                    .map((other) => ({ value: other.id, label: other.name })),
                ],
                [
                  "approverId",
                  "Approver",
                  members.map((member) => ({
                    value: member.user.id,
                    label: member.user.name ?? "Unknown",
                  })),
                ],
              ] as Array<
                [string, string, Array<{ value: string; label: string }>]
              >
            ).map(([name, label, options]) => (
              <label key={name} className="text-[11px] text-muted">
                {label}
                <select
                  className={`${input} mt-1 max-w-[200px]`}
                  defaultValue=""
                  name={name}
                >
                  <option value="">—</option>
                  {options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label className="text-[11px] text-muted">
              Evidence label
              <input
                className={`${input} mt-1 w-[160px]`}
                name="label"
                placeholder="e.g. load-test report"
              />
            </label>
            <button className={button} type="submit">
              Add requirement
            </button>
          </form>
        ) : null}
      </section>

      <section className={card}>
        <h2 className={cardTitle}>Approvals</h2>
        {report.approvals.length === 0 ? (
          <p className="mt-2 text-[12px] text-muted">
            No gate approvals recorded.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5 text-[12px]">
            {report.approvals.map((approval) => (
              <li key={approval.id} className="text-foreground">
                <span className="font-medium">{approval.kind}</span> ·{" "}
                {memberName.get(approval.approverId) ?? "unknown"}
                {approval.approvedAt ? (
                  <span className="ml-2 text-success">
                    approved {approval.approvedAt.toISOString().slice(0, 10)}
                  </span>
                ) : (
                  <span className="ml-2 text-muted">pending</span>
                )}
                {approval.note ? (
                  <span className="ml-2 text-muted">— {approval.note}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canEdit ? (
          <form
            action={approvalAction}
            className="mt-3 flex flex-wrap items-end gap-2 border-t border-separator pt-3"
          >
            <label className="text-[11px] text-muted">
              Kind
              <select
                className={`${input} mt-1 w-[130px]`}
                defaultValue="start"
                name="kind"
              >
                <option value="start">start</option>
                <option value="complete">complete</option>
              </select>
            </label>
            <label className="text-[11px] text-muted">
              Note
              <input
                className={`${input} mt-1 w-[240px]`}
                name="note"
                placeholder="optional"
              />
            </label>
            <button className={button} type="submit">
              Record my approval
            </button>
          </form>
        ) : null}
      </section>

      <section className={card}>
        <h2 className={cardTitle}>Scope</h2>
        {report.drift ? (
          <p className="mt-2 text-[12px] text-muted">
            Since baseline: +{report.drift.scopeAdded.length} added · −
            {report.drift.scopeRemoved.length} removed
          </p>
        ) : (
          <p className="mt-2 text-[12px] text-muted">
            Baseline drift reports appear once the phase is activated.
          </p>
        )}
        <ul className="mt-2 space-y-1.5 text-[12px]">
          {inPhase.map((issue) => (
            <li
              key={issue.id}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span className="text-foreground">
                #{issue.number} {issue.title}
                <span className="ml-2 text-muted">
                  {issue.status.toLowerCase()}
                </span>
              </span>
              {canEdit ? (
                <form action={scopeRemoveAction}>
                  <input name="issueId" type="hidden" value={issue.id} />
                  <button className={button} type="submit">
                    Remove from phase
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
        {canEdit && outOfPhase.length > 0 ? (
          <form
            action={scopeAddAction}
            className="mt-3 flex flex-wrap items-end gap-2 border-t border-separator pt-3"
          >
            <label className="text-[11px] text-muted">
              Add issue to this phase
              <select
                className={`${input} mt-1 max-w-[280px]`}
                defaultValue=""
                name="issueId"
              >
                <option value="">—</option>
                {outOfPhase.map((issue) => (
                  <option key={issue.id} value={issue.id}>
                    #{issue.number} {issue.title}
                  </option>
                ))}
              </select>
            </label>
            <button className={button} type="submit">
              Add to phase
            </button>
          </form>
        ) : null}
      </section>

      {isAdmin &&
      (phase.status === "PLANNED" || phase.status === "CANCELLED") ? (
        <section className={`${card} border-danger/40`}>
          <h2 className={cardTitle}>Danger zone</h2>
          <p className="mt-2 text-[12px] text-muted">
            Deleting removes this phase and its gate requirements. Only planned
            or cancelled phases with no issues can be deleted.
          </p>
          <form action={deletePhaseAction} className="mt-2">
            <button
              className="h-8 rounded-md border border-danger/40 bg-danger-soft px-3 text-[12px] font-medium text-danger-soft-foreground"
              type="submit"
            >
              Delete phase
            </button>
          </form>
        </section>
      ) : null}
    </div>
  );
}