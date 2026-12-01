import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { Button, Input, Label, TextField } from "@/components/ui/form-controls";
import { ViewToolbar } from "@/components/page-header";
import { SelectField } from "@/components/ui/select-field";
import { requireTeamBySlug } from "@/lib/rbac";
import * as cyclesService from "@/lib/services/cycles";
import * as labelsService from "@/lib/services/labels";
import * as membersService from "@/lib/services/members";
import * as projectsService from "@/lib/services/projects";
import { flowReport } from "@/lib/services/flow-report";
import {
  insightCounts,
  listSavedInsights,
  saveInsight,
} from "@/lib/services/surface";

function WeeklyBars({
  weekly,
}: {
  weekly: { label: string; created: number; done: number }[];
}) {
  const max = Math.max(
    1,
    ...weekly.flatMap((week) => [week.created, week.done]),
  );
  const height = 120;
  const barWidth = 18;
  const gap = 10;
  const groupWidth = barWidth * 2 + 6;
  const width = weekly.length * (groupWidth + gap);

  return (
    <div className="overflow-x-auto border-b border-separator px-4 py-3">
      <div className="mb-3 flex items-center gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-accent" />{" "}
          Created
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-accent/40" />{" "}
          Completed
        </span>
      </div>
      <svg
        aria-label="Weekly created and completed issue counts"
        className="max-w-full text-foreground"
        height={height + 28}
        role="img"
        viewBox={`0 0 ${width} ${height + 28}`}
        width={width}
      >
        {weekly.map((week, index) => {
          const x = index * (groupWidth + gap);
          const createdH = (week.created / max) * height;
          const doneH = (week.done / max) * height;

          return (
            <g key={week.label}>
              <rect
                className="fill-accent"
                height={createdH}
                rx={2}
                width={barWidth}
                x={x}
                y={height - createdH}
              />
              <rect
                className="fill-accent/40"
                height={doneH}
                rx={2}
                width={barWidth}
                x={x + barWidth + 6}
                y={height - doneH}
              />
              <text
                className="fill-muted text-[10px]"
                textAnchor="middle"
                x={x + groupWidth / 2}
                y={height + 16}
              >
                {week.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default async function InsightsPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const pick = (key: string) => {
    const value = query[key];

    return typeof value === "string" && value ? value : undefined;
  };
  const filter = {
    status: pick("status"),
    priority: pick("priority"),
    assigneeId: pick("assigneeId"),
    projectId: pick("projectId"),
    cycleId: pick("cycleId"),
    labelId: pick("labelId"),
    from: pick("from"),
    to: pick("to"),
    group: pick("group"),
  };
  const teamId = teamCtx.team.id;
  const [stats, members, projects, cycles, labels, saved, flow] =
    await Promise.all([
      insightCounts(teamId, filter),
      membersService.listMembers(teamId),
      projectsService.listProjects(teamId),
      cyclesService.listCycles(teamId),
      labelsService.listLabels(teamId),
      listSavedInsights(teamId),
      flowReport(teamId, teamCtx.user.id),
    ]);
  const cards = await Promise.all(
    saved.map(async (card) => ({
      card,
      stats: await insightCounts(
        teamId,
        (card.filterJson ?? {}) as typeof filter,
      ),
    })),
  );
  const statuses = ["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"];
  const priorities = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"];

  return (
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        actions={
          <NextLink
            className="rounded px-2 py-1 text-[12px] text-accent hover:bg-default"
            href={`/t/${teamSlug}/insights/builder`}
          >
            Open the builder →
          </NextLink>
        }
        description={`Created ${stats.created} · Completed ${stats.done}`}
        title="Insights"
      />
      <section className="grid gap-4 border-b border-separator px-4 py-3 md:grid-cols-2">
        <div>
          <h2 className="mb-2 text-[12px] font-medium uppercase text-muted">
            Cumulative flow
          </h2>
          <ul className="space-y-1 text-[12px]">
            {flow.flow.map((day) => (
              <li key={day.day}>
                {day.day}: {day.counts.BACKLOG}/{day.counts.TODO}/
                {day.counts.IN_PROGRESS}/{day.counts.DONE}/
                {day.counts.CANCELLED}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h2 className="mb-2 text-[12px] font-medium uppercase text-muted">
            Cycle time
          </h2>
          <p className="text-[13px]">
            {flow.cycleTimes.length
              ? `${flow.cycleTimes.length} completed · median ${flow.cycleTimes.slice().sort((a, b) => a - b)[Math.floor(flow.cycleTimes.length / 2)]} days`
              : "No completed issues with a start time yet."}
          </p>
        </div>
      </section>
      <section className="border-b border-separator px-4 py-3">
        <div className="flex flex-wrap gap-2">
          {cards.map(({ card, stats: cardStats }) => (
            <div
              key={card.id}
              className="rounded-lg border border-separator px-3 py-2 text-[13px]"
            >
              <p className="font-medium">{card.name}</p>
              <p className="text-muted">
                {cardStats.created} created · {cardStats.done} completed
                {typeof card.filterJson === "object" &&
                card.filterJson &&
                "group" in card.filterJson
                  ? ` · ${String((card.filterJson as { group?: string }).group)}`
                  : ""}
              </p>
              <ul className="mt-1 text-[12px] text-muted">
                {(String(
                  (card.filterJson as { group?: string } | null)?.group ??
                    "assignee",
                ) === "project"
                  ? cardStats.byProject.map((row) => ({
                      key: row.projectId ?? "none",
                      label:
                        projects.find((project) => project.id === row.projectId)
                          ?.name ?? "No project",
                      count: row.count,
                    }))
                  : String(
                        (card.filterJson as { group?: string } | null)?.group,
                      ) === "label"
                    ? cardStats.byLabel.map((row) => ({
                        key: row.labelId,
                        label:
                          labels.find((label) => label.id === row.labelId)
                            ?.name ?? "Label",
                        count: row.count,
                      }))
                    : cardStats.byAssignee.map((row) => ({
                        key: row.assigneeId ?? "none",
                        label:
                          members.find(
                            (member) => member.user.id === row.assigneeId,
                          )?.user.name ?? "Unassigned",
                        count: row.count,
                      }))
                ).map((row) => (
                  <li key={row.key}>
                    {row.label}: {row.count}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <form
          action={async (formData) => {
            "use server";
            await saveInsight(
              teamId,
              String(formData.get("name") ?? ""),
              filter,
            );
            redirect(`/t/${teamSlug}/insights`);
          }}
          className="mt-3 flex items-end gap-2"
        >
          <TextField isRequired className="w-56" name="name">
            <Label className="text-[12px] text-muted">Save this filter</Label>
            <Input className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none" />
          </TextField>
          <Button
            className="h-8 px-3 text-[12px]"
            size="sm"
            type="submit"
            variant="outline"
          >
            Save card
          </Button>
        </form>
      </section>
      <form
        className="flex flex-wrap items-end gap-2 border-b border-separator px-4 py-3"
        method="get"
      >
        <SelectField
          className="w-36"
          defaultValue={pick("status") ?? ""}
          fullWidth={false}
          label="Status"
          name="status"
          options={[
            { id: "", label: "Any" },
            ...statuses.map((status) => ({ id: status, label: status })),
          ]}
          size="sm"
        />
        <SelectField
          className="w-36"
          defaultValue={pick("priority") ?? ""}
          fullWidth={false}
          label="Priority"
          name="priority"
          options={[
            { id: "", label: "Any" },
            ...priorities.map((priority) => ({
              id: priority,
              label: priority,
            })),
          ]}
          size="sm"
        />
        <SelectField
          className="w-44"
          defaultValue={pick("assigneeId") ?? ""}
          fullWidth={false}
          label="Assignee"
          name="assigneeId"
          options={[
            { id: "", label: "Any" },
            ...members.map((member) => ({
              id: member.user.id,
              label: member.user.name ?? member.user.email,
            })),
          ]}
          size="sm"
        />
        <SelectField
          className="w-44"
          defaultValue={pick("projectId") ?? ""}
          fullWidth={false}
          label="Project"
          name="projectId"
          options={[
            { id: "", label: "Any" },
            ...projects.map((project) => ({
              id: project.id,
              label: project.name,
            })),
          ]}
          size="sm"
        />
        <SelectField
          className="w-44"
          defaultValue={pick("cycleId") ?? ""}
          fullWidth={false}
          label="Cycle"
          name="cycleId"
          options={[
            { id: "", label: "Any" },
            ...cycles.map((cycle) => ({ id: cycle.id, label: cycle.name })),
          ]}
          size="sm"
        />
        <SelectField
          className="w-44"
          defaultValue={pick("labelId") ?? ""}
          fullWidth={false}
          label="Label"
          name="labelId"
          options={[
            { id: "", label: "Any" },
            ...labels.map((label) => ({ id: label.id, label: label.name })),
          ]}
          size="sm"
        />
        <SelectField
          className="w-36"
          defaultValue={pick("group") ?? "assignee"}
          fullWidth={false}
          label="Group"
          name="group"
          options={[
            { id: "assignee", label: "Assignee" },
            { id: "label", label: "Label" },
            { id: "project", label: "Project" },
          ]}
          size="sm"
        />
        <TextField
          className="w-36"
          defaultValue={pick("from") ?? ""}
          name="from"
        >
          <Label className="text-[12px] text-muted">From</Label>
          <Input
            className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
            type="date"
          />
        </TextField>
        <TextField className="w-36" defaultValue={pick("to") ?? ""} name="to">
          <Label className="text-[12px] text-muted">To</Label>
          <Input
            className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
            type="date"
          />
        </TextField>
        <Button className="h-8 px-3 text-[12px]" size="sm" type="submit">
          Apply
        </Button>
      </form>
      <WeeklyBars weekly={stats.weekly} />
      <ul className="divide-y divide-separator border-b border-separator text-[13px]">
        {(pick("group") === "project"
          ? stats.byProject.map((row) => ({
              key: row.projectId ?? "none",
              label:
                projects.find((project) => project.id === row.projectId)
                  ?.name ?? "No project",
              count: row.count,
            }))
          : pick("group") === "label"
            ? stats.byLabel.map((row) => ({
                key: row.labelId,
                label:
                  labels.find((label) => label.id === row.labelId)?.name ??
                  "Label",
                count: row.count,
              }))
            : stats.byAssignee.map((row) => ({
                key: row.assigneeId ?? "none",
                label:
                  members.find((member) => member.user.id === row.assigneeId)
                    ?.user.name ?? "Unassigned",
                count: row.count,
              }))
        ).map((row) => (
          <li key={row.key} className="flex justify-between px-4 py-1.5">
            <span>{row.label}</span>
            <span className="text-muted">{row.count}</span>
          </li>
        ))}
      </ul>
      <ul className="divide-y divide-separator border-b border-separator text-[13px]">
        {Object.entries(stats.byStatus).map(([status, count]) => (
          <li key={status} className="flex justify-between px-4 py-1.5">
            <span>
              {status
                .toLowerCase()
                .split("_")
                .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
                .join(" ")}
            </span>
            <span className="text-muted">{count}</span>
          </li>
        ))}
      </ul>
      <ul className="divide-y divide-separator text-[13px]">
        {stats.cycles.map((cycle) => (
          <li key={cycle.id} className="flex justify-between px-4 py-1.5">
            <span>{cycle.name}</span>
            <span className="text-muted">{cycle.percent}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
