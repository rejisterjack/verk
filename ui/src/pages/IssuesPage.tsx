import { type ChangeEvent, type FormEvent, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Issue, type Team } from "../lib/api";

const STATUSES = ["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"] as const;
const PRIORITIES = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"] as const;

export function IssuesPage({ mode }: { mode: "list" | "board" }) {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();

  // Create form
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState("MEDIUM");
  const [newStatus, setNewStatus] = useState("TODO");

  // Filters & bulk selection
  const [filterSearch, setFilterSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterPriority, setFilterPriority] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  // Detail drawer state
  const [selected, setSelected] = useState<Issue | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [drawerTab, setDrawerTab] = useState<"comments" | "attachments" | "activity">("comments");
  const [commentText, setCommentText] = useState("");
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);

  const openDetail = (issue: Issue) => {
    setSelected(issue);
    setEditTitle(issue.title);
    setEditDesc(issue.description);
    setConflictBanner(null);
  };

  const qs = new URLSearchParams();
  if (filterStatus) qs.set("status", filterStatus);
  if (filterPriority) qs.set("priority", filterPriority);
  if (filterSearch.trim()) qs.set("search", filterSearch.trim());
  if (includeArchived) qs.set("includeArchived", "true");

  const issuesQuery = useQuery({
    queryKey: ["issues", team.id, filterStatus, filterPriority, filterSearch, includeArchived],
    queryFn: () =>
      apiFetch<{ issues: Issue[] }>(
        `/api/teams/${team.id}/issues${qs.toString() ? `?${qs.toString()}` : ""}`,
      ),
  });

  const commentsQuery = useQuery({
    queryKey: ["comments", team.id, selected?.id],
    enabled: Boolean(selected),
    queryFn: () =>
      apiFetch<{
        comments: Array<{
          id: string;
          body: string;
          resolvedAt: string | null;
          createdAt: string;
          author: { name: string | null; email: string };
        }>;
      }>(`/api/teams/${team.id}/issues/${selected!.id}/comments`),
  });

  const attachmentsQuery = useQuery({
    queryKey: ["attachments", team.id, selected?.id],
    enabled: Boolean(selected) && drawerTab === "attachments",
    queryFn: () =>
      apiFetch<{
        attachments: Array<{
          id: string;
          name: string;
          url: string;
          size: number;
          contentType: string;
        }>;
      }>(`/api/teams/${team.id}/issues/${selected!.id}/attachments`),
  });

  const activityQuery = useQuery({
    queryKey: ["activity", team.id, selected?.id],
    enabled: Boolean(selected) && drawerTab === "activity",
    queryFn: () =>
      apiFetch<{
        activity: Array<{
          id: string;
          field: string;
          fromValue: string;
          toValue: string;
          createdAt: string;
          actor: { name: string | null };
        }>;
      }>(`/api/teams/${team.id}/issues/${selected!.id}/activity`),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch<{ issue: Issue }>(`/api/teams/${team.id}/issues`, {
        method: "POST",
        body: JSON.stringify({
          title: newTitle,
          priority: newPriority,
          status: newStatus,
        }),
      }),
    onSuccess: () => {
      setNewTitle("");
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
    },
  });

  // Board move sends strictly { status, order } with If-Match revision check
  const moveMut = useMutation({
    mutationFn: ({ issue, status }: { issue: Issue; status: string }) =>
      apiFetch<{ issue: Issue }>(`/api/teams/${team.id}/issues/${issue.id}`, {
        method: "PATCH",
        ifMatchRevision: issue.revision,
        body: JSON.stringify({ status, order: Date.now() }),
      }),
    onSuccess: (res) => {
      setConflictBanner(null);
      if (selected?.id === res.issue.id) openDetail(res.issue);
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
    },
    onError: (err) => {
      setConflictBanner(err instanceof Error ? err.message : "Update conflict");
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
    },
  });

  const saveEditMut = useMutation({
    mutationFn: () =>
      apiFetch<{ issue: Issue }>(`/api/teams/${team.id}/issues/${selected!.id}`, {
        method: "PATCH",
        ifMatchRevision: selected!.revision,
        body: JSON.stringify({ title: editTitle, description: editDesc }),
      }),
    onSuccess: (res) => {
      setConflictBanner(null);
      openDetail(res.issue);
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
    },
    onError: (err) => {
      setConflictBanner(err instanceof Error ? err.message : "Save conflict");
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
    },
  });

  const bulkMut = useMutation({
    mutationFn: ({
      action,
      patch,
    }: {
      action: string;
      patch?: Record<string, unknown>;
    }) =>
      apiFetch(`/api/teams/${team.id}/issues/bulk`, {
        method: "POST",
        body: JSON.stringify({ issueIds: checkedIds, action, patch }),
      }),
    onSuccess: () => {
      setCheckedIds([]);
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
    },
  });

  const commentMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/issues/${selected!.id}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: commentText }),
      }),
    onSuccess: () => {
      setCommentText("");
      void qc.invalidateQueries({ queryKey: ["comments", team.id, selected?.id] });
    },
  });

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selected) return;
    const form = new FormData();
    form.append("issueId", selected.id);
    form.append("file", file);
    await apiFetch(`/api/teams/${team.id}/uploads`, {
      method: "POST",
      body: form,
    });
    e.target.value = "";
    void qc.invalidateQueries({ queryKey: ["attachments", team.id, selected.id] });
  };

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    createMut.mutate();
  };

  const issues = issuesQuery.data?.issues ?? [];

  return (
    <div className="flex h-full flex-col">
      <header className="space-y-2 border-b border-separator bg-surface px-6 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-semibold">
              {mode === "board" ? "Board" : "Issues"}
            </h1>
            <p className="text-xs text-muted">{issues.length} issues shown</p>
          </div>

          <form className="flex flex-wrap items-center gap-2" onSubmit={handleCreate}>
            <input
              className="w-60 rounded-md border border-separator bg-background px-3 py-1.5 text-xs focus:border-accent focus:outline-none"
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="New issue title…"
              value={newTitle}
            />
            <select
              className="rounded-md border border-separator bg-background px-2 py-1.5 text-xs"
              onChange={(e) => setNewStatus(e.target.value)}
              value={newStatus}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select
              className="rounded-md border border-separator bg-background px-2 py-1.5 text-xs"
              onChange={(e) => setNewPriority(e.target.value)}
              value={newPriority}
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <button
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground hover:opacity-90"
              type="submit"
            >
              Create
            </button>
          </form>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            className="w-48 rounded-md border border-separator bg-background px-2.5 py-1 text-xs focus:border-accent focus:outline-none"
            onChange={(e) => setFilterSearch(e.target.value)}
            placeholder="Filter title/description…"
            value={filterSearch}
          />
          <select
            className="rounded-md border border-separator bg-background px-2 py-1 text-xs"
            onChange={(e) => setFilterStatus(e.target.value)}
            value={filterStatus}
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            className="rounded-md border border-separator bg-background px-2 py-1 text-xs"
            onChange={(e) => setFilterPriority(e.target.value)}
            value={filterPriority}
          >
            <option value="">All priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-muted">
            <input
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
              type="checkbox"
            />
            Archived
          </label>

          {checkedIds.length > 0 && (
            <div className="ml-auto flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-2.5 py-1">
              <span className="font-mono text-[11px] font-medium">
                {checkedIds.length} selected
              </span>
              <button
                className="rounded-md bg-accent px-2 py-0.5 text-[11px] text-accent-foreground"
                onClick={() =>
                  bulkMut.mutate({ action: "update", patch: { status: "DONE" } })
                }
                type="button"
              >
                Mark Done
              </button>
              <button
                className="rounded-md border border-separator bg-overlay px-2 py-0.5 text-[11px]"
                onClick={() => bulkMut.mutate({ action: "archive" })}
                type="button"
              >
                Archive
              </button>
              <button
                className="rounded-md border border-danger/40 bg-danger/10 px-2 py-0.5 text-[11px] text-danger"
                onClick={() => bulkMut.mutate({ action: "delete" })}
                type="button"
              >
                Delete
              </button>
            </div>
          )}
        </div>
      </header>

      {conflictBanner && (
        <div className="border-b border-warning/40 bg-warning/10 px-6 py-2 text-xs text-warning">
          Optimistic concurrency conflict: {conflictBanner} (refreshed latest server state)
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 overflow-auto p-6">
          {mode === "list" ? (
            <div className="overflow-hidden rounded-lg border border-separator bg-overlay">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-separator bg-surface text-muted">
                  <tr>
                    <th className="w-8 px-3 py-2" />
                    <th className="px-3 py-2 font-medium">Key</th>
                    <th className="px-3 py-2 font-medium">Title</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Priority</th>
                    <th className="px-3 py-2 font-medium">Rev</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {issues.map((issue) => (
                    <tr
                      key={issue.id}
                      className="cursor-pointer hover:bg-default/60"
                      onClick={() => openDetail(issue)}
                    >
                      <td
                        className="px-3 py-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          checked={checkedIds.includes(issue.id)}
                          onChange={() => toggleChecked(issue.id)}
                          type="checkbox"
                        />
                      </td>
                      <td className="px-3 py-2 font-mono text-muted">
                        {issue.identifier}
                      </td>
                      <td className="px-3 py-2 font-medium text-foreground">
                        {issue.title}
                        {issue.archivedAt && (
                          <span className="ml-2 rounded-full bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted">
                            ARCHIVED
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <select
                          className="rounded-md border border-separator bg-background px-1.5 py-0.5 text-[11px]"
                          onChange={(e) => {
                            e.stopPropagation();
                            moveMut.mutate({ issue, status: e.target.value });
                          }}
                          onClick={(e) => e.stopPropagation()}
                          value={issue.status}
                        >
                          {STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-muted">{issue.priorityLabel}</td>
                      <td className="px-3 py-2 font-mono text-muted">
                        v{issue.revision}
                      </td>
                    </tr>
                  ))}
                  {issues.length === 0 && (
                    <tr>
                      <td className="px-4 py-8 text-center text-muted" colSpan={6}>
                        No matching issues. Create one above or press Ctrl+K.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid grid-cols-5 gap-3">
              {STATUSES.map((status) => {
                const colIssues = issues.filter((i) => i.status === status);
                return (
                  <div
                    key={status}
                    className="flex flex-col rounded-xl border border-separator bg-surface p-3"
                  >
                    <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                      <span>{status}</span>
                      <span className="rounded-full bg-default px-2 py-0.5 font-mono text-[11px] text-muted">
                        {colIssues.length}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {colIssues.map((issue) => (
                        <div
                          key={issue.id}
                          className="rounded-lg border border-separator bg-overlay p-2.5 shadow-sm hover:border-accent"
                        >
                          <button
                            className="w-full text-left"
                            onClick={() => openDetail(issue)}
                            type="button"
                          >
                            <div className="flex items-center justify-between font-mono text-[11px] text-muted">
                              <span>{issue.identifier}</span>
                              <span>{issue.priority}</span>
                            </div>
                            <div className="mt-1 text-xs font-medium text-foreground">
                              {issue.title}
                            </div>
                          </button>
                          <div className="mt-2 flex flex-wrap gap-1">
                            {STATUSES.filter((s) => s !== status).map((next) => (
                              <button
                                key={next}
                                className="rounded-md bg-default px-1.5 py-0.5 text-[10px] text-muted hover:text-foreground"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  moveMut.mutate({ issue, status: next });
                                }}
                                type="button"
                              >
                                → {next}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {selected && (
          <aside className="flex w-104 shrink-0 flex-col border-l border-separator bg-surface p-4">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-muted">
                {selected.identifier} · v{selected.revision}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  className="rounded-md border border-separator bg-overlay px-2 py-0.5 text-[11px] hover:bg-default"
                  onClick={async () => {
                    await apiFetch(`/api/teams/${team.id}/issues/${selected.id}/archive`, {
                      method: selected.archivedAt ? "DELETE" : "POST",
                    });
                    setSelected(null);
                    void qc.invalidateQueries({ queryKey: ["issues", team.id] });
                  }}
                  type="button"
                >
                  {selected.archivedAt ? "Restore" : "Archive"}
                </button>
                <button
                  className="rounded-md px-2 py-0.5 text-xs text-muted hover:bg-default"
                  onClick={() => setSelected(null)}
                  type="button"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="mt-2 space-y-2">
              <input
                className="w-full rounded-md border border-separator bg-background px-2.5 py-1.5 text-sm font-semibold focus:border-accent focus:outline-none"
                onChange={(e) => setEditTitle(e.target.value)}
                value={editTitle}
              />
              <textarea
                className="h-24 w-full resize-none rounded-md border border-separator bg-background p-2.5 text-xs focus:border-accent focus:outline-none"
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="Issue description (Markdown)…"
                value={editDesc}
              />
              <button
                className="rounded-md bg-accent px-3 py-1 text-xs font-medium text-accent-foreground"
                onClick={() => saveEditMut.mutate()}
                type="button"
              >
                Save Changes
              </button>
            </div>

            <div className="mt-4 flex gap-1 border-b border-separator pb-2 text-xs">
              {(["comments", "attachments", "activity"] as const).map((t) => (
                <button
                  key={t}
                  className={`rounded-md px-2.5 py-1 capitalize ${
                    drawerTab === t
                      ? "bg-default font-medium text-foreground"
                      : "text-muted hover:bg-default/60"
                  }`}
                  onClick={() => setDrawerTab(t)}
                  type="button"
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="mt-3 flex-1 overflow-y-auto">
              {drawerTab === "comments" && (
                <div className="space-y-2">
                  {(commentsQuery.data?.comments ?? []).map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg border border-separator bg-overlay p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium">
                          {c.author.name || c.author.email}
                        </span>
                        <div className="flex gap-1.5 text-[10px]">
                          <button
                            className="text-accent hover:underline"
                            onClick={async () => {
                              await apiFetch(
                                `/api/teams/${team.id}/comments/${c.id}/resolve`,
                                {
                                  method: "POST",
                                  body: JSON.stringify({ resolved: !c.resolvedAt }),
                                },
                              );
                              void qc.invalidateQueries({
                                queryKey: ["comments", team.id, selected.id],
                              });
                            }}
                            type="button"
                          >
                            {c.resolvedAt ? "Unresolve" : "Resolve"}
                          </button>
                          <button
                            className="text-danger hover:underline"
                            onClick={async () => {
                              await apiFetch(`/api/teams/${team.id}/comments/${c.id}`, {
                                method: "DELETE",
                              });
                              void qc.invalidateQueries({
                                queryKey: ["comments", team.id, selected.id],
                              });
                            }}
                            type="button"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                      <div
                        className={`mt-1 whitespace-pre-wrap ${
                          c.resolvedAt ? "text-muted line-through" : "text-foreground"
                        }`}
                      >
                        {c.body}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {drawerTab === "attachments" && (
                <div className="space-y-2 text-xs">
                  <label className="block cursor-pointer rounded-md border border-dashed border-separator bg-overlay p-3 text-center text-muted hover:border-accent">
                    Click to upload attachment (max 25 MB)
                    <input className="hidden" onChange={handleUpload} type="file" />
                  </label>
                  {(attachmentsQuery.data?.attachments ?? []).map((a) => (
                    <a
                      key={a.id}
                      className="flex items-center justify-between rounded-md border border-separator bg-overlay px-3 py-2 hover:bg-default"
                      href={a.url}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <span className="truncate font-medium">{a.name}</span>
                      <span className="font-mono text-[11px] text-muted">
                        {(a.size / 1024).toFixed(1)} KB
                      </span>
                    </a>
                  ))}
                </div>
              )}

              {drawerTab === "activity" && (
                <div className="space-y-1.5 text-xs">
                  {(activityQuery.data?.activity ?? []).map((a) => (
                    <div
                      key={a.id}
                      className="rounded-md border border-separator bg-overlay px-2.5 py-1.5 text-[11px] text-muted"
                    >
                      <strong className="text-foreground">
                        {a.actor.name || "Member"}
                      </strong>{" "}
                      changed <code className="font-mono">{a.field}</code>:{" "}
                      {a.fromValue || "∅"} →{" "}
                      <span className="text-foreground">{a.toValue || "∅"}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {drawerTab === "comments" && (
              <form
                className="mt-3 flex gap-2 border-t border-separator pt-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (commentText.trim()) commentMut.mutate();
                }}
              >
                <input
                  className="flex-1 rounded-md border border-separator bg-background px-2.5 py-1.5 text-xs focus:border-accent focus:outline-none"
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Write a comment…"
                  value={commentText}
                />
                <button
                  className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
                  type="submit"
                >
                  Send
                </button>
              </form>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}