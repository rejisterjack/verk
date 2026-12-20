import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronRightIcon } from "@heroicons/react/24/outline";

import { CreateDocumentForm } from "@/components/docs-forms";
import { EmptyState } from "@/components/empty-state";
import {
  CreateInitiativeForm,
  EditInitiativeForm,
} from "@/components/initiative-forms";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import { Input, Label, TextField } from "@/components/ui/form-controls";
import { createKeyResultAction } from "@/lib/actions/planning";
import { keyResultProgress } from "@/lib/key-results";
import { requireTeamBySlug } from "@/lib/rbac";
import * as projectsService from "@/lib/services/projects";
import { listDocuments } from "@/lib/services/surface";

const keyResultInput = "!h-7 !min-h-7 !px-2 !py-0 !text-[12px] leading-none";

const HEALTH_CONFIG = {
  ON_TRACK: {
    label: "On track",
    className: "border-success/30 bg-success-soft text-success-soft-foreground",
    dotClass: "bg-success",
  },
  AT_RISK: {
    label: "At risk",
    className: "border-warning/30 bg-warning-soft text-warning-soft-foreground",
    dotClass: "bg-warning",
  },
  OFF_TRACK: {
    label: "Off track",
    className: "border-danger/30 bg-danger-soft text-danger-soft-foreground",
    dotClass: "bg-danger",
  },
} as const;

export default async function InitiativesPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }

  const teamId = teamCtx.team.id;
  const isGuest = teamCtx.membership.role === "GUEST";
  const [initiatives, documents] = await Promise.all([
    projectsService.listInitiatives(teamId, teamCtx.membership),
    listDocuments(teamId),
  ]);

  const ancestors = new Map(initiatives.map((row) => [row.id, row.parentId]));

  function eligibleParents(id: string) {
    return initiatives
      .filter((row) => {
        const seen = new Set<string>();
        let current: string | null = row.id;

        while (current) {
          if (current === id || seen.has(current)) return false;
          seen.add(current);
          current = ancestors.get(current) ?? null;
        }

        return true;
      })
      .map((row) => ({ id: row.id, label: row.name }));
  }
  async function createInitiative(formData: FormData) {
    "use server";
    const session = await requireTeamBySlug(teamSlug, "MEMBER");

    if (session.team.id !== teamId) notFound();
    const name = String(formData.get("name") ?? "").trim();
    const targetRaw = String(formData.get("targetDate") ?? "");

    if (!name) return;
    const parentId = String(formData.get("parentId") ?? "").trim();

    await projectsService.createInitiative(teamId, {
      name,
      targetDate: targetRaw ? new Date(targetRaw) : null,
      parentId: parentId || null,
    });
    redirect(`/t/${teamSlug}/initiatives`);
  }

  async function updateInitiative(formData: FormData) {
    "use server";
    const session = await requireTeamBySlug(teamSlug, "MEMBER");

    if (session.team.id !== teamId) notFound();
    const initiativeId = String(formData.get("initiativeId") ?? "");
    const name = String(formData.get("name") ?? "").trim();
    const targetRaw = String(formData.get("targetDate") ?? "");

    if (!initiativeId || !name) return;
    await projectsService.updateInitiative(teamId, initiativeId, {
      name,
      parentId: String(formData.get("parentId") ?? "") || null,
      health: String(formData.get("health") ?? "ON_TRACK"),
      targetDate: targetRaw ? new Date(targetRaw) : null,
    });
    redirect(`/t/${teamSlug}/initiatives`);
  }

  async function deleteInitiative(formData: FormData) {
    "use server";
    const session = await requireTeamBySlug(teamSlug, "MEMBER");

    if (session.team.id !== teamId) notFound();
    const initiativeId = String(formData.get("initiativeId") ?? "");

    if (!initiativeId) return;
    await projectsService.deleteInitiative(teamId, initiativeId);
    redirect(`/t/${teamSlug}/initiatives`);
  }

  return (
    <div className="flex flex-col">
      <ViewToolbar
        actions={
          <NextLink
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={`/t/${teamSlug}/roadmap`}
          >
            View roadmap →
          </NextLink>
        }
        description="Group projects toward shared outcomes and measurable key results."
        title="Initiatives"
        titleAdornment={
          initiatives.length > 0 ? (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
              {initiatives.length}
            </span>
          ) : null
        }
      />

      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-6">
        {!isGuest ? (
          <details className="group rounded-lg border border-separator/80 bg-surface/40 px-4 py-2.5">
            <summary className="flex cursor-pointer select-none list-none items-center justify-between gap-2 text-[13px] font-medium text-foreground [&::-webkit-details-marker]:hidden">
              <span className="inline-flex items-center gap-1.5">
                <ChevronRightIcon className="size-3.5 shrink-0 text-muted transition-transform group-open:rotate-90" />
                New initiative
              </span>
              <span className="text-[12px] font-normal text-muted">
                Set an outcome, parent initiative, and target date
              </span>
            </summary>
            <div className="mt-3 border-t border-separator/70 pt-3">
              <CreateInitiativeForm
                action={createInitiative}
                parents={initiatives.map((item) => ({
                  id: item.id,
                  label: item.name,
                }))}
                submitLabel="Create initiative"
              />
            </div>
          </details>
        ) : null}

        <section>
          {initiatives.length === 0 ? (
            <EmptyState
              description="Create an initiative above to align projects, track key results, and monitor health."
              title="No initiatives yet"
            />
          ) : (
            <ul className="space-y-4">
              {initiatives.map((initiative) => {
                const healthKey = (
                  initiative.health in HEALTH_CONFIG
                    ? initiative.health
                    : "ON_TRACK"
                ) as keyof typeof HEALTH_CONFIG;
                const healthStyle = HEALTH_CONFIG[healthKey];
                const krPct = keyResultProgress(initiative.keyResults);
                const krPercent =
                  krPct == null ? null : Math.round(krPct * 100);
                const linkedDocs = documents.filter(
                  (doc) => doc.initiativeId === initiative.id,
                );

                return (
                  <li
                    key={initiative.id}
                    className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
                  >
                    {/* Initiative Header */}
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-separator pb-3.5">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[16px] font-semibold text-foreground">
                            {initiative.name}
                          </h2>
                          {!isGuest && (
                            <NextLink
                              className="text-xs text-accent hover:underline"
                              href={
                                "/t/" +
                                teamSlug +
                                "/initiatives/" +
                                initiative.id +
                                "/updates"
                              }
                            >
                              Status updates
                            </NextLink>
                          )}
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${healthStyle.className}`}
                          >
                            <span
                              className={`size-1.5 rounded-full ${healthStyle.dotClass}`}
                            />
                            {healthStyle.label}
                          </span>
                          {initiative.parent ? (
                            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
                              Under {initiative.parent.name}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted">
                          {initiative.targetDate ? (
                            <span className="tabular-nums">
                              Target{" "}
                              {new Date(
                                initiative.targetDate,
                              ).toLocaleDateString(undefined, {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              })}
                            </span>
                          ) : (
                            <span>No target date</span>
                          )}
                          <span>·</span>
                          <NextLink
                            className="font-medium text-accent hover:underline"
                            href={`/t/${teamSlug}/roadmap`}
                          >
                            {initiative._count.projects}{" "}
                            {initiative._count.projects === 1
                              ? "project"
                              : "projects"}
                          </NextLink>
                          <span>·</span>
                          <span>
                            Key results:{" "}
                            {krPercent == null ? "not set" : `${krPercent}%`}
                          </span>
                        </div>
                      </div>

                      {krPercent != null ? (
                        <div className="flex items-center gap-2.5 pt-1">
                          <div className="h-2 w-28 overflow-hidden rounded-full bg-default">
                            <div
                              className="h-full rounded-full bg-accent"
                              style={{ width: `${Math.min(100, krPercent)}%` }}
                            />
                          </div>
                          <span className="text-[12px] font-semibold tabular-nums text-foreground">
                            {krPercent}%
                          </span>
                        </div>
                      ) : null}
                    </div>

                    {/* 2-Column Body: Key Results + Linked Projects/Docs */}
                    <div className="grid gap-4 lg:grid-cols-2">
                      {/* Key Results */}
                      <div className="min-w-0 space-y-3 rounded-lg border border-separator bg-surface/50 p-3.5">
                        <div className="flex items-center justify-between">
                          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                            Key results
                          </h3>
                          <span className="text-[11px] tabular-nums text-muted">
                            {initiative.keyResults.length}
                          </span>
                        </div>

                        {initiative.keyResults.length === 0 ? (
                          <p className="text-[12px] text-muted">
                            No key results added yet.
                          </p>
                        ) : (
                          <ul className="space-y-2 text-[12px]">
                            {initiative.keyResults.map((kr) => {
                              const pct =
                                kr.target > 0
                                  ? Math.min(
                                      100,
                                      Math.max(
                                        0,
                                        Math.round(
                                          (kr.current / kr.target) * 100,
                                        ),
                                      ),
                                    )
                                  : 0;

                              return (
                                <li key={kr.id} className="space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span
                                      className="truncate font-medium text-foreground"
                                      title={kr.name}
                                    >
                                      {kr.name}
                                    </span>
                                    <span className="shrink-0 tabular-nums text-muted">
                                      {kr.current} / {kr.target}
                                      {kr.unit ? ` ${kr.unit}` : ""} ({pct}%)
                                    </span>
                                  </div>
                                  <div className="h-1.5 overflow-hidden rounded-full bg-default">
                                    <div
                                      className="h-full rounded-full bg-accent"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}

                        {!isGuest ? (
                          <form
                            data-compact-form
                            action={createKeyResultAction.bind(
                              null,
                              teamSlug,
                              initiative.id,
                            )}
                            className="flex flex-wrap items-center gap-2 border-t border-separator/70 pt-2.5 text-xs"
                          >
                            <TextField
                              isRequired
                              className="min-w-[10rem] flex-1"
                              name="name"
                            >
                              <Label className="sr-only">Key result</Label>
                              <Input
                                className={keyResultInput}
                                placeholder="Add key result…"
                              />
                            </TextField>
                            <TextField className="w-20" name="target">
                              <Label className="sr-only">Target</Label>
                              <Input
                                className={keyResultInput}
                                placeholder="Target"
                                type="number"
                              />
                            </TextField>
                            <TextField className="w-16" name="current">
                              <Label className="sr-only">Now</Label>
                              <Input
                                className={keyResultInput}
                                placeholder="Now"
                                type="number"
                              />
                            </TextField>
                            <TextField className="w-20" name="unit">
                              <Label className="sr-only">Unit</Label>
                              <Input
                                className={keyResultInput}
                                placeholder="Unit"
                              />
                            </TextField>
                            <Button
                              className="h-7 px-2.5 text-[12px]"
                              size="sm"
                              type="submit"
                              variant="secondary"
                            >
                              Add
                            </Button>
                          </form>
                        ) : null}
                      </div>

                      {/* Projects & Documents */}
                      <div className="min-w-0 space-y-3 rounded-lg border border-separator bg-surface/50 p-3.5">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                              Linked projects
                            </h3>
                            <span className="text-[11px] tabular-nums text-muted">
                              {initiative.projects.length}
                            </span>
                          </div>
                          {initiative.projects.length === 0 ? (
                            <p className="text-[12px] text-muted">
                              No projects linked yet.
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {initiative.projects.map((project) => (
                                <NextLink
                                  key={project.id}
                                  className="inline-flex items-center gap-1.5 rounded-md border border-separator bg-background px-2.5 py-1 text-[12px] font-medium text-foreground transition-colors hover:border-accent/40 hover:bg-default"
                                  href={`/t/${teamSlug}/projects/${project.id}`}
                                >
                                  <span>{project.name}</span>
                                </NextLink>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="space-y-2 border-t border-separator/70 pt-2.5">
                          <div className="flex items-center justify-between">
                            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                              Documents
                            </h3>
                            <span className="text-[11px] tabular-nums text-muted">
                              {linkedDocs.length}
                            </span>
                          </div>
                          {linkedDocs.length > 0 ? (
                            <ul className="space-y-1 text-[12px]">
                              {linkedDocs.map((doc) => (
                                <li key={doc.id}>
                                  <NextLink
                                    className="font-medium text-accent hover:underline"
                                    href={`/t/${teamSlug}/docs`}
                                  >
                                    {doc.title}
                                  </NextLink>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                          {!isGuest ? (
                            <details className="group">
                              <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[12px] font-medium text-muted transition-colors [&::-webkit-details-marker]:hidden hover:text-foreground">
                                <ChevronRightIcon className="size-3 shrink-0 transition-transform group-open:rotate-90" />
                                Attach document
                              </summary>
                              <div className="mt-2 rounded-lg border border-separator bg-background p-3">
                                <CreateDocumentForm
                                  hiddenInitiativeId={initiative.id}
                                  redirectTo={`/t/${teamSlug}/initiatives`}
                                  teamSlug={teamSlug}
                                />
                              </div>
                            </details>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* Collapsible Edit & Delete Footer */}
                    {!isGuest ? (
                      <details className="group border-t border-separator/70 pt-2.5">
                        <summary className="flex cursor-pointer select-none list-none items-center justify-between gap-2 text-[12px] font-medium text-muted transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
                          <span className="inline-flex items-center gap-1">
                            <ChevronRightIcon className="size-3 shrink-0 transition-transform group-open:rotate-90" />
                            Edit initiative
                          </span>
                        </summary>
                        <div className="mt-3 flex flex-wrap items-end justify-between gap-3 rounded-lg border border-separator/70 bg-surface/40 p-3">
                          <EditInitiativeForm
                            action={updateInitiative}
                            health={initiative.health}
                            initiativeId={initiative.id}
                            name={initiative.name}
                            parentId={initiative.parentId}
                            parents={eligibleParents(initiative.id)}
                            targetDate={initiative.targetDate}
                          />
                          <form action={deleteInitiative}>
                            <input
                              name="initiativeId"
                              type="hidden"
                              value={initiative.id}
                            />
                            <Button
                              className="h-7 px-2.5 text-[12px] text-danger-soft-foreground hover:bg-danger-soft"
                              size="sm"
                              type="submit"
                              variant="ghost"
                            >
                              Delete
                            </Button>
                          </form>
                        </div>
                      </details>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
