import type { TimelineSection } from "@/lib/services/timeline";

import NextLink from "next/link";

import { EmptyState } from "@/components/empty-state";
import {
  isoDay,
  placeBar,
  type Range,
  ticks,
  type TimelineZoom,
  todayPosition,
} from "@/lib/timeline";

const TONE_CLASS = {
  done: "bg-success/75 text-success-foreground",
  active: "bg-accent text-accent-foreground",
  planned: "border border-separator bg-surface text-foreground",
  off: "bg-danger/75 text-danger-foreground",
} as const;

const LEGEND = [
  { key: "active", label: "Active", dotClass: "bg-accent" },
  { key: "done", label: "Completed", dotClass: "bg-success/75" },
  {
    key: "planned",
    label: "Planned",
    dotClass: "border border-separator bg-surface",
  },
  { key: "off", label: "At risk / Off track", dotClass: "bg-danger/75" },
] as const;

/**
 * A read-only Gantt-style chart. Pure server rendering: every bar is an absolutely positioned
 * box whose left/width come from `placeBar`, so there is no client JavaScript.
 */
export function TimelineChart({
  sections,
  range,
  zoom,
  teamSlug,
  undated = 0,
}: {
  sections: TimelineSection[];
  range: Range;
  zoom: TimelineZoom;
  teamSlug?: string;
  undated?: number;
}) {
  const gridlines = ticks(range, zoom);
  const today = todayPosition(range);
  const shown = sections.filter((section) => section.rows.length > 0);

  if (!shown.length) {
    return (
      <EmptyState
        action={
          teamSlug ? (
            <NextLink
              className="inline-flex h-8 items-center rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/projects`}
            >
              Open Projects →
            </NextLink>
          ) : undefined
        }
        description={
          undated > 0
            ? `${undated} project${undated === 1 ? " has" : "s have"} no start/target dates yet. Set project dates or shift the window.`
            : "Nothing is scheduled in this window. Give a project a start and target date, or shift the window."
        }
        title="Nothing scheduled in this window"
      />
    );
  }

  return (
    <div className="space-y-3">
      {/* Legend strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-[12px] text-muted">
        <div className="flex flex-wrap items-center gap-4">
          {LEGEND.map((item) => (
            <span key={item.key} className="inline-flex items-center gap-1.5">
              <span
                className={`inline-block size-2 rounded-full ${item.dotClass}`}
              />
              {item.label}
            </span>
          ))}
          {today !== null ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-0.5 bg-accent" />
              Today
            </span>
          ) : null}
        </div>
        {undated > 0 && teamSlug ? (
          <NextLink
            className="inline-flex min-h-6 items-center text-[12px] text-muted hover:text-accent hover:underline"
            href={`/t/${teamSlug}/projects`}
          >
            {undated} undated project{undated === 1 ? "" : "s"} →
          </NextLink>
        ) : null}
      </div>

      {/* Gantt board */}
      <div className="overflow-x-auto rounded-xl border border-separator bg-overlay shadow-sm">
        <div className="min-w-[740px]">
          <div className="sticky top-0 z-10 flex border-b border-separator bg-surface text-[11px] font-medium text-muted">
            <div className="sticky left-0 z-20 w-36 shrink-0 border-r border-separator bg-surface px-3 py-2 sm:w-60 sm:px-4">
              Item
            </div>
            <div className="relative h-8 flex-1">
              {gridlines
                .filter((tick) => tick.label)
                .map((tick) => (
                  <span
                    key={`${tick.left}-${tick.label}`}
                    className="absolute top-2 whitespace-nowrap pl-1.5"
                    style={{ left: `${tick.left}%` }}
                  >
                    {tick.label}
                  </span>
                ))}
              {today !== null ? (
                <span
                  className="absolute top-1.5 -translate-x-1/2 rounded-full bg-accent px-1.5 py-0.5 text-[11px] font-semibold leading-none text-accent-foreground"
                  style={{ left: `${today}%` }}
                >
                  Today
                </span>
              ) : null}
            </div>
          </div>

          {shown.map((section) => (
            <section key={section.key}>
              <div className="flex items-center justify-between border-b border-separator bg-surface/60 px-4 py-1.5">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  {section.title}
                </h2>
                <span className="text-[11px] tabular-nums text-muted">
                  {section.rows.length}
                </span>
              </div>
              {section.rows.map((row) => {
                const bar = placeBar(row, range);

                return (
                  <div
                    key={row.id}
                    className="flex h-10 items-center border-b border-separator/60 text-[13px] transition-colors last:border-b-0 hover:bg-surface/50"
                  >
                    <NextLink
                      className="sticky left-0 z-10 flex h-full w-36 shrink-0 items-center justify-between gap-2 border-r border-separator bg-overlay/95 px-3 backdrop-blur-sm hover:text-accent sm:w-60 sm:px-4"
                      href={row.href}
                      title={
                        row.sublabel
                          ? `${row.label} · ${row.sublabel}`
                          : row.label
                      }
                    >
                      <span
                        className="truncate font-medium text-foreground"
                        title={row.label}
                      >
                        {row.label}
                      </span>
                      {row.sublabel ? (
                        <span className="shrink-0 text-[11px] text-muted">
                          {row.sublabel}
                        </span>
                      ) : null}
                    </NextLink>
                    <div className="relative h-full flex-1">
                      {gridlines.map((tick) => (
                        <span
                          key={`${row.id}-${tick.left}-${tick.label}`}
                          aria-hidden
                          className={
                            tick.label
                              ? "absolute inset-y-0 w-px bg-separator/70"
                              : "absolute inset-y-0 w-px bg-separator/30"
                          }
                          style={{ left: `${tick.left}%` }}
                        />
                      ))}
                      {today !== null ? (
                        <span
                          aria-hidden
                          className="absolute inset-y-0 w-px bg-accent"
                          style={{ left: `${today}%` }}
                        />
                      ) : null}
                      {bar ? (
                        <NextLink
                          className={`absolute top-1/2 flex h-6 -translate-y-1/2 items-center overflow-hidden px-2 text-[11px] font-medium transition-opacity hover:opacity-90 ${
                            TONE_CLASS[row.tone]
                          } ${
                            bar.clippedStart ? "rounded-l-none" : "rounded-l-md"
                          } ${
                            bar.clippedEnd ? "rounded-r-none" : "rounded-r-md"
                          } ${bar.approximate ? "opacity-65" : ""}`}
                          href={row.href}
                          style={{
                            left: `${bar.left}%`,
                            width: `${bar.width}%`,
                          }}
                          title={`${row.label}: ${
                            row.start ? isoDay(row.start) : "?"
                          } → ${row.end ? isoDay(row.end) : "?"}`}
                        >
                          <span className="truncate">{row.label}</span>
                        </NextLink>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
