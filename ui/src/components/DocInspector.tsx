import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team, userMessage } from "../lib/api";
import { Badge, Button, CopyButton, formatRelativeTime, LoadError } from "./UI";
import { useToast } from "./Toast";

export interface KnowledgeDoc {
  id: string;
  title: string;
  body: string;
  lifecycle: string;
  revision: number;
  updatedAt: string;
  parentId?: string | null;
  hiddenParent?: boolean;
  spaceId?: string | null;
  canManage?: boolean;
  canEdit?: boolean;
  embeds?: string[];
}

interface ShareLinkRow {
  id: string;
  token?: string;
  scope: string;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface DocComment {
  id: string;
  body: string;
  authorId?: string | null;
  authorName?: string | null;
  createdAt: string;
}

interface SpaceGrant {
  id: string;
  userId?: string | null;
  capability: string;
  createdAt?: string;
}

const field =
  "w-full min-w-0 rounded-md border border-separator bg-field-background px-2 py-1 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none";

export function DocInspector({
  team,
  doc,
  allDocs,
  onSelectDoc,
  onDocUpdated,
}: {
  team: Team;
  doc: KnowledgeDoc;
  allDocs: KnowledgeDoc[];
  onSelectDoc: (id: string) => void;
  onDocUpdated: (updated: KnowledgeDoc) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [embedTarget, setEmbedTarget] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [grantUserId, setGrantUserId] = useState("");
  const [grantCap, setGrantCap] = useState("VIEW");

  const sharesQuery = useQuery({
    queryKey: ["doc-shares", team.workspaceId, doc.id],
    queryFn: () =>
      apiFetch<{ shareLinks: ShareLinkRow[] }>(
        `/api/workspaces/${encodeURIComponent(team.workspaceId)}/knowledge/pages/${encodeURIComponent(doc.id)}/share-links`,
      ),
  });

  const commentsQuery = useQuery({
    queryKey: ["doc-comments", team.id, doc.id],
    queryFn: () =>
      apiFetch<{ comments: DocComment[] }>(
        `/api/teams/${encodeURIComponent(team.id)}/documents/${encodeURIComponent(doc.id)}/comments`,
      ),
  });

  const grantsQuery = useQuery({
    queryKey: ["space-grants", team.workspaceId, doc.spaceId],
    enabled: Boolean(doc.spaceId),
    queryFn: () =>
      apiFetch<{ grants: SpaceGrant[] }>(
        `/api/workspaces/${encodeURIComponent(team.workspaceId)}/knowledge/spaces/${encodeURIComponent(doc.spaceId!)}/grants`,
      ),
  });

  const linkMut = useMutation({
    mutationFn: (payload: { action: "move"; parent: string | null } | { action: "embed" | "remove"; target: string }) =>
      apiFetch<{ document: KnowledgeDoc }>(
        `/api/teams/${encodeURIComponent(team.id)}/documents/${encodeURIComponent(doc.id)}/links`,
        {
          method: "PATCH",
          ifMatchRevision: doc.revision,
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (res) => {
      setEmbedTarget("");
      onDocUpdated({ ...doc, ...res.document });
      void qc.invalidateQueries({ queryKey: ["documents", team.id] });
      toast({ title: "Document links updated", tone: "success" });
    },
    onError: (e) => toast({ title: userMessage(e), tone: "danger" }),
  });

  const revokeShareMut = useMutation({
    mutationFn: (linkId: string) =>
      apiFetch(
        `/api/workspaces/${encodeURIComponent(team.workspaceId)}/knowledge/pages/${encodeURIComponent(doc.id)}/share-links`,
        {
          method: "DELETE",
          body: JSON.stringify({ id: linkId }),
        },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["doc-shares", team.workspaceId, doc.id] });
      toast({ title: "Share link revoked", tone: "warning" });
    },
    onError: (e) => toast({ title: userMessage(e), tone: "danger" }),
  });

  const addCommentMut = useMutation({
    mutationFn: () =>
      apiFetch(
        `/api/teams/${encodeURIComponent(team.id)}/documents/${encodeURIComponent(doc.id)}/comments`,
        {
          method: "POST",
          body: JSON.stringify({ body: commentBody.trim() }),
        },
      ),
    onSuccess: () => {
      setCommentBody("");
      void qc.invalidateQueries({ queryKey: ["doc-comments", team.id, doc.id] });
    },
    onError: (e) => toast({ title: userMessage(e), tone: "danger" }),
  });

  const addGrantMut = useMutation({
    mutationFn: () =>
      apiFetch(
        `/api/workspaces/${encodeURIComponent(team.workspaceId)}/knowledge/spaces/${encodeURIComponent(doc.spaceId!)}/grants`,
        {
          method: "POST",
          body: JSON.stringify({ userId: grantUserId.trim(), capability: grantCap }),
        },
      ),
    onSuccess: () => {
      setGrantUserId("");
      void qc.invalidateQueries({ queryKey: ["space-grants", team.workspaceId, doc.spaceId] });
      toast({ title: "Space grant added", tone: "success" });
    },
    onError: (e) => toast({ title: userMessage(e), tone: "danger" }),
  });

  const deleteGrantMut = useMutation({
    mutationFn: (grantId: string) =>
      apiFetch(
        `/api/workspaces/${encodeURIComponent(team.workspaceId)}/knowledge/spaces/${encodeURIComponent(doc.spaceId!)}/grants?grantId=${encodeURIComponent(grantId)}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["space-grants", team.workspaceId, doc.spaceId] });
      toast({ title: "Space grant revoked", tone: "warning" });
    },
    onError: (e) => toast({ title: userMessage(e), tone: "danger" }),
  });

  const otherDocs = allDocs.filter((d) => d.id !== doc.id);
  const currentEmbeds = doc.embeds ?? [];
  const embeddableDocs = otherDocs.filter((d) => !currentEmbeds.includes(d.id));
  const activeShares = (sharesQuery.data?.shareLinks ?? []).filter((s) => !s.revokedAt);

  return (
    <aside className="verk-scroll-thin animate-verk-slide-in w-72 shrink-0 space-y-4 overflow-y-auto border-l border-separator bg-surface p-3 text-[12px]">
      {/* Hierarchy / Move */}
      <section className="space-y-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
          Page Hierarchy
        </h3>
        {doc.hiddenParent && (
          <p className="text-[11px] text-muted">Parent page is outside your access scope.</p>
        )}
        <label className="block text-muted">
          Parent document
          <select
            aria-label="Parent document"
            className={`${field} mt-1`}
            disabled={!doc.canManage || linkMut.isPending}
            value={doc.parentId ?? ""}
            onChange={(e) =>
              linkMut.mutate({ action: "move", parent: e.target.value || null })
            }
          >
            <option value="">Top-level document</option>
            {otherDocs
              .filter((d) => d.spaceId === doc.spaceId)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
          </select>
        </label>
      </section>

      {/* Embedded Documents */}
      <section className="space-y-2 border-t border-separator pt-3">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Embedded Pages
          </h3>
          <Badge mono tone="neutral">
            {currentEmbeds.length}/16
          </Badge>
        </div>
        {currentEmbeds.length === 0 ? (
          <p className="text-[11px] text-muted">No embedded pages linked.</p>
        ) : (
          <div className="space-y-1">
            {currentEmbeds.map((tid) => {
              const target = allDocs.find((d) => d.id === tid);
              return (
                <div
                  key={tid}
                  className="flex items-center justify-between gap-1.5 rounded-md border border-separator bg-overlay px-2 py-1"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left font-medium text-accent hover:underline"
                    onClick={() => onSelectDoc(tid)}
                  >
                    {target?.title ?? tid}
                  </button>
                  {doc.canEdit && (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={linkMut.isPending}
                      onClick={() => linkMut.mutate({ action: "remove", target: tid })}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {doc.canEdit && embeddableDocs.length > 0 && (
          <div className="flex gap-1.5">
            <select
              aria-label="Embed document"
              className={field}
              value={embedTarget}
              onChange={(e) => setEmbedTarget(e.target.value)}
            >
              <option value="">Choose page to embed…</option>
              {embeddableDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
            <Button
              size="xs"
              variant="secondary"
              disabled={!embedTarget || linkMut.isPending}
              onClick={() => embedTarget && linkMut.mutate({ action: "embed", target: embedTarget })}
            >
              Embed
            </Button>
          </div>
        )}
      </section>

      {/* Export & Print */}
      <section className="space-y-1.5 border-t border-separator pt-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
          Export & Print
        </h3>
        <div className="flex flex-wrap gap-1.5">
          <a
            href={`/api/teams/${encodeURIComponent(team.id)}/documents/${encodeURIComponent(doc.id)}/export.md`}
            download={`${doc.title.replace(/[^a-z0-9-_]+/gi, "-") || "document"}.md`}
            className="inline-flex h-7 items-center rounded-md border border-separator bg-overlay px-2.5 text-[11px] font-medium text-foreground hover:bg-default"
          >
            Download Markdown
          </a>
          <Button size="xs" variant="secondary" onClick={() => window.print()}>
            Print page
          </Button>
        </div>
      </section>

      {/* Active Share Links */}
      <section className="space-y-2 border-t border-separator pt-3">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Public Share Links
          </h3>
          <Badge mono tone="neutral">
            {activeShares.length}
          </Badge>
        </div>
        {sharesQuery.isError && <LoadError query={sharesQuery} />}
        {activeShares.length === 0 ? (
          <p className="text-[11px] text-muted">No active public links.</p>
        ) : (
          <div className="space-y-1.5">
            {activeShares.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-1.5 rounded-md border border-separator bg-overlay px-2 py-1.5"
              >
                <div className="min-w-0">
                  <div className="font-mono text-[11px] text-foreground">{s.scope}</div>
                  <div className="text-[10px] text-muted">
                    {s.expiresAt ? `Expires ${formatRelativeTime(s.expiresAt)}` : "No expiry"}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {s.token && (
                    <CopyButton
                      label="Copy"
                      value={`${window.location.origin}/share/${s.token}`}
                    />
                  )}
                  <Button
                    size="xs"
                    variant="danger"
                    loading={revokeShareMut.isPending}
                    onClick={() => revokeShareMut.mutate(s.id)}
                  >
                    Revoke
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Space Access Grants */}
      {doc.spaceId && (
        <section className="space-y-2 border-t border-separator pt-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Space Access Grants
          </h3>
          {grantsQuery.isError && <LoadError query={grantsQuery} />}
          {(grantsQuery.data?.grants ?? []).map((g) => (
            <div
              key={g.id}
              className="flex items-center justify-between gap-1.5 rounded-md border border-separator bg-overlay px-2 py-1"
            >
              <span className="truncate font-mono text-[11px]">
                {g.userId ?? g.id} · {g.capability}
              </span>
              {doc.canManage && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => deleteGrantMut.mutate(g.id)}
                >
                  Revoke
                </Button>
              )}
            </div>
          ))}
          {doc.canManage && (
            <form
              className="space-y-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (grantUserId.trim()) addGrantMut.mutate();
              }}
            >
              <input
                className={field}
                placeholder="Member user ID…"
                value={grantUserId}
                onChange={(e) => setGrantUserId(e.target.value)}
              />
              <div className="flex gap-1.5">
                <select
                  aria-label="Grant capability"
                  className={field}
                  value={grantCap}
                  onChange={(e) => setGrantCap(e.target.value)}
                >
                  <option value="VIEW">View</option>
                  <option value="COMMENT">Comment</option>
                  <option value="EDIT">Edit</option>
                  <option value="MANAGE">Manage</option>
                </select>
                <Button type="submit" size="xs" variant="secondary" loading={addGrantMut.isPending}>
                  Grant
                </Button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Inline Discussion */}
      <section className="space-y-2 border-t border-separator pt-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
          Discussion ({commentsQuery.data?.comments.length ?? 0})
        </h3>
        <div className="space-y-1.5">
          {(commentsQuery.data?.comments ?? []).map((c) => (
            <div key={c.id} className="rounded-md border border-separator bg-overlay p-2">
              <div className="flex items-center justify-between text-[10px] text-muted">
                <span className="font-medium text-foreground">
                  {c.authorName || c.authorId || "Member"}
                </span>
                <span>{formatRelativeTime(c.createdAt)}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-[12px] text-foreground">
                {c.body}
              </p>
            </div>
          ))}
        </div>
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (commentBody.trim()) addCommentMut.mutate();
          }}
        >
          <textarea
            aria-label="Add document comment"
            className={`${field} h-16 resize-none`}
            placeholder="Add a comment…"
            value={commentBody}
            onChange={(e) => setCommentBody(e.target.value)}
          />
          <Button
            type="submit"
            size="xs"
            variant="primary"
            disabled={!commentBody.trim()}
            loading={addCommentMut.isPending}
          >
            Post comment
          </Button>
        </form>
      </section>
    </aside>
  );
}