import NextLink from "next/link";
import { notFound } from "next/navigation";

import { ViewToolbar } from "@/components/page-header";
import { monthRange, shiftMonth } from "@/lib/dates";
import { requireTeamBySlug } from "@/lib/rbac";
import { serverTranslator } from "@/lib/server-locale";
import { calendarIssues } from "@/lib/services/planning";
import { issueKeyFor } from "@/lib/team-key";

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

const navBtn =
  "inline-flex h-7 items-center px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default";

export default async function CalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }

  const now = new Date();
  const todayStr = dayKey(now);
  const from = query.from ? new Date(`${query.from}T00:00:00.000Z`) : now;
  const { start } = monthRange(Number.isNaN(from.getTime()) ? now : from);
  const { issues } = await calendarIssues(
    teamCtx.team.id,
    teamCtx.user.id,
    start,
  );
  const prev = shiftMonth(start, -1);
  const next = shiftMonth(start, 1);
  const t = await serverTranslator();
  const label = start.toLocaleString("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const firstWeekday = start.getUTCDay();
  const daysInMonth = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const rawCells: Array<Date | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from(
      { length: daysInMonth },
      (_, index) =>
        new Date(
          Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), index + 1),
        ),
    ),
  ];
  const trailingCount = (7 - (rawCells.length % 7)) % 7;
  const cells: Array<Date | null> = [
    ...rawCells,
    ...Array.from({ length: trailingCount }, () => null),
  ];

  return (
    <div className="flex flex-col">
      <ViewToolbar
        actions={
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center divide-x divide-separator overflow-hidden rounded-md border border-separator bg-surface">
              <NextLink
                className={navBtn}
                href={`/t/${teamSlug}/calendar?from=${dayKey(prev)}`}
              >
                ← Previous
              </NextLink>
              <NextLink
                className={navBtn}
                href={`/t/${teamSlug}/calendar?from=${todayStr}`}
              >
                Today
              </NextLink>
              <NextLink
                className={navBtn}
                href={`/t/${teamSlug}/calendar?from=${dayKey(next)}`}
              >
                Next →
              </NextLink>
            </div>
          </div>
        }
        description={`${t("issue.startDate")} · ${t("issue.dueDate")}`}
        title={`${t("calendar.title")} · ${label}`}
        titleAdornment={
          <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
            {issues.length} scheduled
          </span>
        }
      />

      <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-5 md:px-6">
        {/* Legend & summary strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-[12px] text-muted">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full bg-accent" />
              {t("issue.startDate")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full bg-warning" />
              {t("issue.dueDate")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full bg-success" />
              {t("status.DONE")}
            </span>
          </div>
          {issues.length === 0 ? (
            <span>
              No issues with start or due dates in {label}. Set dates on any
              issue to see it here.
            </span>
          ) : null}
        </div>

        {/* Month grid */}
        <div className="overflow-x-auto rounded-xl border border-separator bg-overlay shadow-sm">
          <div className="grid min-w-[700px] grid-cols-7 gap-px bg-separator">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(
              (name, idx) => (
                <div
                  key={name}
                  className={
                    idx === 0 || idx === 6
                      ? "bg-surface/80 px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted"
                      : "bg-surface px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted"
                  }
                >
                  {name}
                </div>
              ),
            )}

            {cells.map((day, index) => {
              const key = day ? dayKey(day) : null;
              const isToday = key === todayStr;
              const weekday = index % 7;
              const isWeekend = weekday === 0 || weekday === 6;
              const dayItems = key
                ? issues.filter(
                    (issue) =>
                      (issue.startDate && dayKey(issue.startDate) === key) ||
                      (issue.dueDate && dayKey(issue.dueDate) === key),
                  )
                : [];

              return (
                <div
                  key={key ?? `pad-${index}`}
                  className={
                    !day
                      ? "min-h-28 bg-surface p-2"
                      : isToday
                        ? "min-h-28 bg-overlay p-2 ring-1 ring-inset ring-accent/50"
                        : isWeekend
                          ? "min-h-28 bg-background p-2"
                          : "min-h-28 bg-overlay p-2"
                  }
                >
                  {day ? (
                    <>
                      <div className="mb-1.5 flex items-center justify-between">
                        <span
                          className={
                            isToday
                              ? "inline-flex size-5 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground"
                              : "text-[11px] font-medium tabular-nums text-muted"
                          }
                        >
                          {day.getUTCDate()}
                        </span>
                        {dayItems.length > 0 ? (
                          <span className="text-[11px] tabular-nums text-muted">
                            {dayItems.length}
                          </span>
                        ) : null}
                      </div>
                      <ul className="space-y-1">
                        {dayItems.map((issue) => {
                          const isStart =
                            issue.startDate && dayKey(issue.startDate) === key;
                          const isDue =
                            issue.dueDate && dayKey(issue.dueDate) === key;
                          const isDone = issue.status === "DONE";
                          const dotClass = isDone
                            ? "bg-success"
                            : isDue
                              ? "bg-warning"
                              : "bg-accent";
                          const kindTitle =
                            isStart && isDue
                              ? "Start & due"
                              : isDue
                                ? "Due"
                                : "Starts";

                          return (
                            <li key={issue.id}>
                              <NextLink
                                className="flex items-center gap-1.5 rounded-md border border-separator bg-surface px-1.5 py-1 text-[11px] text-foreground transition-colors hover:border-accent/40 hover:bg-default"
                                href={`/t/${issue.team.slug}/issues/${issue.number}`}
                                title={`${issueKeyFor(issue.team, issue.number)} ${issue.title} (${kindTitle})`}
                              >
                                <span
                                  className={`size-1.5 shrink-0 rounded-full ${dotClass}`}
                                />
                                <span className="shrink-0 font-mono text-[11px] text-muted">
                                  {issueKeyFor(issue.team, issue.number)}
                                </span>
                                <span
                                  className="min-w-0 truncate"
                                  title={issue.title}
                                >
                                  {issue.title}
                                </span>
                              </NextLink>
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
