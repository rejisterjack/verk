import { type FormEvent, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";

export function SavedViewsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [status, setStatus] = useState("IN_PROGRESS");
  const [layout, setLayout] = useState("LIST");

  const viewsQ = useQuery({
    queryKey: ["views", team.id],
    queryFn: () =>
      apiFetch<{
        views: Array<{
          id: string;
          name: string;
          layout: string;
          filterJson: string;
        }>;
      }>(`/api/teams/${team.id}/views`),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/views`, {
        method: "POST",
        body: JSON.stringify({
          name,
          layout,
          filter: { status },
          pinned: true,
          shared: true,
        }),
      }),
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: ["views", team.id] });
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/teams/${team.id}/views/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["views", team.id] });
    },
  });

  return (
    <div className="p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-base font-semibold">Saved Views</h1>
        <form
          className="flex gap-2"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (name.trim()) createMut.mutate();
          }}
        >
          <input
            className="rounded-md border border-separator bg-overlay px-3 py-1.5 text-xs"
            onChange={(e) => setName(e.target.value)}
            placeholder="View name…"
            required
            value={name}
          />
          <select
            className="rounded-md border border-separator bg-overlay px-2 py-1.5 text-xs"
            onChange={(e) => setStatus(e.target.value)}
            value={status}
          >
            <option value="TODO">TODO</option>
            <option value="IN_PROGRESS">IN_PROGRESS</option>
            <option value="DONE">DONE</option>
          </select>
          <select
            className="rounded-md border border-separator bg-overlay px-2 py-1.5 text-xs"
            onChange={(e) => setLayout(e.target.value)}
            value={layout}
          >
            <option value="LIST">LIST</option>
            <option value="BOARD">BOARD</option>
          </select>
          <button
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
            type="submit"
          >
            Save View
          </button>
        </form>
      </div>

      <div className="mt-4 space-y-2">
        {(viewsQ.data?.views ?? []).map((v) => (
          <div
            key={v.id}
            className="flex items-center justify-between rounded-lg border border-separator bg-overlay px-4 py-3 text-xs"
          >
            <div>
              <div className="font-medium">{v.name}</div>
              <div className="mt-0.5 font-mono text-[11px] text-muted">
                {v.layout} · {v.filterJson}
              </div>
            </div>
            <button
              className="rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1 text-xs text-danger"
              onClick={() => deleteMut.mutate(v.id)}
              type="button"
            >
              Delete
            </button>
          </div>
        ))}
        {(viewsQ.data?.views.length ?? 0) === 0 && (
          <div className="rounded-lg border border-separator bg-surface p-6 text-center text-xs text-muted">
            No saved views yet.
          </div>
        )}
      </div>
    </div>
  );
}

export function DeletedIssuesPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();

  const deletedQ = useQuery({
    queryKey: ["deleted-issues", team.id],
    queryFn: () =>
      apiFetch<{
        issues: Array<{
          id: string;
          identifier: string;
          title: string;
          deletedAt: string;
        }>;
      }>(`/api/teams/${team.id}/deleted`),
  });

  const recoverMut = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/teams/${team.id}/deleted/${id}/recover`, {
        method: "POST",
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["deleted-issues", team.id] });
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
    },
  });

  return (
    <div className="p-6">
      <h1 className="text-base font-semibold">Recently Deleted Issues</h1>
      <p className="mt-0.5 text-xs text-muted">
        Soft-deleted issues can be recovered cleanly with all comments and history intact.
      </p>
      <div className="mt-4 space-y-2">
        {(deletedQ.data?.issues ?? []).map((i) => (
          <div
            key={i.id}
            className="flex items-center justify-between rounded-lg border border-separator bg-overlay px-4 py-3 text-xs"
          >
            <div>
              <span className="font-mono text-muted">{i.identifier}</span>{" "}
              <span className="font-medium text-foreground">{i.title}</span>
              <div className="font-mono text-[10px] text-muted">
                Deleted {i.deletedAt.slice(0, 19)}
              </div>
            </div>
            <button
              className="rounded-md bg-accent px-3 py-1 text-xs font-medium text-accent-foreground"
              onClick={() => recoverMut.mutate(i.id)}
              type="button"
            >
              Recover
            </button>
          </div>
        ))}
        {(deletedQ.data?.issues.length ?? 0) === 0 && (
          <div className="rounded-lg border border-separator bg-surface p-6 text-center text-xs text-muted">
            Trash is empty.
          </div>
        )}
      </div>
    </div>
  );
}