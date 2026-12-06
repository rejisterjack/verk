import {
  CalendarDate,
  CalendarDateTime,
  fromDate,
} from "@internationalized/date";

const CLOSED = new Set(["DONE", "CANCELLED"]);

export type SlaWindow = {
  timezone?: string;
  startHour?: number;
  endHour?: number;
  weekdays?: string;
};

function safeTimeZone(timeZone: string | undefined): string {
  const candidate = timeZone || "UTC";

  try {
    // Validate once before @internationalized/date tries to resolve offsets.
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format();

    return candidate;
  } catch {
    return "UTC";
  }
}

/**
 * Business hours elapsed between two instants in the configured IANA timezone.
 * Calendar-day boundaries are converted through @internationalized/date, so DST days
 * contribute their actual elapsed time. `capHours` lets SLA callers stop once the
 * target is exceeded instead of walking years of history for an already-late issue.
 */
export function businessHoursBetween(
  start: Date,
  end: Date,
  opts: SlaWindow = {},
  capHours = Number.POSITIVE_INFINITY,
): number {
  if (end.getTime() <= start.getTime()) return 0;
  const timeZone = safeTimeZone(opts.timezone);
  const startHour = Math.min(23, Math.max(0, opts.startHour ?? 0));
  const endHour = Math.min(24, Math.max(startHour + 1, opts.endHour ?? 24));
  const allowed = new Set((opts.weekdays || "1,2,3,4,5").split(","));
  const startLocal = fromDate(start, timeZone);
  const endLocal = fromDate(end, timeZone);
  let day = new CalendarDate(startLocal.year, startLocal.month, startLocal.day);
  const last = new CalendarDate(endLocal.year, endLocal.month, endLocal.day);
  const capMs = Number.isFinite(capHours)
    ? Math.max(0, capHours) * 3_600_000
    : Number.POSITIVE_INFINITY;
  let elapsedMs = 0;

  while (day.compare(last) <= 0) {
    // CalendarDate.toString is ISO, whose midnight weekday is stable in UTC.
    const weekday = new Date(`${day.toString()}T00:00:00.000Z`).getUTCDay();
    const isoWeekday = weekday === 0 ? "7" : String(weekday);

    if (allowed.has(isoWeekday)) {
      const windowStart = new CalendarDateTime(
        day.year,
        day.month,
        day.day,
        startHour,
      ).toDate(timeZone);
      const windowEnd =
        endHour === 24
          ? day.add({ days: 1 }).toDate(timeZone)
          : new CalendarDateTime(day.year, day.month, day.day, endHour).toDate(
              timeZone,
            );
      const overlapStart = Math.max(start.getTime(), windowStart.getTime());
      const overlapEnd = Math.min(end.getTime(), windowEnd.getTime());

      if (overlapEnd > overlapStart) {
        elapsedMs += overlapEnd - overlapStart;
        if (elapsedMs >= capMs) return elapsedMs / 3_600_000;
      }
    }
    day = day.add({ days: 1 });
  }

  return elapsedMs / 3_600_000;
}

export function withinSlaWindow(
  now: Date,
  opts: {
    timezone?: string;
    startHour?: number;
    endHour?: number;
    weekdays?: string;
  },
): boolean {
  const timeZone = opts.timezone || "UTC";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const weekday = parts.find((part) => part.type === "weekday")?.value ?? "Mon";
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const dayIndex: Record<string, string> = {
    Mon: "1",
    Tue: "2",
    Wed: "3",
    Thu: "4",
    Fri: "5",
    Sat: "6",
    Sun: "7",
  };
  const allowed = (opts.weekdays || "1,2,3,4,5").split(",");
  const start = opts.startHour ?? 0;
  const end = opts.endHour ?? 24;

  return (
    allowed.includes(dayIndex[weekday] ?? "1") && hour >= start && hour < end
  );
}

export function slaBreached(
  priority: string,
  status: string,
  createdAt: Date,
  slaHours: unknown,
  now = new Date(),
  window?: SlaWindow,
): boolean {
  if (CLOSED.has(status)) return false;
  if (window && !withinSlaWindow(now, window)) return false;
  if (!slaHours || typeof slaHours !== "object" || Array.isArray(slaHours)) {
    return false;
  }
  const hours = (slaHours as Record<string, unknown>)[priority];

  if (typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0) {
    return false;
  }

  return now.getTime() - createdAt.getTime() > hours * 3_600_000;
}
