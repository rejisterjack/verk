import { type FormEvent, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";

export function ProjectsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [milestoneName, setMilestoneName] = useState("");
  const [updateBody, setUpdateBody] = useState("");
  const [updateHealth, setUpdateHealth] = useState("ON_TRACK");

  const projectsQuery = useQuery({
    queryKey: ["projects", team.id],
    queryFn: () =>
      apiFetch<{
        projects: Array<{
          id: string;
          name: string;
          status: string;
          summary: string;
          targetDate: string | null;
        }>;
      }>(`/api/teams/${team.id}/projects`),
  });

  const milestonesQuery = useQuery({
    queryKey: ["milestones", team.id, selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiFetch<{
        milestones: Array<{ id: string; name: string; targetDate: string | null }>;
      }>(`/api/teams/${team.id}/projects/${selectedId}/milestones`),
  });

  const updatesQuery = useQuery({
    queryKey: ["proj-updates", team.id, selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiFetch<{
        updates: Array<{ id: string; body: string; health: string; createdAt: string }>;
      }>(`/api/teams/${team.id}/projects/${selectedId}/updates`),
  });

  const createProject = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/projects`, {
        method: "POST",
        body: JSON.stringify({ name }),
      }),
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: ["projects", team.id] });
    },
  });

  const addMilestone = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/projects/${selectedId}/milestones`, {
        method: "POST",
        body: JSON.stringify({ name: milestoneName }),
      }),
    onSuccess: () => {
      setMilestoneName("");
      void qc.invalidateQueries({ queryKey: ["milestones", team.id, selectedId] });
    },
  });

  const addUpdate = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/projects/${selectedId}/updates`, {
        method: "POST",
        body: JSON.stringify({ body: updateBody, health: updateHealth }),
      }),
    onSuccess: () => {
      setUpdateBody("");
      void qc.invalidateQueries({ queryKey: ["proj-updates", team.id, selectedId] });
    },
  });

  const projects = projectsQuery.data?.projects ?? [];
  const active = projects.find((p) => p.id === selectedId);

  return (
    <div className="flex h-full">
      <div className="flex-1 overflow-auto p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-base font-semibold">Projects</h1>
          <form
            className="flex gap-2"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (name.trim()) createProject.mutate();
            }}
          >
            <input
              className="rounded-md border border-separator bg-overlay px-3 py-1.5 text-xs"
              onChange={(e) => setName(e.target.value)}
              placeholder="New project name…"
              value={name}
            />
            <button
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
              type="submit"
            >
              Create
            </button>
          </form>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {projects.map((p) => (
            <button
              key={p.id}
              className={`rounded-lg border p-4 text-left transition-colors ${
                selectedId === p.id
                  ? "border-accent bg-overlay"
                  : "border-separator bg-overlay hover:border-accent/60"
              }`}
              onClick={() => setSelectedId(p.id)}
              type="button"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">{p.name}</span>
                <span className="rounded-full bg-surface px-2 py-0.5 font-mono text-[10px] text-muted">
                  {p.status}
                </span>
              </div>
              {p.summary && (
                <p className="mt-1 line-clamp-2 text-xs text-muted">{p.summary}</p>
              )}
            </button>
          ))}
        </div>
      </div>

      {active && (
        <aside className="flex w-96 shrink-0 flex-col gap-4 overflow-y-auto border-l border-separator bg-surface p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{active.name}</h2>
            <button
              className="text-xs text-muted hover:text-foreground"
              onClick={() => setSelectedId(null)}
              type="button"
            >
              Close
            </button>
          </div>

          <section>
            <h3 className="text-xs font-semibold text-muted">Milestones</h3>
            <div className="mt-2 space-y-1.5">
              {(milestonesQuery.data?.milestones ?? []).map((m) => (
                <div
                  key={m.id}
                  className="rounded-md border border-separator bg-overlay px-2.5 py-1.5 text-xs"
                >
                  {m.name}
                </div>
              ))}
            </div>
            <form
              className="mt-2 flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (milestoneName.trim()) addMilestone.mutate();
              }}
            >
              <input
                className="flex-1 rounded-md border border-separator bg-background px-2 py-1 text-xs"
                onChange={(e) => setMilestoneName(e.target.value)}
                placeholder="Add milestone…"
                value={milestoneName}
              />
              <button
                className="rounded-md bg-accent px-2.5 py-1 text-xs text-accent-foreground"
                type="submit"
              >
                Add
              </button>
            </form>
          </section>

          <section className="border-t border-separator pt-3">
            <h3 className="text-xs font-semibold text-muted">Status Updates</h3>
            <form
              className="mt-2 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (updateBody.trim()) addUpdate.mutate();
              }}
            >
              <select
                className="w-full rounded-md border border-separator bg-background px-2 py-1 text-xs"
                onChange={(e) => setUpdateHealth(e.target.value)}
                value={updateHealth}
              >
                <option value="ON_TRACK">On Track</option>
                <option value="AT_RISK">At Risk</option>
                <option value="OFF_TRACK">Off Track</option>
              </select>
              <textarea
                className="h-16 w-full resize-none rounded-md border border-separator bg-background p-2 text-xs"
                onChange={(e) => setUpdateBody(e.target.value)}
                placeholder="Write a project update…"
                value={updateBody}
              />
              <button
                className="w-full rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium text-accent-foreground"
                type="submit"
              >
                Post Update
              </button>
            </form>

            <div className="mt-3 space-y-2">
              {(updatesQuery.data?.updates ?? []).map((u) => (
                <div
                  key={u.id}
                  className="rounded-md border border-separator bg-overlay p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span className="text-accent">{u.health}</span>
                    <span className="text-muted">{u.createdAt.slice(0, 10)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-foreground">{u.body}</p>
                </div>
              ))}
            </div>
          </section>
        </aside>
      )}
    </div>
  );
}

export function AgentsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const [issueRef, setIssueRef] = useState("");
  const [snapshotMd, setSnapshotMd] = useState<string | null>(null);

  const claimsQuery = useQuery({
    queryKey: ["agent-claims", team.id],
    queryFn: () =>
      apiFetch<{
        claims: Array<{
          issueId: string;
          agentUserId: string;
          state: string;
          leaseExpiresAt: string;
          note: string;
        }>;
      }>(`/api/teams/${team.id}/agent/claims`),
  });

  const claimMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/agent/claims`, {
        method: "POST",
        body: JSON.stringify({ issue: issueRef, note: "Claimed from desktop" }),
      }),
    onSuccess: () => {
      setIssueRef("");
      void qc.invalidateQueries({ queryKey: ["agent-claims", team.id] });
    },
  });

  const releaseMut = useMutation({
    mutationFn: (issueId: string) =>
      apiFetch(`/api/teams/${team.id}/agent/claims/${issueId}/release`, {
        method: "POST",
        body: JSON.stringify({ force: true }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["agent-claims", team.id] });
    },
  });

  const generateSnapshot = async () => {
    const res = await apiFetch<{ markdown: string }>(
      `/api/teams/${team.id}/agent/context`,
      {
        method: "POST",
        body: JSON.stringify({ kind: "team", targetId: team.id, tokenBudget: 16000 }),
      },
    );
    setSnapshotMd(res.markdown);
  };

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold">Coding Agents & Context Plane</h1>
          <p className="text-xs text-muted">
            Manage active agent claims or generate a bounded Markdown context brief.
          </p>
        </div>
        <button
          className="rounded-md border border-separator bg-overlay px-3 py-1.5 text-xs font-medium hover:bg-default"
          onClick={() => void generateSnapshot()}
          type="button"
        >
          Generate Agent Brief Snapshot
        </button>
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (issueRef.trim()) claimMut.mutate();
        }}
      >
        <input
          className="w-64 rounded-md border border-separator bg-overlay px-3 py-1.5 font-mono text-xs"
          onChange={(e) => setIssueRef(e.target.value)}
          placeholder="Issue key (e.g. ENG-1)…"
          value={issueRef}
        />
        <button
          className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
          type="submit"
        >
          Claim Issue
        </button>
      </form>

      <div className="space-y-2">
        {(claimsQuery.data?.claims ?? []).map((c) => (
          <div
            key={c.issueId}
            className="flex items-center justify-between rounded-lg border border-separator bg-overlay px-4 py-3 text-xs"
          >
            <div>
              <div className="font-mono font-medium">{c.issueId}</div>
              <div className="text-muted">
                {c.note || "Active lease"} · expires {c.leaseExpiresAt.slice(0, 19)}
              </div>
            </div>
            <button
              className="rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1 text-xs text-danger"
              onClick={() => releaseMut.mutate(c.issueId)}
              type="button"
            >
              Force Release
            </button>
          </div>
        ))}
        {(claimsQuery.data?.claims ?? []).length === 0 && (
          <div className="rounded-lg border border-separator bg-surface p-6 text-center text-xs text-muted">
            No active coding-agent claims.
          </div>
        )}
      </div>

      {snapshotMd && (
        <pre className="max-h-72 overflow-auto rounded-lg border border-separator bg-surface p-4 font-mono text-xs">
          {snapshotMd}
        </pre>
      )}
    </div>
  );
}