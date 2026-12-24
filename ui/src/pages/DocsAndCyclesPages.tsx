import { type FormEvent, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";

interface DocItem {
  id: string;
  title: string;
  body: string;
  lifecycle: string;
  revision: number;
  updatedAt: string;
}

export function DocsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const [newTitle, setNewTitle] = useState("");
  const [selected, setSelected] = useState<DocItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [baseBody, setBaseBody] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [shareToken, setShareToken] = useState<string | null>(null);

  const docsQuery = useQuery({
    queryKey: ["documents", team.id],
    queryFn: () =>
      apiFetch<{ documents: DocItem[] }>(`/api/teams/${team.id}/documents`),
  });

  const revsQuery = useQuery({
    queryKey: ["doc-revs", team.id, selected?.id],
    enabled: Boolean(selected),
    queryFn: () =>
      apiFetch<{
        revisions: Array<{
          id: string;
          revisionNumber: number;
          title: string;
          kind: string;
          createdAt: string;
        }>;
      }>(`/api/teams/${team.id}/documents/${selected!.id}/revisions`),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch<{ document: DocItem }>(`/api/teams/${team.id}/documents`, {
        method: "POST",
        body: JSON.stringify({ title: newTitle, body: "# " + newTitle + "\n" }),
      }),
    onSuccess: (res) => {
      setNewTitle("");
      selectDoc(res.document);
      void qc.invalidateQueries({ queryKey: ["documents", team.id] });
    },
  });

  const saveMut = useMutation({
    mutationFn: () =>
      apiFetch<{ document: DocItem }>(
        `/api/teams/${team.id}/documents/${selected!.id}`,
        {
          method: "PATCH",
          ifMatchRevision: selected!.revision,
          body: JSON.stringify({
            title: editTitle,
            body: editBody,
            baseBody,
          }),
        },
      ),
    onSuccess: (res) => {
      setStatusMsg(`Saved revision v${res.document.revision}`);
      selectDoc(res.document);
      void qc.invalidateQueries({ queryKey: ["documents", team.id] });
      void qc.invalidateQueries({ queryKey: ["doc-revs", team.id, res.document.id] });
    },
    onError: (err) => {
      setStatusMsg(
        `Conflict: ${err instanceof Error ? err.message : "Save failed"}`,
      );
    },
  });

  const restoreMut = useMutation({
    mutationFn: (revId: string) =>
      apiFetch<{ document: DocItem }>(
        `/api/teams/${team.id}/documents/${selected!.id}/revisions/${revId}/restore`,
        { method: "POST" },
      ),
    onSuccess: (res) => {
      setStatusMsg(`Restored to v${res.document.revision}`);
      selectDoc(res.document);
      void qc.invalidateQueries({ queryKey: ["documents", team.id] });
      void qc.invalidateQueries({ queryKey: ["doc-revs", team.id, res.document.id] });
    },
  });

  const selectDoc = (d: DocItem) => {
    setSelected(d);
    setEditTitle(d.title);
    setEditBody(d.body);
    setBaseBody(d.body);
    setShareToken(null);
  };

  const createShare = async () => {
    if (!selected) return;
    const res = await apiFetch<{ token: string }>(
      `/api/workspaces/${team.workspaceId}/knowledge/pages/${selected.id}/share-links`,
      { method: "POST", body: JSON.stringify({ expiresInDays: 7 }) },
    );
    setShareToken(res.token);
  };

  const docs = docsQuery.data?.documents ?? [];

  return (
    <div className="flex h-full">
      <div className="flex w-72 shrink-0 flex-col border-r border-separator bg-surface p-4">
        <h1 className="text-sm font-semibold">Docs & Knowledge</h1>
        <form
          className="mt-3 flex gap-1.5"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (newTitle.trim()) createMut.mutate();
          }}
        >
          <input
            className="flex-1 rounded-md border border-separator bg-background px-2.5 py-1.5 text-xs focus:border-accent focus:outline-none"
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="New page title…"
            value={newTitle}
          />
          <button
            className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium text-accent-foreground"
            type="submit"
          >
            New
          </button>
        </form>

        <div className="mt-3 flex-1 space-y-1 overflow-y-auto">
          {docs.map((d) => (
            <button
              key={d.id}
              className={`block w-full rounded-md px-2.5 py-2 text-left text-xs ${
                selected?.id === d.id
                  ? "bg-default font-medium text-foreground"
                  : "text-muted hover:bg-default/60 hover:text-foreground"
              }`}
              onClick={() => selectDoc(d)}
              type="button"
            >
              <div className="truncate">{d.title}</div>
              <div className="mt-0.5 font-mono text-[10px] text-muted">
                v{d.revision} · {d.lifecycle}
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-1 flex-col overflow-hidden p-6">
        {selected ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-3">
              <input
                className="flex-1 bg-transparent text-base font-semibold text-foreground focus:outline-none"
                onChange={(e) => setEditTitle(e.target.value)}
                value={editTitle}
              />
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-muted">
                  v{selected.revision}
                </span>
                <button
                  className="rounded-md border border-separator bg-surface px-2.5 py-1 text-xs hover:bg-default"
                  onClick={() => void createShare()}
                  type="button"
                >
                  Share link
                </button>
                <button
                  className="rounded-md bg-accent px-3 py-1 text-xs font-medium text-accent-foreground"
                  onClick={() => saveMut.mutate()}
                  type="button"
                >
                  Save
                </button>
              </div>
            </div>

            {statusMsg && (
              <div className="mt-2 text-xs text-accent">{statusMsg}</div>
            )}
            {shareToken && (
              <div className="mt-2 rounded-md border border-accent/40 bg-accent/10 px-3 py-1.5 font-mono text-xs">
                Public share endpoint: /api/share/{shareToken}
              </div>
            )}

            <div className="mt-4 flex flex-1 gap-4 overflow-hidden">
              <textarea
                className="flex-1 resize-none rounded-lg border border-separator bg-overlay p-4 font-mono text-xs leading-relaxed text-foreground focus:border-accent focus:outline-none"
                onChange={(e) => setEditBody(e.target.value)}
                placeholder="Write Markdown…"
                value={editBody}
              />

              <div className="w-60 shrink-0 overflow-y-auto rounded-lg border border-separator bg-surface p-3">
                <div className="text-xs font-semibold text-muted">
                  Revision History
                </div>
                <div className="mt-2 space-y-1.5">
                  {(revsQuery.data?.revisions ?? []).map((r) => (
                    <div
                      key={r.id}
                      className="rounded-md border border-separator bg-overlay p-2 text-xs"
                    >
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span>v{r.revisionNumber}</span>
                        <span className="text-muted">{r.kind}</span>
                      </div>
                      <button
                        className="mt-1 text-[11px] text-accent hover:underline"
                        onClick={() => restoreMut.mutate(r.id)}
                        type="button"
                      >
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-xs text-muted">
            Select or create a document to start editing.
          </div>
        )}
      </div>
    </div>
  );
}

export function CyclesPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [banner, setBanner] = useState<string | null>(null);
  const [historyCycleId, setHistoryCycleId] = useState<string | null>(null);

  const cyclesQuery = useQuery({
    queryKey: ["cycles", team.id],
    queryFn: () =>
      apiFetch<{
        cycles: Array<{
          id: string;
          name: string;
          number: number | null;
          startDate: string;
          endDate: string;
          isActive: boolean;
          pausedAt: string | null;
        }>;
      }>(`/api/teams/${team.id}/cycles`),
  });

  const historyQuery = useQuery({
    queryKey: ["cycle-history", team.id, historyCycleId],
    enabled: Boolean(historyCycleId),
    queryFn: () =>
      apiFetch<{
        events: Array<{
          id: string;
          issueNumber: number;
          kind: string;
          status: string | null;
          reason: string | null;
          at: string;
        }>;
      }>(`/api/teams/${team.id}/cycles/${historyCycleId}/history`),
  });

  const createMut = useMutation({
    mutationFn: () => {
      const start = new Date().toISOString().slice(0, 10);
      const end = new Date(Date.now() + 14 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      return apiFetch(`/api/teams/${team.id}/cycles`, {
        method: "POST",
        body: JSON.stringify({ name, startDate: start, endDate: end }),
      });
    },
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: ["cycles", team.id] });
    },
  });

  const lifecycleAction = async (
    id: string,
    action: "activate" | "pause" | "resume" | "advance",
  ) => {
    const res = await apiFetch<{ carried?: number }>(
      `/api/teams/${team.id}/cycles/${id}/${action}`,
      { method: "POST" },
    );
    if (action === "advance") {
      setBanner(
        `Cycle advanced: carried ${res.carried ?? 0} unfinished issue(s) to the next cycle.`,
      );
    } else {
      setBanner(`Cycle ${action}d.`);
    }
    void qc.invalidateQueries({ queryKey: ["cycles", team.id] });
  };

  return (
    <div className="p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-base font-semibold">Cycles</h1>
          <p className="text-xs text-muted">
            Activate, pause/resume, or advance cycles with automatic rollover tracking.
          </p>
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) createMut.mutate();
          }}
        >
          <input
            className="rounded-md border border-separator bg-overlay px-3 py-1.5 text-xs"
            onChange={(e) => setName(e.target.value)}
            placeholder="New cycle name…"
            value={name}
          />
          <button
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
            type="submit"
          >
            Create cycle
          </button>
        </form>
      </div>

      {banner && (
        <div className="mt-3 rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-accent">
          {banner}
        </div>
      )}

      <div className="mt-4 space-y-2">
        {(cyclesQuery.data?.cycles ?? []).map((c) => (
          <div
            key={c.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-separator bg-overlay px-4 py-3 text-xs"
          >
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-foreground">{c.name}</span>
                {c.isActive && (
                  <span className="rounded-full bg-accent/15 px-2 py-0.5 font-mono text-[10px] text-accent">
                    ACTIVE
                  </span>
                )}
                {c.pausedAt && (
                  <span className="rounded-full bg-warning/15 px-2 py-0.5 font-mono text-[10px] text-warning">
                    PAUSED
                  </span>
                )}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-muted">
                {c.startDate.slice(0, 10)} → {c.endDate.slice(0, 10)}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {!c.isActive && (
                <button
                  className="rounded-md border border-separator bg-surface px-2 py-1 hover:bg-default"
                  onClick={() => void lifecycleAction(c.id, "activate")}
                  type="button"
                >
                  Activate
                </button>
              )}
              <button
                className="rounded-md border border-separator bg-surface px-2 py-1 hover:bg-default"
                onClick={() =>
                  void lifecycleAction(c.id, c.pausedAt ? "resume" : "pause")
                }
                type="button"
              >
                {c.pausedAt ? "Resume" : "Pause"}
              </button>
              <button
                className="rounded-md bg-accent px-2.5 py-1 font-medium text-accent-foreground"
                onClick={() => void lifecycleAction(c.id, "advance")}
                type="button"
              >
                Advance & Rollover
              </button>
              <button
                className="rounded-md border border-separator bg-surface px-2 py-1 text-muted hover:bg-default"
                onClick={() =>
                  setHistoryCycleId(historyCycleId === c.id ? null : c.id)
                }
                type="button"
              >
                Scope History
              </button>
            </div>
          </div>
        ))}
      </div>

      {historyCycleId && (
        <div className="mt-6 rounded-xl border border-separator bg-surface p-4">
          <h2 className="text-xs font-semibold">Cycle Scope Events</h2>
          <div className="mt-2 space-y-1 font-mono text-[11px]">
            {(historyQuery.data?.events ?? []).map((ev) => (
              <div key={ev.id} className="flex justify-between text-muted">
                <span>
                  #{ev.issueNumber} · {ev.kind} ({ev.status ?? "-"}) [{ev.reason ?? "-"}]
                </span>
                <span>{ev.at.slice(0, 19)}</span>
              </div>
            ))}
            {(historyQuery.data?.events ?? []).length === 0 && (
              <div className="text-muted">No scope events recorded yet.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}