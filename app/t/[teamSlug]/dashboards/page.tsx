import { revalidatePath } from "next/cache";
import NextLink from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import {
  CheckboxField,
  Input,
  Label,
  TextField,
} from "@/components/ui/form-controls";
import { SelectField } from "@/components/ui/select-field";
import { STATUS_LABELS } from "@/lib/labels";
import { requireTeamBySlug } from "@/lib/rbac";
import * as cyclesService from "@/lib/services/cycles";
import {
  addWidget,
  createDashboard,
  deleteDashboard,
  deleteWidget,
  listDashboards,
} from "@/lib/services/dashboards";
import { insightCounts } from "@/lib/services/surface";
import { teamAnalytics } from "@/lib/services/analytics";
import { AnalyticsReports } from "@/components/analytics-reports";

const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none";

const KIND_LABELS: Record<string, string> = {
  insight: "Insight",
  burndown: "Burndown",
  velocity: "Velocity",
  markdown: "Markdown",
};

type CycleRow = Awaited<ReturnType<typeof cyclesService.listCycles>>[number];
type InsightStats = Awaited<ReturnType<typeof insightCounts>>;

function VelocityMiniChart({ cycles }: { cycles: CycleRow[] }) {
  const recent = cycles.slice(0, 6).reverse();

  if (recent.length === 0) {
    return (
      <p className="text-[12px] text-muted">
        No cycles yet. Create a cycle to track velocity.
      </p>
    );
  }

  const max = Math.max(1, ...recent.map((c) => c._count.issues));
  const svgW = 360;
  const chartH = 88;
  const padTop = 8;
  const padBottom = 20;
  const step = svgW / recent.length;
  const barW = Math.min(26, Math.max(12, step - 14));

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2 rounded-full bg-default" />
          Planned
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2 rounded-full bg-accent" />
          Done
        </span>
      </div>
      <svg
        aria-label="Cycle velocity chart"
        className="h-auto w-full"
        role="img"
        viewBox={`0 0 ${svgW} ${padTop + chartH + padBottom}`}
      >
        <line
          stroke="var(--separator)"
          strokeWidth={1}
          x1={0}
          x2={svgW}
          y1={padTop + chartH}
          y2={padTop + chartH}
        />
        {recent.map((cycle, idx) => {
          const total = cycle._count.issues;
          const done = cycle.byStatus.DONE ?? 0;
          const totalH = total > 0 ? Math.max(3, (total / max) * chartH) : 0;
          const doneH = done > 0 ? Math.max(3, (done / max) * chartH) : 0;
          const x = idx * step + (step - barW) / 2;

          return (
            <g key={cycle.id}>
              <title>{`${cycle.name}: ${done} done of ${total}`}</title>
              <rect
                fill="var(--default)"
                height={totalH}
                rx={2}
                width={barW}
                x={x}
                y={padTop + chartH - totalH}
              />
              <rect
                fill="var(--accent)"
                height={doneH}
                rx={2}
                width={barW}
                x={x}
                y={padTop + chartH - doneH}
              />
              <text
                className="fill-muted text-[11px]"
                textAnchor="middle"
                x={x + barW / 2}
                y={padTop + chartH + 14}
              >
                {cycle.name.length > 10
                  ? `${cycle.name.slice(0, 9)}…`
                  : cycle.name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function BurndownWidgetBody({ cycles }: { cycles: CycleRow[] }) {
  const active = cycles.find((c) => c.isActive) ?? cycles[0];

  if (!active) {
    return (
      <p className="text-[12px] text-muted">
        No cycles yet. Start a cycle to monitor burndown progress.
      </p>
    );
  }

  const total = active._count.issues;
  const done = active.byStatus.DONE ?? 0;
  const inProgress = active.byStatus.IN_PROGRESS ?? 0;
  const remaining = Math.max(0, total - done);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-medium text-foreground">
          {active.name}
        </span>
        <span className="text-[12px] font-medium tabular-nums text-accent">
          {pct}% complete
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-default">
        <div
          className="h-full rounded-full bg-accent"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="grid grid-cols-3 gap-2 text-[12px]">
        <div className="rounded-md border border-separator bg-surface/60 px-2.5 py-1.5">
          <p className="text-[11px] text-muted">Remaining</p>
          <p className="font-semibold tabular-nums text-foreground">
            {remaining}
          </p>
        </div>
        <div className="rounded-md border border-separator bg-surface/60 px-2.5 py-1.5">
          <p className="text-[11px] text-muted">In progress</p>
          <p className="font-semibold tabular-nums text-foreground">
            {inProgress}
          </p>
        </div>
        <div className="rounded-md border border-separator bg-surface/60 px-2.5 py-1.5">
          <p className="text-[11px] text-muted">Done</p>
          <p className="font-semibold tabular-nums text-foreground">{done}</p>
        </div>
      </div>
    </div>
  );
}

function InsightWidgetBody({
  stats,
  teamSlug,
}: {
  stats: InsightStats;
  teamSlug: string;
}) {
  const statuses = ["DONE", "IN_PROGRESS", "TODO", "BACKLOG"] as const;
  const max = Math.max(1, ...statuses.map((s) => stats.byStatus[s] ?? 0));

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between text-[12px]">
        <span className="text-muted">
          <strong className="font-semibold tabular-nums text-foreground">
            {stats.created}
          </strong>{" "}
          created ·{" "}
          <strong className="font-semibold tabular-nums text-foreground">
            {stats.done}
          </strong>{" "}
          completed
        </span>
        <NextLink
          className="font-medium text-accent hover:underline"
          href={`/t/${teamSlug}/insights`}
        >
          Open Insights →
        </NextLink>
      </div>
      <ul className="space-y-1.5 text-[12px]">
        {statuses.map((status) => {
          const count = stats.byStatus[status] ?? 0;

          return (
            <li key={status} className="space-y-0.5">
              <div className="flex justify-between">
                <span className="text-muted">{STATUS_LABELS[status]}</span>
                <span className="tabular-nums text-foreground">{count}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-default">
                <div
                  className="h-full rounded-full bg-accent/75"
                  style={{
                    width:
                      count > 0 ? `${Math.max(4, (count / max) * 100)}%` : "0%",
                  }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default async function DashboardsPage({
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
  const [dashboards, cycles, stats, analytics] = await Promise.all([
    listDashboards(teamId, teamCtx.user.id),
    cyclesService.listCycles(teamId),
    insightCounts(teamId, {}),
    teamAnalytics(teamId, { userId: teamCtx.user.id }),
  ]);
  const canEdit = teamCtx.membership.role !== "GUEST";

  async function create(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");
    const name = String(formData.get("name") ?? "").trim();

    if (!name) return;
    await createDashboard(
      ctx.team.id,
      ctx.user.id,
      name,
      formData.get("shared") === "on",
      ctx.membership.role,
    );
    revalidatePath(`/t/${teamSlug}/dashboards`);
  }

  async function remove(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");

    await deleteDashboard(
      ctx.team.id,
      String(formData.get("dashboardId") ?? ""),
      ctx.membership.role,
    );
    revalidatePath(`/t/${teamSlug}/dashboards`);
  }

  async function widget(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");

    await addWidget(
      ctx.team.id,
      String(formData.get("dashboardId") ?? ""),
      {
        kind: String(formData.get("kind") ?? "markdown"),
        title: String(formData.get("title") ?? ""),
        body: String(formData.get("body") ?? ""),
      },
      ctx.membership.role,
    );
    revalidatePath(`/t/${teamSlug}/dashboards`);
  }

  async function removeWidget(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");

    await deleteWidget(
      ctx.team.id,
      String(formData.get("widgetId") ?? ""),
      ctx.membership.role,
    );
    revalidatePath(`/t/${teamSlug}/dashboards`);
  }

  return (
    <div className="flex flex-col">
      <ViewToolbar
        description="Combine live team insights, cycle burndown, velocity, and notes in shared or private boards."
        title="Dashboards"
        titleAdornment={
          dashboards.length > 0 ? (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
              {dashboards.length}
            </span>
          ) : null
        }
      />

      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-6">
        <AnalyticsReports payload={analytics} />

        {canEdit ? (
          <section className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
            <div className="mb-3">
              <h2 className="text-[13px] font-semibold text-foreground">
                Create dashboard
              </h2>
              <p className="text-[11px] text-muted">
                Build a shared team board or keep a private workspace view.
              </p>
            </div>
            <form
              data-compact-form
              action={create}
              className="flex flex-wrap items-center gap-3"
            >
              <TextField
                isRequired
                className="min-w-56 flex-1 sm:max-w-sm"
                name="name"
              >
                <Label className="sr-only">Name</Label>
                <Input
                  className={compactInput}
                  placeholder="Dashboard name (e.g. Engineering pulse)"
                />
              </TextField>
              <CheckboxField
                defaultSelected
                label="Shared with team"
                labelClassName="!text-[12px] text-foreground"
                name="shared"
                value="on"
              />
              <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
                Create dashboard
              </Button>
            </form>
          </section>
        ) : null}

        {dashboards.length === 0 ? (
          <EmptyState
            description="Create a dashboard above to pin live Insights, Cycle Burndown, Velocity charts, and Markdown notes."
            title="No dashboards yet"
          />
        ) : (
          <div className="space-y-6">
            {dashboards.map((dashboard) => (
              <section
                key={dashboard.id}
                className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator pb-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-[16px] font-semibold text-foreground">
                      {dashboard.name}
                    </h2>
                    <span
                      className={
                        dashboard.shared
                          ? "rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-foreground"
                          : "rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted"
                      }
                    >
                      {dashboard.shared ? "Shared" : "Private"}
                    </span>
                    <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] tabular-nums text-muted">
                      {dashboard.widgets.length}{" "}
                      {dashboard.widgets.length === 1 ? "widget" : "widgets"}
                    </span>
                  </div>
                  {canEdit ? (
                    <form action={remove}>
                      <input
                        name="dashboardId"
                        type="hidden"
                        value={dashboard.id}
                      />
                      <Button
                        className="h-7 px-2.5 text-[12px] text-danger-soft-foreground hover:bg-danger-soft"
                        size="sm"
                        type="submit"
                        variant="ghost"
                      >
                        Delete board
                      </Button>
                    </form>
                  ) : null}
                </div>

                {dashboard.widgets.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-separator bg-surface/40 px-4 py-8 text-center text-[12px] text-muted">
                    No widgets yet. Add an Insight, Burndown, Velocity, or
                    Markdown card below.
                  </div>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2">
                    {dashboard.widgets.map((widgetRow) => {
                      const kindLabel =
                        KIND_LABELS[widgetRow.kind] ?? widgetRow.kind;
                      const heading = widgetRow.title || kindLabel;

                      return (
                        <article
                          key={widgetRow.id}
                          className="flex flex-col justify-between space-y-3 rounded-lg border border-separator bg-background p-4"
                        >
                          <div className="space-y-3">
                            <div className="flex items-start justify-between gap-2 border-b border-separator/70 pb-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <h3
                                  className="truncate text-[13px] font-semibold text-foreground"
                                  title={heading}
                                >
                                  {heading}
                                </h3>
                                <span className="shrink-0 rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-muted">
                                  {kindLabel}
                                </span>
                              </div>
                              {canEdit ? (
                                <form action={removeWidget}>
                                  <input
                                    name="widgetId"
                                    type="hidden"
                                    value={widgetRow.id}
                                  />
                                  <Button
                                    className="h-6 px-2 text-[11px] text-muted hover:text-danger"
                                    size="sm"
                                    type="submit"
                                    variant="ghost"
                                  >
                                    Remove
                                  </Button>
                                </form>
                              ) : null}
                            </div>

                            {widgetRow.kind === "velocity" ? (
                              <VelocityMiniChart cycles={cycles} />
                            ) : widgetRow.kind === "burndown" ? (
                              <BurndownWidgetBody cycles={cycles} />
                            ) : widgetRow.kind === "insight" ? (
                              <InsightWidgetBody
                                stats={stats}
                                teamSlug={teamSlug}
                              />
                            ) : (
                              <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">
                                {widgetRow.body || "Empty note."}
                              </p>
                            )}
                          </div>

                          {widgetRow.kind !== "markdown" && widgetRow.body ? (
                            <p className="border-t border-separator/60 pt-2 text-[12px] text-muted">
                              {widgetRow.body}
                            </p>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                )}

                {canEdit ? (
                  <form
                    data-compact-form
                    action={widget}
                    className="grid items-end gap-2.5 rounded-lg border border-separator bg-surface/50 p-3 sm:grid-cols-[9.5rem_minmax(0,1fr)_minmax(0,1.4fr)_auto]"
                  >
                    <input
                      name="dashboardId"
                      type="hidden"
                      value={dashboard.id}
                    />
                    <SelectField
                      defaultValue="insight"
                      label="Widget type"
                      name="kind"
                      options={[
                        { id: "insight", label: "Insight" },
                        { id: "burndown", label: "Burndown" },
                        { id: "velocity", label: "Velocity" },
                        { id: "markdown", label: "Markdown" },
                      ]}
                      size="sm"
                    />
                    <TextField name="title">
                      <Label className="text-[12px] font-medium text-muted">
                        Title
                      </Label>
                      <Input
                        className={compactInput}
                        placeholder="e.g. Sprint velocity"
                      />
                    </TextField>
                    <TextField name="body">
                      <Label className="text-[12px] font-medium text-muted">
                        Note
                      </Label>
                      <Input
                        className={compactInput}
                        placeholder="Optional context or markdown note"
                      />
                    </TextField>
                    <Button
                      className="h-7 px-3 text-[12px]"
                      size="sm"
                      type="submit"
                      variant="secondary"
                    >
                      Add widget
                    </Button>
                  </form>
                ) : null}
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
