import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import {
  Button as HeroUIButton,
  Input,
  Label,
  TextField,
} from "@/components/ui/form-controls";
import { SelectField } from "@/components/ui/select-field";
import { requireTeamBySlug } from "@/lib/rbac";
import * as releases from "@/lib/services/releases";
import { issueKeyFor } from "@/lib/team-key";

const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none";

export default async function ReleasesPage({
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
  const canEdit = teamCtx.membership.role !== "GUEST";
  // Ensure pipelines before listing: `listReleases` also ensures, so running both in
  // parallel can race and create the same default pipeline twice.
  const pipelines = await releases.ensurePipelines(teamId);
  const list = await releases.listReleases(teamId);
  const back = `/t/${teamSlug}/releases`;

  async function createPipeline(formData: FormData) {
    "use server";
    await requireTeamBySlug(teamSlug);
    await releases.createPipeline(teamId, String(formData.get("name") ?? ""));
    redirect(back);
  }

  async function create(formData: FormData) {
    "use server";
    await requireTeamBySlug(teamSlug);
    const name = String(formData.get("name") ?? "").trim();
    const date = String(formData.get("targetDate") ?? "");

    if (!name) return;
    await releases.createRelease(teamId, {
      name,
      targetDate: date || null,
      pipelineId: String(formData.get("pipelineId") ?? "") || undefined,
    });
    redirect(back);
  }

  async function setStage(formData: FormData) {
    "use server";
    await requireTeamBySlug(teamSlug);
    await releases.updateRelease(teamId, String(formData.get("releaseId")), {
      stageId: String(formData.get("stageId") ?? ""),
    });
    redirect(back);
  }

  async function remove(formData: FormData) {
    "use server";
    await requireTeamBySlug(teamSlug);
    await releases.deleteRelease(
      teamId,
      String(formData.get("releaseId") ?? ""),
    );
    redirect(back);
  }

  async function addStage(formData: FormData) {
    "use server";
    await requireTeamBySlug(teamSlug);
    await releases.addPipelineStage(
      teamId,
      String(formData.get("pipelineId") ?? ""),
      String(formData.get("name") ?? ""),
    );
    redirect(back);
  }

  async function renameStage(formData: FormData) {
    "use server";
    await requireTeamBySlug(teamSlug);
    await releases.renamePipelineStage(
      teamId,
      String(formData.get("stageId") ?? ""),
      String(formData.get("name") ?? ""),
    );
    redirect(back);
  }

  async function removeStage(formData: FormData) {
    "use server";
    await requireTeamBySlug(teamSlug);
    await releases.deletePipelineStage(
      teamId,
      String(formData.get("stageId") ?? ""),
    );
    redirect(back);
  }

  async function moveStage(formData: FormData) {
    "use server";
    await requireTeamBySlug(teamSlug);
    await releases.movePipelineStage(
      teamId,
      String(formData.get("stageId") ?? ""),
      formData.get("direction") === "up" ? "up" : "down",
    );
    redirect(back);
  }

  return (
    <div className="flex flex-col">
      <ViewToolbar
        description="Group issues into a release and move them through a pipeline."
        title="Releases"
        titleAdornment={
          list.length > 0 ? (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
              {list.length}
            </span>
          ) : null
        }
      />

      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-6">
        {/* Creation row: New release + New pipeline */}
        {canEdit ? (
          <section className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            <div className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
              <div className="mb-3">
                <h2 className="text-[13px] font-semibold text-foreground">
                  Create release
                </h2>
                <p className="text-[11px] text-muted">
                  Schedule a release and assign it to a delivery pipeline.
                </p>
              </div>
              <form
                data-compact-form
                action={create}
                className="grid items-end gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_8.75rem_10.625rem_auto]"
              >
                <TextField isRequired name="name">
                  <Label className="text-[12px] font-medium text-muted">
                    Name
                  </Label>
                  <Input className={compactInput} placeholder="e.g. v2.4.0" />
                </TextField>
                <TextField name="targetDate">
                  <Label className="text-[12px] font-medium text-muted">
                    Target
                  </Label>
                  <Input className={compactInput} type="date" />
                </TextField>
                <SelectField
                  defaultValue={pipelines[0]?.id ?? ""}
                  label="Pipeline"
                  name="pipelineId"
                  options={pipelines.map((pipeline) => ({
                    id: pipeline.id,
                    label: pipeline.name,
                  }))}
                  size="sm"
                />
                <Button
                  className="h-7 px-3 text-[12px]"
                  size="sm"
                  type="submit"
                >
                  Add release
                </Button>
              </form>
            </div>

            <div className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
              <div className="mb-3">
                <h2 className="text-[13px] font-semibold text-foreground">
                  Create pipeline
                </h2>
                <p className="text-[11px] text-muted">
                  Define custom release stages for a track.
                </p>
              </div>
              <form
                data-compact-form
                action={createPipeline}
                className="flex items-end gap-2"
              >
                <TextField isRequired className="min-w-0 flex-1" name="name">
                  <Label className="text-[12px] font-medium text-muted">
                    New pipeline
                  </Label>
                  <Input
                    className={compactInput}
                    placeholder="e.g. Mobile, Web"
                  />
                </TextField>
                <Button
                  className="h-7 px-3 text-[12px]"
                  size="sm"
                  type="submit"
                  variant="secondary"
                >
                  Add pipeline
                </Button>
              </form>
            </div>
          </section>
        ) : null}

        {/* Active Releases (primary focus) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-foreground">
                Releases
              </h2>
              <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
                {list.length}
              </span>
            </div>
          </div>

          {list.length === 0 ? (
            <EmptyState
              description="Create a release above to group issues and track them across pipeline stages."
              title="No releases yet"
            />
          ) : (
            <ul className="space-y-4">
              {list.map((release) => {
                const stages =
                  pipelines.find(
                    (pipeline) => pipeline.id === release.pipelineId,
                  )?.stages ?? [];
                const firstStageId = stages[0]?.id;
                const activeStageId = release.stageId ?? firstStageId;
                const activeStageIdx = stages.findIndex(
                  (s) => s.id === activeStageId,
                );

                return (
                  <li
                    key={release.id}
                    className="rounded-xl border border-separator bg-overlay p-4 shadow-sm"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-separator pb-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[16px] font-semibold text-foreground">
                            {release.name}
                          </p>
                          <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                            {release.issues.length}{" "}
                            {release.issues.length === 1 ? "issue" : "issues"}
                          </span>
                          {release.targetDate ? (
                            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] tabular-nums text-muted">
                              Target{" "}
                              {release.targetDate.toISOString().slice(0, 10)}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[12px] text-muted">
                          {release.pipeline?.name ?? "No pipeline"}
                          {release.stage ? ` · ${release.stage.name}` : ""}
                        </p>
                      </div>

                      {canEdit && stages.length ? (
                        <form
                          data-compact-form
                          action={setStage}
                          className="flex shrink-0 items-center gap-2"
                        >
                          <input
                            name="releaseId"
                            type="hidden"
                            value={release.id}
                          />
                          <SelectField
                            hideLabel
                            className="w-40"
                            defaultValue={activeStageId ?? ""}
                            fullWidth={false}
                            label="Stage"
                            name="stageId"
                            options={stages.map((stage) => ({
                              id: stage.id,
                              label: stage.name,
                            }))}
                            placeholder="Stage"
                            size="sm"
                          />
                          <Button
                            className="h-7 px-2.5 text-[12px]"
                            size="sm"
                            type="submit"
                            variant="secondary"
                          >
                            Save
                          </Button>
                        </form>
                      ) : null}

                      {canEdit ? (
                        <form action={remove}>
                          <input
                            name="releaseId"
                            type="hidden"
                            value={release.id}
                          />
                          <HeroUIButton
                            aria-label={`Delete release ${release.name}`}
                            className="h-7 px-2 text-[12px] text-danger-soft-foreground hover:bg-danger-soft"
                            size="sm"
                            type="submit"
                            variant="ghost"
                          >
                            Delete
                          </HeroUIButton>
                        </form>
                      ) : null}
                    </div>

                    {/* Stage progress stepper */}
                    {stages.length > 0 ? (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {stages.map((stage, idx) => {
                          const isCurrent = stage.id === activeStageId;
                          const isPassed =
                            activeStageIdx >= 0 && idx < activeStageIdx;

                          return (
                            <span
                              key={stage.id}
                              className={
                                isCurrent
                                  ? "inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent-soft-foreground"
                                  : isPassed
                                    ? "inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/5 px-2.5 py-0.5 text-[11px] text-foreground"
                                    : "inline-flex items-center gap-1.5 rounded-full border border-separator bg-surface px-2.5 py-0.5 text-[11px] text-muted"
                              }
                            >
                              <span className="tabular-nums opacity-70">
                                {idx + 1}.
                              </span>
                              {stage.name}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}

                    {/* Issues grouped by stage */}
                    {release.issues.length === 0 ? (
                      <p className="mt-3 text-[12px] text-muted">
                        No issues attached yet. Add this release from any
                        issue&apos;s sidebar.
                      </p>
                    ) : (
                      <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {stages.map((stage) => {
                          const rows = release.issues.filter(
                            (row) =>
                              row.stageId === stage.id ||
                              (!row.stageId && stage.id === firstStageId),
                          );

                          if (!rows.length) return null;

                          return (
                            <li
                              key={stage.id}
                              className="rounded-lg border border-separator bg-surface/60 p-3"
                            >
                              <div className="mb-2 flex items-center justify-between">
                                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                                  {stage.name}
                                </p>
                                <span className="text-[11px] tabular-nums text-muted">
                                  {rows.length}
                                </span>
                              </div>
                              <ul className="space-y-1.5 text-[13px]">
                                {rows.map((row) => (
                                  <li key={row.issue.id}>
                                    <NextLink
                                      className="flex items-baseline gap-1.5 truncate rounded px-1 py-0.5 transition-colors hover:bg-default hover:text-accent"
                                      href={`/t/${teamSlug}/issues/${row.issue.number}`}
                                    >
                                      <span className="shrink-0 font-mono text-[11px] text-muted">
                                        {issueKeyFor(
                                          teamCtx.team,
                                          row.issue.number,
                                        )}
                                      </span>
                                      <span
                                        className="truncate"
                                        title={row.issue.title}
                                      >
                                        {row.issue.title}
                                      </span>
                                    </NextLink>
                                  </li>
                                ))}
                              </ul>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Pipelines configuration grid */}
        <section className="space-y-3 border-t border-separator pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[13px] font-semibold text-foreground">
                Pipelines
              </h2>
              <p className="text-[12px] text-muted">
                Configure stage order and names for each release pipeline.
              </p>
            </div>
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
              {pipelines.length}{" "}
              {pipelines.length === 1 ? "pipeline" : "pipelines"}
            </span>
          </div>

          <div
            className={
              pipelines.length > 1 ? "grid gap-4 md:grid-cols-2" : "grid gap-4"
            }
          >
            {pipelines.map((pipeline) => (
              <div
                key={pipeline.id}
                className="flex flex-col justify-between space-y-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-separator pb-2.5">
                    <p className="text-[14px] font-semibold text-foreground">
                      {pipeline.name}
                    </p>
                    <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] tabular-nums text-muted">
                      {pipeline.stages.length}{" "}
                      {pipeline.stages.length === 1 ? "stage" : "stages"}
                    </span>
                  </div>

                  <ul className="divide-y divide-separator rounded-lg border border-separator bg-background">
                    {pipeline.stages.map((stage, idx) => (
                      <li
                        key={stage.id}
                        className="flex flex-wrap items-center gap-2 px-2.5 py-2 text-[13px]"
                      >
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-surface text-[11px] font-medium tabular-nums text-muted">
                          {idx + 1}
                        </span>

                        {canEdit ? (
                          <form
                            action={renameStage}
                            className="flex min-w-0 flex-1 items-center gap-1.5"
                          >
                            <input
                              name="stageId"
                              type="hidden"
                              value={stage.id}
                            />
                            <TextField
                              aria-label={`Rename ${stage.name}`}
                              className="min-w-0 flex-1"
                              defaultValue={stage.name}
                              name="name"
                            >
                              <Label className="sr-only">{`Rename ${stage.name}`}</Label>
                              <Input
                                className={compactInput}
                                placeholder={stage.name}
                              />
                            </TextField>
                            <HeroUIButton
                              className="h-7 shrink-0 px-2 text-[11px] text-muted hover:text-foreground"
                              size="sm"
                              type="submit"
                              variant="ghost"
                            >
                              Rename
                            </HeroUIButton>
                          </form>
                        ) : (
                          <span
                            className="min-w-0 flex-1 truncate font-medium"
                            title={stage.name}
                          >
                            {stage.name}
                          </span>
                        )}

                        {canEdit ? (
                          <div className="flex shrink-0 items-center gap-0.5">
                            {(["up", "down"] as const).map((direction) => {
                              const atEdge =
                                (direction === "up" && idx === 0) ||
                                (direction === "down" &&
                                  idx === pipeline.stages.length - 1);

                              return (
                                <form key={direction} action={moveStage}>
                                  <input
                                    name="stageId"
                                    type="hidden"
                                    value={stage.id}
                                  />
                                  <input
                                    name="direction"
                                    type="hidden"
                                    value={direction}
                                  />
                                  <HeroUIButton
                                    className="h-7 px-1.5 text-[11px] text-muted hover:text-foreground"
                                    isDisabled={atEdge}
                                    size="sm"
                                    type="submit"
                                    variant="ghost"
                                  >
                                    {direction === "up" ? "Up" : "Down"}
                                  </HeroUIButton>
                                </form>
                              );
                            })}
                            {pipeline.stages.length > 1 ? (
                              <form action={removeStage}>
                                <input
                                  name="stageId"
                                  type="hidden"
                                  value={stage.id}
                                />
                                <HeroUIButton
                                  className="h-7 px-1.5 text-[11px] text-danger-soft-foreground hover:bg-danger-soft"
                                  size="sm"
                                  type="submit"
                                  variant="ghost"
                                >
                                  Delete
                                </HeroUIButton>
                              </form>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>

                {canEdit ? (
                  <form
                    data-compact-form
                    action={addStage}
                    className="flex items-end gap-2 border-t border-separator pt-3"
                  >
                    <input
                      name="pipelineId"
                      type="hidden"
                      value={pipeline.id}
                    />
                    <TextField
                      isRequired
                      className="min-w-0 flex-1"
                      name="name"
                    >
                      <Label className="text-[12px] font-medium text-muted">
                        New stage
                      </Label>
                      <Input
                        className={compactInput}
                        placeholder="e.g. QA, Canary"
                      />
                    </TextField>
                    <Button
                      className="h-7 px-2.5 text-[12px]"
                      size="sm"
                      type="submit"
                      variant="secondary"
                    >
                      Add stage
                    </Button>
                  </form>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
