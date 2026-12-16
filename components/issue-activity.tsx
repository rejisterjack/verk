"use client";

import { useQuery } from "@tanstack/react-query";

import { QueryView } from "@/components/ui/states";
import { apiFetch } from "@/lib/api-fetch";
import { issueKeys } from "@/lib/query-keys";

type Row = {
  id: string;
  kind?: "change" | "comment";
  field: string;
  fromValue: string;
  toValue: string;
  createdAt: string;
  actor: { name: string | null; email: string };
};

/**
 * An issue's activity log. Every state is visible: a skeleton while loading,
 * the reason and a retry if it fails, and "no activity yet" when empty. Before
 * this it rendered nothing at all in those three cases.
 */
export function IssueActivityList({
  teamId,
  issueId,
}: {
  teamId: string;
  issueId: string;
}) {
  const query = useQuery({
    queryKey: issueKeys.activity(teamId, issueId),
    queryFn: () =>
      apiFetch<{ activity: Row[] }>(
        `/api/teams/${teamId}/issues/${issueId}/activity`,
      ),
  });

  return (
    <section className="mt-6 border-t border-separator pt-5">
      <h2 className="text-[13px] font-semibold text-foreground">Activity</h2>
      <div className="mt-2">
        <QueryView
          empty={
            <p className="text-[12px] text-muted">
              No activity yet. Changes and comments will show up here.
            </p>
          }
          isEmpty={(data) => data.activity.length === 0}
          loading={{ label: "Loading activity", rows: 3 }}
          query={query}
        >
          {(data) => (
            <ul className="space-y-1 text-xs text-muted">
              {data.activity.map((row) => (
                <li key={row.id}>
                  {row.kind === "comment"
                    ? `${row.actor.name ?? row.actor.email} commented: ${row.toValue}`
                    : `${row.actor.name ?? row.actor.email} changed ${row.field} from ${row.fromValue || "empty"} to ${row.toValue || "empty"}`}
                </li>
              ))}
            </ul>
          )}
        </QueryView>
      </div>
    </section>
  );
}
