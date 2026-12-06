import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { recordAudit } from "@/lib/audit";
import { teamAnalytics } from "@/lib/services/analytics";

function csvCell(value: unknown): string {
  const text = String(value ?? "");

  // Formula-safe: a leading =, +, - or @ would execute in a spreadsheet.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;

  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * `GET ?format=csv|json&days=30` — the analytics series and reports as a download.
 * CSV is one row per snapshot day; JSON carries the full dashboard payload.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "ADMIN");
    const url = new URL(request.url);
    const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
    const days = Number(url.searchParams.get("days")) || 30;
    const payload = await teamAnalytics(teamId, { days });
    const stamp = new Date().toISOString().slice(0, 10);
    const name = `${auth.team.slug}-analytics-${stamp}`;
    const actor = {
      id: auth.user.id!,
      name: auth.user.name,
      email: auth.user.email,
    };

    await recordAudit({
      teamId,
      actor,
      action: "export.downloaded",
      targetType: "analytics",
      summary: `Exported analytics as ${format.toUpperCase()}`,
      metadata: { format, days },
    });

    if (format === "csv") {
      // One row per day; the richer per-day detail (aging, percentiles, SLA) is in JSON.
      const header = [
        "day",
        "backlog",
        "todo",
        "in_progress",
        "completed_issues",
        "completed_points",
      ];
      const lines = [
        header.join(","),
        ...payload.flow.map((entry) =>
          [
            entry.day,
            entry.counts.BACKLOG ?? 0,
            entry.counts.TODO ?? 0,
            entry.counts.IN_PROGRESS ?? 0,
            entry.completed,
            entry.completedPoints,
          ]
            .map(csvCell)
            .join(","),
        ),
      ];

      return new Response(lines.join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${name}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return new Response(JSON.stringify(payload, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
