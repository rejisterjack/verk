import NextLink from "next/link";
import { notFound } from "next/navigation";

import { ViewToolbar } from "@/components/page-header";
import { TimelineChart } from "@/components/timeline-chart";
import { requireTeamBySlug } from "@/lib/rbac";
import { getTimeline } from "@/lib/services/timeline";
import {
  addDays,
  diffDays,
  isoDay,
  parseDay,
  shiftRange,
  visibleRange,
  ZOOMS,
  type TimelineZoom,
} from "@/lib/timeline";

const segmentClass =
  "inline-flex h-7 items-center px-2.5 text-[12px] font-medium transition-colors";

export default async function TimelinePage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{ zoom?: string; from?: string }>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }

  const zoom: TimelineZoom =
    ZOOMS.find((z) => z.id === query.zoom)?.id ?? "quarter";
  const fresh = visibleRange(zoom);
  const fromParam = parseDay(query.from);
  const range = fromParam
    ? {
        from: fromParam,
        to: addDays(fromParam, diffDays(fresh.from, fresh.to)),
      }
    : fresh;
  const { sections, undated } = await getTimeline(
    teamCtx.team.id,
    teamSlug,
    range,
    teamCtx.user.id,
  );

  const base = `/t/${teamSlug}/timeline`;
  const href = (next: { zoom?: TimelineZoom; from?: Date | null }) => {
    const search = new URLSearchParams();

    search.set("zoom", next.zoom ?? zoom);
    if (next.from) search.set("from", isoDay(next.from));

    return `${base}?${search.toString()}`;
  };

  const totalScheduled = sections.reduce((sum, s) => sum + s.rows.length, 0);

  return (
    <div className="flex flex-col">
      <ViewToolbar
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center divide-x divide-separator overflow-hidden rounded-md border border-separator bg-surface">
              <NextLink
                className={`${segmentClass} text-foreground hover:bg-default`}
                href={href({ from: shiftRange(range, -1).from })}
              >
                ← Earlier
              </NextLink>
              <NextLink
                className={`${segmentClass} text-foreground hover:bg-default`}
                href={href({})}
              >
                Today
              </NextLink>
              <NextLink
                className={`${segmentClass} text-foreground hover:bg-default`}
                href={href({ from: shiftRange(range, 1).from })}
              >
                Later →
              </NextLink>
            </div>

            <div className="inline-flex items-center divide-x divide-separator overflow-hidden rounded-md border border-separator bg-surface">
              {ZOOMS.map((option) => {
                const active = option.id === zoom;

                return (
                  <NextLink
                    key={option.id}
                    className={`${segmentClass} ${
                      active
                        ? "bg-accent-soft text-accent-soft-foreground"
                        : "text-muted hover:bg-default hover:text-foreground"
                    }`}
                    href={href({ zoom: option.id, from: fromParam })}
                  >
                    {option.label}
                  </NextLink>
                );
              })}
            </div>
          </div>
        }
        description={`${isoDay(range.from)} → ${isoDay(range.to)}${
          undated
            ? ` · ${undated} project${undated === 1 ? "" : "s"} without dates`
            : ""
        }`}
        title="Timeline"
        titleAdornment={
          totalScheduled > 0 ? (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
              {totalScheduled} scheduled
            </span>
          ) : null
        }
      />

      <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-5 md:px-6">
        <TimelineChart
          range={range}
          sections={sections}
          teamSlug={teamSlug}
          undated={undated}
          zoom={zoom}
        />
      </div>
    </div>
  );
}
