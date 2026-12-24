import { fromDate, toCalendarDate } from "@internationalized/date";
import { z } from "zod";
import { businessHoursBetween } from "./sla";
import { safeTimeZone } from "./cycle-schedule";

export const rotationSchema = z.object({
  start: z.iso.date(),
  days: z.number().int().min(1).max(90),
  people: z.array(z.string().min(1)).max(100),
  overrideId: z.string().min(1).nullable(),
  until: z.iso.date().nullable(),
}).strict().refine(r => !!r.overrideId === !!r.until && new Set(r.people).size === r.people.length,
  "Select distinct owners and an end date for each override");

export type DutyTeam = {
  triageRotation:unknown; triageOwnerId:string|null; timezone:string;
};
export type ClockTeam = {
  slaHours:unknown; slaStartHour:number; slaEndHour:number; slaWeekdays:string; timezone:string;
};
export type QueueItem = {triageAt:Date|null;priority:string;triageElapsedHours:number};

export function dutyOrder(team:DutyTeam, now=new Date()) {
  const parsed = rotationSchema.safeParse(team.triageRotation);
  const choices = new Set<string>();
  if (parsed.success) {
    const {start,days,people,overrideId,until} = parsed.data;
    const today = toCalendarDate(fromDate(now,safeTimeZone(team.timezone))).toString();
    if (overrideId && until && today<=until) choices.add(overrideId);
    if (people.length && today>=start) {
      const index = Math.floor((Date.parse(today)-Date.parse(start))/86400000/days)%people.length;
      for (let i=0; i<people.length; i++) choices.add(people[(index+i)%people.length]!);
    }
  }
  if (team.triageOwnerId) choices.add(team.triageOwnerId);
  return [...choices];
}

export function queueClock(team:ClockTeam, issue:QueueItem, now=new Date()) {
  const limit = (team.slaHours as Record<string,unknown> | null)?.[issue.priority];
  const hours = issue.triageElapsedHours + (issue.triageAt ? businessHoursBetween(issue.triageAt,now,{
    timezone:team.timezone, startHour:team.slaStartHour, endHour:team.slaEndHour, weekdays:team.slaWeekdays,
  }) : 0);
  const remaining = typeof limit === "number" && limit > 0 ? limit-hours : null;
  return {hours,remaining,breached:remaining !== null && remaining<=0};
}

export function snoozeUntil(choice:string, timezone:string, now=new Date()) {
  if (choice !== "1d" && choice !== "1w") return new Date(now.getTime()+3600000);
  return fromDate(now,safeTimeZone(timezone)).add({days:choice === "1w"?7:1})
    .set({hour:9,minute:0,second:0,millisecond:0}).toDate();
}
