import { CreateDialog } from "../components/Dialog";
import { LoadError } from "../components/UI";
import { useState } from "react";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import {
  IconArrowRight,
  IconBoard,
  PRIORITIES,
  priorityLabel,
  WORKFLOW_STATUSES,
  IconList,
  IconTrash,
  IconUndo,
  IconViews,
  statusLabel,
} from "../components/Icons";
import { useToast } from "../components/Toast";
import {
  Badge,
  Button,
  EmptyState,
  formatRelativeTime,
  PageHeader,
  SkeletonRows,
} from "../components/UI";

function parseFilter(json: string): Record<string, string> {
  try {
    return JSON.parse(json) as Record<string, string>;
  } catch {
    return {};
  }
}

export function SavedViewsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [status, setStatus] = useState("IN_PROGRESS");
  const [priority, setPriority] = useState("");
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
          name: name.trim(),
          layout,
          filter: { ...(status && { status }), ...(priority && { priority }) },
          pinned: true,
          shared: true,
        }),
      }),
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: ["views", team.id] });
      toast({ title: "Saved view created", tone: "success" });
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/teams/${team.id}/views/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["views", team.id] });
      toast({ title: "View deleted", tone: "default" });
    },
  });

  const [params] = useSearchParams();
  const selected = params.get("view");
  const views = (viewsQ.data?.views ?? []).filter(item => !selected || item.id === selected);

  const openView = (v: { layout: string; filterJson: string }) => {
    const f = parseFilter(v.filterJson);
    const qs = new URLSearchParams();
    if (f.status) qs.set("status", f.status);
    if (f.priority) qs.set("priority", f.priority);
    const target = v.layout.toUpperCase() === "BOARD" ? "board" : "issues";
    navigate(`/t/${team.slug}/${target}${qs.toString() ? `?${qs.toString()}` : ""}`);
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        actions={
          <CreateDialog
            title="New view"
            submit="Save view"
            pending={createMut.isPending}
            onCreate={() => createMut.mutateAsync()}
          >
            <label>
              Name
              <input
                data-initial-focus
                aria-label="View name"
                onChange={(e) => setName(e.target.value)}
                placeholder="View name…"
                required
                value={name}
              />
            </label>
            <label>
              Status
              <select
                aria-label="Filter status"
                onChange={(e) => setStatus(e.target.value)}
                value={status}
              >
                <option value="">All statuses</option>
                {WORKFLOW_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(s)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Priority
              <select
                aria-label="Filter priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              >
                <option value="">All priorities</option>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {priorityLabel(p)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Layout
              <select
                aria-label="Layout"
                onChange={(e) => setLayout(e.target.value)}
                value={layout}
              >
                <option value="LIST">List</option>
                <option value="BOARD">Board</option>
              </select>
            </label>
          </CreateDialog>
        }
        count={views.length}
        icon={<IconViews size={15} />}
        title="Saved Views"
      />

      <div className="verk-scroll-thin flex-1 overflow-auto p-5">
        {viewsQ.isError ? (
          <LoadError query={viewsQ} />
        ) : viewsQ.isLoading ? (
          <SkeletonRows count={4} />
        ) : views.length === 0 ? (
          <EmptyState
            description="Save a layout and filters as a shortcut for your team."
            icon={<IconViews size={18} />}
            title="No saved views yet"
          />
        ) : (
          <div className="resource-grid">
            {views.map((v) => {
              const filters = Object.entries(parseFilter(v.filterJson));
              const isBoard = v.layout.toUpperCase() === "BOARD";
              return (
                <div
                  key={v.id}
                  className="flex flex-col rounded-lg border border-separator bg-background p-4 transition-colors hover:border-foreground/25"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {isBoard ? (
                        <IconBoard className="text-muted" size={14} />
                      ) : (
                        <IconList className="text-muted" size={14} />
                      )}
                      <span className="text-[13px] font-semibold text-foreground">{v.name}</span>
                    </div>
                    <Badge mono tone="neutral">
                      {isBoard ? "Board" : "List"}
                    </Badge>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {filters.map(([k, val]) => (
                      <Badge key={k} tone="accent">
                        {k === "status"
                          ? statusLabel(val)
                          : k === "priority"
                            ? priorityLabel(val)
                            : "Custom filter"}
                      </Badge>
                    ))}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-separator/70 pt-3">
                    <Button onClick={() => openView(v)} size="xs" variant="secondary">
                      Open view
                      <IconArrowRight size={11} />
                    </Button>
                    <Button onClick={() => deleteMut.mutate(v.id)} size="xs" variant="ghost">
                      <IconTrash size={12} />
                      Delete
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function DeletedIssuesPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const { toast } = useToast();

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
      toast({ title: "Issue recovered", tone: "success" });
    },
  });

  const items = deletedQ.data?.issues ?? [];

  return (
    <div className="flex h-full flex-col">
      <PageHeader count={items.length} icon={<IconTrash size={15} />} title="Recently Deleted" />

      <div className="verk-scroll-thin flex-1 overflow-auto p-5">
        {deletedQ.isError ? (
          <LoadError query={deletedQ} />
        ) : deletedQ.isLoading ? (
          <SkeletonRows count={4} />
        ) : items.length === 0 ? (
          <EmptyState
            description="Deleted issues stay recoverable here with all comments, attachments, and activity intact."
            icon={<IconTrash size={18} />}
            title="No deleted issues"
          />
        ) : (
          <div className="overflow-hidden border-y border-separator">
            <div className="divide-y divide-separator/70">
              {items.map((i) => (
                <div
                  key={i.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-default/40"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[12px] text-muted">{i.identifier}</span>
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {i.title}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      Deleted {formatRelativeTime(i.deletedAt)}
                    </div>
                  </div>
                  <Button
                    loading={recoverMut.isPending}
                    onClick={() => recoverMut.mutate(i.id)}
                    size="sm"
                    variant="secondary"
                  >
                    <IconUndo size={12} />
                    Recover
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
