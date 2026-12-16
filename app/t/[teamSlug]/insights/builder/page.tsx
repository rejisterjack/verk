import NextLink from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { Button, Input, Label, TextField } from "@/components/ui/form-controls";
import { InsightReports } from "@/components/insight-reports";
import { ViewToolbar } from "@/components/page-header";
import { SelectField } from "@/components/ui/select-field";
import { DIMENSIONS, isDimension, isMeasure, MEASURES } from "@/lib/insights";
import { requireTeamBySlug } from "@/lib/rbac";
import { roleAtLeast } from "@/lib/roles";
import { listReports } from "@/lib/services/insight-reports";
import { runInsight } from "@/lib/services/insights";

/**
 * A small chart builder: choose what to measure and how to group it, and optionally narrow the
 * issues with the same filter JSON the issues page uses (Issues → Filters shows it in the URL).
 */
export default async function InsightsBuilderPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{
    measure?: string;
    dimension?: string;
    filter?: string;
  }>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const measure = isMeasure(query.measure) ? query.measure : "count";
  const dimension = isDimension(query.dimension) ? query.dimension : "status";
  const unit = MEASURES.find((m) => m.id === measure)!.unit;
  let result: Awaited<ReturnType<typeof runInsight>> | null = null;
  let error: string | null = null;

  try {
    result = await runInsight(teamCtx.team.id, teamCtx.user.id, {
      measure,
      dimension,
      filter: query.filter || undefined,
    });
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not run that query";
  }
  const max = Math.max(1, ...(result?.buckets.map((b) => b.value) ?? [1]));
  const reports = await listReports(teamCtx.team.id, teamCtx.user.id);

  return (
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        actions={
          <NextLink
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={`/t/${teamSlug}/insights`}
          >
            ← Back to insights
          </NextLink>
        }
        description="Measure issues by status, person, project, label or week."
        title="Insights builder"
      />
      <div className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-4 py-6 md:px-6">
        <form
          action={`/t/${teamSlug}/insights/builder`}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-separator bg-overlay p-4 text-[12px] shadow-sm"
          method="get"
        >
          <SelectField
            className="w-44"
            defaultValue={measure}
            fullWidth={false}
            label="Measure"
            name="measure"
            options={MEASURES.map((m) => ({ id: m.id, label: m.label }))}
            size="sm"
          />
          <SelectField
            className="w-44"
            defaultValue={dimension}
            fullWidth={false}
            label="Group by"
            name="dimension"
            options={DIMENSIONS.map((d) => ({ id: d.id, label: d.label }))}
            size="sm"
          />
          <TextField
            className="min-w-60 flex-1"
            defaultValue={query.filter ?? ""}
            name="filter"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Filter (optional JSON)
            </Label>
            <Input
              className="!h-7 !min-h-7 !px-2.5 !py-0 font-mono !text-[12px] leading-none"
              placeholder='{"field":"status","op":"is","value":"TODO"}'
            />
          </TextField>
          <Button
            className="h-7 px-3.5 text-[12px] font-medium"
            size="sm"
            type="submit"
            variant="primary"
          >
            Run
          </Button>
        </form>

        <InsightReports
          canSave={teamCtx.membership.role !== "GUEST"}
          current={{ measure, dimension, filter: query.filter ?? "" }}
          isAdmin={roleAtLeast(teamCtx.membership.role, "ADMIN")}
          reports={reports.map((report) => ({
            id: report.id,
            name: report.name,
            measure: report.measure,
            dimension: report.dimension,
            filter: report.filter,
            shared: report.shared,
            mine: report.ownerId === teamCtx.user.id,
          }))}
          teamSlug={teamSlug}
        />

        {error ? (
          <div className="rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-[13px] text-danger-soft-foreground">
            {error}
          </div>
        ) : null}
        {result ? (
          <section className="rounded-xl border border-separator bg-overlay p-4 text-[13px] shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-3">
              <h2 className="text-[13px] font-semibold text-foreground">
                Query results
              </h2>
              <p className="text-[12px] tabular-nums text-muted">
                {result.rows} issue{result.rows === 1 ? "" : "s"}
                {result.truncated ? " (the newest 20,000)" : ""}
                {unit === "issues" ? "" : ` · overall ${result.total} ${unit}`}
              </p>
            </div>
            {result.buckets.length === 0 ? (
              <div className="pt-4">
                <EmptyState
                  description="Try relaxing the optional JSON filter or selecting another dimension."
                  title="No matching data"
                />
              </div>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {result.buckets.slice(0, 40).map((bucket) => (
                  <li key={bucket.key} className="flex items-center gap-3">
                    <span
                      className="w-28 shrink-0 truncate text-[13px] text-foreground sm:w-40"
                      title={bucket.label}
                    >
                      {bucket.label}
                    </span>
                    <div className="h-4 flex-1 overflow-hidden rounded bg-default">
                      <div
                        className="h-full bg-accent"
                        style={{
                          width: `${Math.max(1, (bucket.value / max) * 100)}%`,
                        }}
                      />
                    </div>
                    <span className="w-20 shrink-0 text-right text-[12px] tabular-nums text-muted sm:w-24">
                      {bucket.value}{" "}
                      {bucket.value === 1 && unit === "issues" ? "issue" : unit}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}
