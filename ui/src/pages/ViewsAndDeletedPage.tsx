import { CreateDialog, Dialog } from "../components/Dialog";
import { LoadError } from "../components/UI";
import { useState } from "react";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team, userMessage } from "../lib/api";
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
import { Badge, Button, EmptyState, formatRelativeTime, PageHeader, SkeletonRows } from "../components/UI";

function parseFilter(json: string): Record<string, string> {
  try {
    return JSON.parse(json) as Record<string, string>;
  } catch {
    return {};
  }
}

type SavedView = {
  id: string;
  name: string;
  layout: string;
  filterJson: string;
  pinned: boolean;
  shared: boolean;
  ownerId: string | null;
};
type Favorite = { id: string; kind: string; targetId: string; folder: string | null };

export function SavedViewsPage() {
  const { team, user } = useOutletContext<{ team: Team; user: { id: string } }>();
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
        views: SavedView[];
      }>(`/api/teams/${team.id}/views`),
  });

  const [editing, setEditing] = useState<SavedView | null>(null);
  const [shared, setShared] = useState(false);
  const [folder, setFolder] = useState("");
  const favorites = useQuery({
    queryKey: ["view-favorites", team.id],
    queryFn: () => apiFetch<{ favorites: Favorite[] }>("/api/teams/" + team.id + "/favorites"),
  });
  const favoritesList = favorites.data?.favorites ?? [];
  const folders = Array.from(
    new Set(favoritesList.filter((f) => f.kind === "view" && f.folder).map((f) => f.folder as string)),
  );
  const favorite = useMutation({
    mutationFn: (body: unknown) =>
      apiFetch("/api/teams/" + team.id + "/favorites", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => {
      void favorites.refetch();
      setFolder("");
    },
  });
  function move(item: Favorite, direction: number) {
    const order = favoritesList.map((f) => f.id);
    const index = order.indexOf(item.id);
    const adjacent = order[index + direction];
    if (!adjacent) return;
    order[index] = adjacent;
    order[index + direction] = item.id;
    favorite.mutate({ orderedIds: order });
  }
  const update = useMutation({
    mutationFn: ({ view, data }: { view: SavedView; data: FormData }) => {
      const filter = { ...parseFilter(view.filterJson) };
      for (const key of ["status", "priority"]) {
        const value = String(data.get(key) ?? "");
        if (value) filter[key] = value;
        else delete filter[key];
      }
      return apiFetch("/api/teams/" + team.id + "/views/" + view.id, {
        method: "PATCH",
        body: JSON.stringify({
          name: data.get("name"),
          layout: data.get("layout"),
          shared: data.has("shared"),
          pinned: data.has("pinned"),
          filter,
        }),
      });
    },
    onSuccess: () => {
      setEditing(null);
      void viewsQ.refetch();
      toast({ title: "View updated", tone: "success" });
    },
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
          shared,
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
  const saved = new Map(
    favoritesList.filter((f) => f.kind === "view").map((item, index) => [item.targetId, { item, index }]),
  );
  const views = (viewsQ.data?.views ?? [])
    .filter(
      (item) =>
        (!selected || item.id === selected) && (!folder || saved.get(item.id)?.item.folder === folder),
    )
    .sort((a, b) => (saved.get(a.id)?.index ?? Infinity) - (saved.get(b.id)?.index ?? Infinity));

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
              <select aria-label="Filter status" onChange={(e) => setStatus(e.target.value)} value={status}>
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
              <select aria-label="Layout" onChange={(e) => setLayout(e.target.value)} value={layout}>
                <option value="LIST">List</option>
                <option value="BOARD">Board</option>
              </select>
            </label>
            <label>
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Share
              with team
            </label>
          </CreateDialog>
        }
        count={views.length}
        icon={<IconViews size={15} />}
        title="Saved Views"
      />

      <div className="verk-scroll-thin flex-1 overflow-auto p-5">
        {editing && (
          <Dialog title="Edit saved view" onClose={() => setEditing(null)}>
            <form
              className="creation-form"
              onSubmit={(e) => {
                e.preventDefault();
                update.mutate({ view: editing, data: new FormData(e.currentTarget) });
              }}
            >
              <label>
                Name
                <input name="name" required defaultValue={editing.name} />
              </label>
              <label>
                Layout
                <select name="layout" defaultValue={editing.layout}>
                  <option value="LIST">List</option>
                  <option value="BOARD">Board</option>
                </select>
              </label>
              <label>
                Status
                <select name="status" defaultValue={parseFilter(editing.filterJson).status ?? ""}>
                  <option value="">All statuses</option>
                  {WORKFLOW_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {statusLabel(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Priority
                <select name="priority" defaultValue={parseFilter(editing.filterJson).priority ?? ""}>
                  <option value="">All priorities</option>
                  {PRIORITIES.map((value) => (
                    <option key={value} value={value}>
                      {priorityLabel(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input type="checkbox" name="shared" defaultChecked={editing.shared} /> Share with team
              </label>
              <label>
                <input type="checkbox" name="pinned" defaultChecked={editing.pinned} /> Pin view
              </label>
              {update.isError && <p role="alert">{userMessage(update.error)}</p>}
              <Button type="submit" variant="primary" loading={update.isPending}>
                Save changes
              </Button>
            </form>
          </Dialog>
        )}
        {!!folders.length && (
          <label className="mb-4 block text-xs">
            Favorite folder
            <select
              className="ml-2 rounded-md border border-separator bg-surface px-2 py-1"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
            >
              <option value="">All views</option>
              {folders.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        )}
        {(favorite.isError || deleteMut.isError) && (
          <p role="alert">{userMessage(favorite.error ?? deleteMut.error)}</p>
        )}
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
              const bookmark = saved.get(v.id)?.item;
              const mayEdit =
                team.role !== "GUEST" && (v.ownerId === user?.id || ["OWNER", "ADMIN"].includes(team.role));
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

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted">{v.shared ? "Shared" : "Personal"}</span>
                    <Button
                      size="xs"
                      disabled={favorite.isPending || !favorites.isSuccess}
                      onClick={() => favorite.mutate({ kind: "view", targetId: v.id })}
                    >
                      {bookmark ? "Remove favorite" : "Add favorite"}
                    </Button>
                    {bookmark && (
                      <>
                        <Button
                          size="xs"
                          disabled={favorite.isPending || bookmark === favoritesList[0]}
                          onClick={() => move(bookmark, -1)}
                        >
                          Move up
                        </Button>
                        <Button
                          size="xs"
                          disabled={favorite.isPending || bookmark === favoritesList.at(-1)}
                          onClick={() => move(bookmark, 1)}
                        >
                          Move down
                        </Button>
                        <form
                          className="flex w-full gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            favorite.mutate({
                              favoriteId: bookmark.id,
                              folder: new FormData(e.currentTarget).get("folder"),
                            });
                          }}
                        >
                          <input
                            aria-label="Favorite folder name"
                            className="min-w-0 flex-1 rounded-md border border-separator bg-surface px-2 text-xs"
                            name="folder"
                            maxLength={40}
                            defaultValue={bookmark.folder ?? ""}
                            placeholder="Folder name"
                          />
                          <Button size="xs" disabled={favorite.isPending} type="submit">
                            Set folder
                          </Button>
                        </form>
                      </>
                    )}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-3">
                    <Button onClick={() => openView(v)} size="xs" variant="secondary">
                      Open view
                      <IconArrowRight size={11} />
                    </Button>
                    {mayEdit && (
                      <>
                        <Button
                          size="xs"
                          onClick={() => {
                            update.reset();
                            setEditing(v);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          onClick={() => {
                            if (window.confirm("Delete this saved view?")) deleteMut.mutate(v.id);
                          }}
                          size="xs"
                          variant="ghost"
                        >
                          <IconTrash size={12} /> Delete
                        </Button>
                      </>
                    )}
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
          revision: number;
          wasArchived: boolean;
        }>;
      }>(`/api/teams/${team.id}/deleted`),
  });

  const recoverMut = useMutation({
    mutationFn: ({ id, revision }: { id: string; revision: number }) =>
      apiFetch(`/api/teams/${team.id}/deleted/${id}/recover`, {
        method: "POST",
        ifMatchRevision: revision,
      }),
    onError: (error) =>
      toast({ title: "Recovery failed", description: userMessage(error), tone: "danger" }),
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
                      <span className="truncate text-[13px] font-medium text-foreground">{i.title}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      Deleted {formatRelativeTime(i.deletedAt)} {i.wasArchived && "· Recovers to archive"}
                    </div>
                  </div>
                  <Button
                    loading={recoverMut.isPending}
                    onClick={() => recoverMut.mutate(i)}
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
