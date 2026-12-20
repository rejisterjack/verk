/**
 * When a team's next cycle runs, from its schedule. Pure: every calendar calculation goes
 * through @internationalized/date, so a start day and hour land on the same wall-clock time
 * in the team's timezone whatever the server's, and a DST day keeps its real length.
 */
import { CalendarDate, fromDate } from "@internationalized/date";

export type CycleSchedule = {
  durationWeeks: number;
  cooldownDays: number;
  /** ISO weekday, 1 = Monday … 7 = Sunday. Null keeps the day the previous cycle ended. */
  startWeekday: number | null | undefined;
  /** Hour of the day in `timezone`. Null keeps the time the previous cycle ended. */
  startHour: number | null | undefined;
  timezone: string | null | undefined;
};

/** An IANA zone the platform accepts, or UTC. An unknown name never stops a schedule. */
export function safeTimeZone(timeZone: string | null | undefined): string {
  const candidate = timeZone || "UTC";

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format();

    return candidate;
  } catch {
    return "UTC";
  }
}

/** ISO weekday of a calendar day: 1 = Monday … 7 = Sunday. */
export function isoWeekday(day: CalendarDate): number {
  // CalendarDate.toString is ISO, whose midnight weekday is stable in UTC.
  const weekday = new Date(`${day.toString()}T00:00:00.000Z`).getUTCDay();

  return weekday === 0 ? 7 : weekday;
}

/**
 * The window of the cycle that follows `after`: the previous cycle's end, or now for a
 * team's first cycle. The cooldown is a gap between the two windows; it never delays the
 * rollover itself, which is taken at the boundary. The start never lands before `after`.
 */
export function nextCycleWindow(
  schedule: CycleSchedule,
  after: Date,
): { start: Date; end: Date } {
  const timeZone = safeTimeZone(schedule.timezone);
  const weeks = Math.max(1, Math.round(schedule.durationWeeks || 2));
  const cooldown = Math.max(0, Math.round(schedule.cooldownDays || 0));
  let local = fromDate(after, timeZone).add({ days: cooldown });

  if (schedule.startWeekday) {
    const day = new CalendarDate(local.year, local.month, local.day);
    const forward = (schedule.startWeekday - isoWeekday(day) + 7) % 7;

    local = local.add({ days: forward });
  }
  if (schedule.startHour != null) {
    local = local.set({
      hour: schedule.startHour,
      minute: 0,
      second: 0,
      millisecond: 0,
    });

    // Nine in the morning of the day an eighteen-hundred cycle ended is in the past.
    if (local.toDate().getTime() < after.getTime())
      local = local.add({ days: schedule.startWeekday ? 7 : 1 });
  }

  return {
    start: local.toDate(),
    end: local.add({ weeks }).toDate(),
  };
}
