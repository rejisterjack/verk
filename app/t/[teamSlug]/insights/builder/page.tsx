import NextLink from "next/link";
import { notFound } from "next/navigation";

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
        description="Measure issues by status, person, project, label or week."
        title="Insights builder"
      />
      <form
        action={`/t/${teamSlug}/insights/builder`}
        className="flex flex-wrap items-end gap-3 border-b border-separator px-4 py-3 text-[12px]"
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
          <Label className="text-[12px] text-muted">
            Filter (optional JSON)
          </Label>
          <Input
            className="!h-8 !min-h-8 !px-2.5 !py-0 font-mono !text-[13px] leading-none"
            placeholder='{"field":"status","op":"is","value":"TODO"}'
          />
        </TextField>
        <Button
          className="h-8 px-3 text-[13px]"
          size="sm"
          type="submit"
          variant="outline"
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

      {error ? <p className="px-4 py-4 text-sm text-danger">{error}</p> : null}
      {result ? (
        <div className="px-4 py-4 text-sm">
          <p className="text-muted">
            {result.rows} issue{result.rows === 1 ? "" : "s"}
            {result.truncated ? " (the newest 20,000)" : ""}
            {unit === "issues" ? "" : ` · overall ${result.total} ${unit}`}
          </p>
          {result.buckets.length === 0 ? (
            <p className="mt-3 text-muted">No data for that selection.</p>
          ) : (
            <ul className="mt-3 space-y-1.5">
              {result.buckets.slice(0, 40).map((bucket) => (
                <li key={bucket.key} className="flex items-center gap-3">
                  <span
                    className="w-28 shrink-0 truncate text-[13px] sm:w-40"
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
                  <span className="w-20 shrink-0 text-right text-[12px] text-muted sm:w-24">
                    {bucket.value} {unit}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
      <p className="px-4 pb-6 text-[12px] text-muted">
        <NextLink
          className="text-accent hover:underline"
          href={`/t/${teamSlug}/insights`}
        >
          ← Back to insights
        </NextLink>
      </p>
    </div>
  );
}
