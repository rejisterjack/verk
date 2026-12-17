import { z } from "zod";

import { parseEstimate, parsePriority } from "@/lib/priority";

/**
 * Priority and estimate as an agent may send them: the stored name (`HIGH`, `THREE`) or Linear's
 * number (priority 0 to 4; estimate on the team's scale, 0 or null clears it). The services take
 * either form; `normalizeLinearWrite` turns the numbers into names so previews and diffs show
 * what is stored.
 */
export const priorityField = z
  .union([
    z.enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"]),
    z.number().int().min(0).max(4),
  ])
  .describe(
    "Stored name (NONE, URGENT, HIGH, MEDIUM, LOW) or Linear's number: 0 none, 1 urgent, 2 high, 3 medium, 4 low",
  );

export const estimateField = z
  .union([z.string(), z.number().int().min(0)])
  .describe(
    "Stored name (THREE, XL) or a number on the team's scale; 0 clears it",
  );

/** Replaces a numeric `priority` / `estimate` with the stored name; leaves everything else alone. */
export function normalizeLinearWrite<T extends Record<string, unknown>>(
  input: T,
): T {
  const out: Record<string, unknown> = { ...input };

  if (typeof out.priority === "number") {
    out.priority = parsePriority(out.priority) ?? out.priority;
  }
  if (typeof out.estimate === "number") {
    out.estimate = parseEstimate(out.estimate) ?? out.estimate;
  }

  return out as T;
}
