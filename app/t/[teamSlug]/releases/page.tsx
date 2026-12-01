import { notFound, redirect } from "next/navigation";
import NextLink from "next/link";

import {
  Button as HeroUIButton,
  Input,
  Label,
  TextField,
} from "@/components/ui/form-controls";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";
import { requireTeamBySlug } from "@/lib/rbac";
import * as releases from "@/lib/services/releases";
import { issueKey } from "@/lib/utils";

const compactInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none";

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
  const [list, pipelines] = await Promise.all([
    releases.listReleases(teamId),
    releases.ensurePipelines(teamId),
  ]);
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
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        description="Group issues into a release and move them through a pipeline."
        title="Releases"
      />
      {canEdit ? (
        <>
          <form
            action={createPipeline}
            className="flex flex-wrap items-end gap-2 border-b border-separator px-4 py-3"
          >
            <TextField isRequired className="w-48" name="name">
              <Label className="text-[12px] text-muted">New pipeline</Label>
              <Input className={compactInput} />
            </TextField>
            <Button size="sm" type="submit" variant="tertiary">
              Add pipeline
            </Button>
          </form>
          <form
            action={create}
            className="flex flex-wrap items-end gap-2 border-b border-separator px-4 py-3"
          >
            <TextField isRequired className="w-48" name="name">
              <Label className="text-[12px] text-muted">Name</Label>
              <Input className={compactInput} />
            </TextField>
            <TextField className="w-40" name="targetDate">
              <Label className="text-[12px] text-muted">Target</Label>
              <Input className={compactInput} type="date" />
            </TextField>
            <SelectField
              className="w-44"
              fullWidth={false}
              label="Pipeline"
              name="pipelineId"
              options={pipelines.map((pipeline) => ({
                id: pipeline.id,
                label: pipeline.name,
              }))}
              size="sm"
            />
            <Button size="sm" type="submit">
              Add release
            </Button>
          </form>
        </>
      ) : null}
      <section className="border-b border-separator px-4 py-3">
        <h2 className="text-[12px] font-medium uppercase tracking-wide text-muted">
          Pipelines
        </h2>
        <div className="mt-2 space-y-4">
          {pipelines.map((pipeline) => (
            <div key={pipeline.id}>
              <p className="text-[13px] font-medium">{pipeline.name}</p>
              <ul className="mt-1 space-y-1 text-[13px]">
                {pipeline.stages.map((stage) => (
                  <li
                    key={stage.id}
                    className="flex flex-wrap items-center gap-2"
                  >
                    {canEdit ? (
                      <form
                        action={renameStage}
                        className="flex items-center gap-1"
                      >
                        <input name="stageId" type="hidden" value={stage.id} />
                        <TextField
                          aria-label={`Rename ${stage.name}`}
                          className="w-36"
                          defaultValue={stage.name}
                          name="name"
                        >
                          <Label className="sr-only">{`Rename ${stage.name}`}</Label>
                          <Input
                            className="!h-7 !min-h-7 !px-2 !py-0 !text-[12px] leading-none"
                            placeholder={stage.name}
                          />
                        </TextField>
                        <HeroUIButton
                          className="h-7 px-1 text-[12px] text-muted"
                          size="sm"
                          type="submit"
                          variant="ghost"
                        >
                          Rename
                        </HeroUIButton>
                      </form>
                    ) : (
                      <span>{stage.name}</span>
                    )}
                    {canEdit ? (
                      <>
                        {(["up", "down"] as const).map((direction) => (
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
                              className="h-7 px-1 text-[12px] text-muted"
                              size="sm"
                              type="submit"
                              variant="ghost"
                            >
                              {direction === "up" ? "Up" : "Down"}
                            </HeroUIButton>
                          </form>
                        ))}
                        {pipeline.stages.length > 1 ? (
                          <form action={removeStage}>
                            <input
                              name="stageId"
                              type="hidden"
                              value={stage.id}
                            />
                            <HeroUIButton
                              className="h-7 px-1 text-[12px] text-danger"
                              size="sm"
                              type="submit"
                              variant="ghost"
                            >
                              Delete
                            </HeroUIButton>
                          </form>
                        ) : null}
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
              {canEdit ? (
                <form action={addStage} className="mt-2 flex items-end gap-2">
                  <input name="pipelineId" type="hidden" value={pipeline.id} />
                  <TextField isRequired className="w-48" name="name">
                    <Label className="text-[12px] text-muted">New stage</Label>
                    <Input className={compactInput} />
                  </TextField>
                  <Button size="sm" type="submit" variant="tertiary">
                    Add stage
                  </Button>
                </form>
              ) : null}
            </div>
          ))}
        </div>
      </section>
      {list.length === 0 ? (
        <p className="px-4 py-8 text-[13px] text-muted">No releases yet.</p>
      ) : (
        <ul className="divide-y divide-separator">
          {list.map((release) => {
            const stages =
              pipelines.find((pipeline) => pipeline.id === release.pipelineId)
                ?.stages ?? [];
            const firstStageId = stages[0]?.id;

            return (
              <li key={release.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[14px] font-medium">{release.name}</p>
                    <p className="text-[12px] text-muted">
                      {release.pipeline?.name ?? "No pipeline"}
                      {release.stage ? ` · ${release.stage.name}` : ""}
                      {release.targetDate
                        ? ` · ${release.targetDate.toISOString().slice(0, 10)}`
                        : ""}
                      {` · ${release.issues.length} issues`}
                    </p>
                  </div>
                  {canEdit && stages.length ? (
                    <form action={setStage} className="flex items-center gap-2">
                      <input
                        name="releaseId"
                        type="hidden"
                        value={release.id}
                      />
                      <SelectField
                        hideLabel
                        className="w-40"
                        defaultValue={release.stageId ?? firstStageId ?? ""}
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
                      <Button size="sm" type="submit" variant="tertiary">
                        Save
                      </Button>
                    </form>
                  ) : null}
                </div>
                <ul className="mt-2 space-y-2 text-[13px]">
                  {stages.map((stage) => {
                    const rows = release.issues.filter(
                      (row) =>
                        row.stageId === stage.id ||
                        (!row.stageId && stage.id === firstStageId),
                    );

                    if (!rows.length) return null;

                    return (
                      <li key={stage.id}>
                        <p className="text-[11px] uppercase tracking-wide text-muted">
                          {stage.name}
                        </p>
                        <ul>
                          {rows.map((row) => (
                            <li key={row.issue.id}>
                              <NextLink
                                className="hover:text-accent"
                                href={`/t/${teamSlug}/issues/${row.issue.number}`}
                              >
                                <span className="font-mono text-[11px] text-muted">
                                  {issueKey(teamSlug, row.issue.number)}
                                </span>{" "}
                                {row.issue.title}
                              </NextLink>
                            </li>
                          ))}
                        </ul>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
