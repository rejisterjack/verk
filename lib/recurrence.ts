import type { RepeatFrequency } from "@/lib/generated/prisma/client";

import { fromAbsolute } from "@internationalized/date";

export type RepeatRule = {
  anchor: Date;
  frequency: RepeatFrequency;
  every: number;
  timeZone: string;
  endsAt?: Date | null;
};

export function nextOccurrence(rule: RepeatRule, after: Date): Date | null {
  if (!Number.isInteger(rule.every) || rule.every < 1 || rule.every > 365)
    throw new RangeError("Invalid interval");
  const start = fromAbsolute(rule.anchor.getTime(), rule.timeZone);
  const unit = (
    {
      DAILY: "days",
      WEEKLY: "weeks",
      MONTHLY: "months",
      YEARLY: "years",
    } as const
  )[rule.frequency];
  // Always add to the original wall time. February and DST changes must not move later dates.
  const dateAt = (n: number) => start.add({ [unit]: n * rule.every }).toDate();
  let lo = 0,
    hi = 1;

  if (rule.anchor > after)
    return rule.endsAt && rule.endsAt < rule.anchor ? null : rule.anchor;
  while (dateAt(hi) <= after) {
    if (hi > 4_000_000) return null;
    hi *= 2;
  }
  while (lo + 1 < hi) {
    const middle = Math.floor((lo + hi) / 2);

    if (dateAt(middle) > after) hi = middle;
    else lo = middle;
  }
  const result = dateAt(hi);

  return rule.endsAt && result > rule.endsAt ? null : result;
}
