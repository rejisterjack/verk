import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";

export function TriagePage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();

  const triageQuery = useQuery({
    queryKey: ["triage", team.id],
    queryFn: () =>
      apiFetch<{
        issues: Array<{
          id: string;
          identifier: string;
          title: string;
          priority: string;
          triageAt: string;
        }>;
      }>(`/api/teams/${team.id}/triage`),
  });

  const decideMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: string }) =>
      apiFetch(`/api/teams/${team.id}/triage/${id}`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["triage", team.id] });
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
    },
  });

  const items = triageQuery.data?.issues ?? [];

  return (
    <div className="p-6">
      <h1 className="text-base font-semibold">Triage Queue</h1>
      <p className="mt-0.5 text-xs text-muted">
        Accept incoming issues into Todo, snooze for 24h, or decline / mark duplicate.
      </p>

      <div className="mt-4 space-y-2">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-separator bg-overlay px-4 py-3"
          >
            <div>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-mono text-muted">{item.identifier}</span>
                <span className="font-medium text-foreground">{item.title}</span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-muted">
                Priority: {item.priority}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground hover:opacity-90"
                onClick={() => decideMut.mutate({ id: item.id, decision: "accept" })}
                type="button"
              >
                Accept
              </button>
              <button
                className="rounded-md border border-separator bg-surface px-2.5 py-1 text-xs hover:bg-default"
                onClick={() => decideMut.mutate({ id: item.id, decision: "snooze" })}
                type="button"
              >
                Snooze 24h
              </button>
              <button
                className="rounded-md border border-separator bg-surface px-2.5 py-1 text-xs text-muted hover:bg-default"
                onClick={() => decideMut.mutate({ id: item.id, decision: "duplicate" })}
                type="button"
              >
                Duplicate
              </button>
              <button
                className="rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1 text-xs text-danger hover:opacity-90"
                onClick={() => decideMut.mutate({ id: item.id, decision: "decline" })}
                type="button"
              >
                Decline
              </button>
            </div>
          </div>
        ))}
        {items.length === 0 && (
          <div className="rounded-lg border border-separator bg-surface p-8 text-center text-xs text-muted">
            Triage queue is clear.
          </div>
        )}
      </div>
    </div>
  );
}

export function InboxPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();

  const inboxQuery = useQuery({
    queryKey: ["inbox", team.id],
    queryFn: () =>
      apiFetch<{
        notifications: Array<{
          id: string;
          type: string;
          title: string;
          body: string;
          threadKey: string;
          readAt: string | null;
          createdAt: string;
        }>;
      }>(`/api/teams/${team.id}/inbox`),
  });

  const markMut = useMutation({
    mutationFn: ({
      id,
      read,
      archive,
    }: {
      id: string;
      read?: boolean;
      archive?: boolean;
    }) =>
      apiFetch(`/api/teams/${team.id}/inbox/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ read, archive }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["inbox", team.id] });
    },
  });

  const items = inboxQuery.data?.notifications ?? [];

  return (
    <div className="p-6">
      <h1 className="text-base font-semibold">Inbox</h1>
      <p className="mt-0.5 text-xs text-muted">
        Notifications grouped by issue thread key.
      </p>

      <div className="mt-4 space-y-2">
        {items.map((n) => (
          <div
            key={n.id}
            className={`flex items-center justify-between gap-3 rounded-lg border border-separator px-4 py-3 ${
              n.readAt ? "bg-surface text-muted" : "bg-overlay text-foreground"
            }`}
          >
            <div>
              <div className="flex items-center gap-2 text-xs">
                <span className="rounded-full bg-default px-2 py-0.5 font-mono text-[10px]">
                  {n.type}
                </span>
                <span className="font-medium">{n.title}</span>
              </div>
              {n.body && <p className="mt-1 text-xs text-muted">{n.body}</p>}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                className="rounded-md border border-separator bg-background px-2 py-1 text-xs hover:bg-default"
                onClick={() => markMut.mutate({ id: n.id, read: !n.readAt })}
                type="button"
              >
                {n.readAt ? "Mark unread" : "Mark read"}
              </button>
              <button
                className="rounded-md border border-separator bg-background px-2 py-1 text-xs text-muted hover:bg-default"
                onClick={() => markMut.mutate({ id: n.id, archive: true })}
                type="button"
              >
                Archive
              </button>
            </div>
          </div>
        ))}
        {items.length === 0 && (
          <div className="rounded-lg border border-separator bg-surface p-8 text-center text-xs text-muted">
            Inbox zero.
          </div>
        )}
      </div>
    </div>
  );
}