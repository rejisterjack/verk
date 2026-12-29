import {locale as regionalLocale} from "../lib/localization";
import { CycleCapacity } from "../components/CycleCapacity";
import { DocInspector, type KnowledgeDoc } from "../components/DocInspector";
import { ProductMemory } from "../components/ProductMemory";
import { openDocument } from "../lib/collaboration";
import { CreateDialog } from "../components/Dialog";
import { useReportError } from "../components/Toast";
import { LoadError } from "../components/UI";
import { useSearchParams } from "react-router-dom";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { userMessage } from "../lib/api";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { MarkdownView } from "../lib/markdown";
import {
  IconCalendar,
  IconClock,
  IconCycles,
  IconDocs,
  IconExternal,
  IconLink,
  IconPause,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSplit,
  IconUndo,
} from "../components/Icons";
import { useToast } from "../components/Toast";
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  formatRelativeTime,
  PageHeader,
  SkeletonRows,
} from "../components/UI";

type DocItem = KnowledgeDoc;

const DOC_TEMPLATES: Record<string, { label: string; body: (title: string) => string }> = {
  blank: { label: "Blank", body: (t) => `# ${t}\n\n` },
  memory: {
    label: "Product memory",
    body: (t) => `<!-- verk:product-memory -->\n# ${t}\n\n## Product and audience\n\n## Repositories and architecture\n\n## Decisions and alternatives considered\n\n## Coding conventions\n\n## Build and test commands\n\n## Current release and known limitations\n`,
  },
  spec: {
    label: "Design Spec",
    body: (t) =>
      `# ${t}\n\n## Context\n\n## Goals & Non-goals\n\n## Proposed Design\n\n## Rollout & Verification\n`,
  },
  meeting: {
    label: "Meeting Notes",
    body: (t) => `# ${t}\n\n## Attendees\n\n## Agenda\n\n## Decisions\n\n## Action Items\n- [ ] \n`,
  },
  postmortem: {
    label: "Incident Review",
    body: (t) =>
      `# ${t}\n\n## Summary\n\n## Timeline\n\n## Root Cause\n\n## Follow-up Actions\n- [ ] \n`,
  },
  runbook: {
    label: "Runbook",
    body: (t) => `# ${t}\n\n## Prerequisites\n\n## Procedure\n\n## Verification\n\n## Rollback\n`,
  },
};

interface TreeRow {
  doc: DocItem;
  depth: number;
  hasChildren: boolean;
}

function buildDocTree(docs: DocItem[], collapsed: Record<string, boolean>): TreeRow[] {
  const byParent = new Map<string | null, DocItem[]>();
  const ids = new Set(docs.map((d) => d.id));
  for (const d of docs) {
    const parent = d.parentId && ids.has(d.parentId) ? d.parentId : null;
    const list = byParent.get(parent) ?? [];
    list.push(d);
    byParent.set(parent, list);
  }
  const rows: TreeRow[] = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    for (const d of byParent.get(parentId) ?? []) {
      if (visited.has(d.id)) continue;
      visited.add(d.id);
      const children = byParent.get(d.id) ?? [];
      rows.push({ doc: d, depth, hasChildren: children.length > 0 });
      if (!collapsed[d.id]) {
        walk(d.id, depth + 1);
      }
    }
  };
  walk(null, 0);
  return rows;
}

export function DocsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const [params, setParams] = useSearchParams();
  const memoryTemplate = params.get("template") === "memory";
  const qc = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();
  const [newTitle, setNewTitle] = useState(memoryTemplate ? "Product memory" : "");
  const [templateKey, setTemplateKey] = useState<string>(memoryTemplate ? "memory" : "blank");
  const [docSearch, setDocSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<DocItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [baseBody, setBaseBody] = useState("");
  const [editorMode, setEditorMode] = useState<"write" | "split" | "preview">("split");
  const [showHistory, setShowHistory] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<
    "connecting" | "pending" | "live" | "offline" | "conflict" | "revoked"
  >("connecting");
  const session = useRef<ReturnType<typeof openDocument> | null>(null);
  const [generation, setGeneration] = useState(0);

  const docsQuery = useQuery({
    queryKey: ["documents", team.id],
    queryFn: () => apiFetch<{ documents: DocItem[] }>(`/api/teams/${team.id}/documents`),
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

  const selectDoc = (d: DocItem) => {
    session.current?.stop();
    setGeneration((g) => g + 1);
    setSyncStatus("connecting");
    setSelected(d);
    setEditTitle(d.title);
    setEditBody(d.body);
    setBaseBody(d.body);
    setShareToken(null);
  };

  useEffect(() => {
    const doc = docsQuery.data?.documents.find((d) => d.id === params.get("document"));
    if (doc && doc.id !== selected?.id) selectDoc(doc);
    if (!params.has("document") && selected) setSelected(null);
  }, [params, docsQuery.data, selected?.id]);

  const documentId = selected?.id;
  useEffect(() => {
    if (!documentId) return;
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${window.location.host}/api/teams/${team.id}/documents/${documentId}/collab`;
    let previousTitle: string | undefined;
    const live = openDocument(
      url,
      (frame, visible) => {
        setSelected((current) =>
          current?.id === documentId
            ? {
                ...current,
                revision: frame.revision,
                title: frame.title,
                body: frame.content,
              }
            : current,
        );
        const oldTitle = previousTitle;
        setEditTitle((current) => (oldTitle === undefined || current === oldTitle ? frame.title : current));
        previousTitle = frame.title;
        setBaseBody(frame.content);
        setEditBody(visible);
        if (frame.type === "ack") {
          void qc.invalidateQueries({ queryKey: ["doc-revs", team.id, documentId] });
        }
      },
      setSyncStatus,
    );
    session.current = live;
    return () => {
      live.stop();
      session.current = null;
    };
  }, [team.id, documentId, generation, qc]);

  const createMut = useMutation({
    mutationFn: () => {
      const title = newTitle.trim();
      const tmpl = DOC_TEMPLATES[templateKey] ?? DOC_TEMPLATES.blank;
      return apiFetch<{ document: DocItem }>(`/api/teams/${team.id}/documents`, {
        method: "POST",
        body: JSON.stringify({ title, body: tmpl.body(title) }),
      });
    },
    onSuccess: async (res) => {
      // The initial list can still be in flight when the create request finishes.
      const queryKey = ["documents", team.id];
      await qc.cancelQueries({ queryKey, exact: true });
      qc.setQueryData<{ documents: DocItem[] }>(queryKey, (old) => ({
        documents: [res.document, ...(old?.documents ?? []).filter(d => d.id !== res.document.id)],
      }));
      setNewTitle("");
      setParams({ document: res.document.id });
      void qc.invalidateQueries({ queryKey });
      toast({ title: "Document created", description: res.document.title, tone: "success" });
    },
  });

  const saveMut = useMutation({
    mutationFn: async () => {
      if (!isDirty && syncStatus === "live") return { document: selected! };
      return apiFetch<{ document: DocItem }>(`/api/teams/${team.id}/documents/${selected!.id}`, {
        method: "PATCH",
        ifMatchRevision: selected!.revision,
        body: JSON.stringify({
          title: editTitle,
          body: editBody,
          baseBody,
        }),
      });
    },
    onSuccess: (res) => {
      if (res.document !== selected) selectDoc(res.document);
      void qc.invalidateQueries({ queryKey: ["documents", team.id] });
      void qc.invalidateQueries({ queryKey: ["doc-revs", team.id, res.document.id] });
      toast({ title: "Document saved", tone: "success" });
    },
    onError: (err) => {
      toast({
        title: "Couldn’t save document",
        description: userMessage(err, "Could not save document"),
        tone: "warning",
      });
    },
  });

  const restoreMut = useMutation({
    mutationFn: (revId: string) =>
      apiFetch<{ document: DocItem }>(
        `/api/teams/${team.id}/documents/${selected!.id}/revisions/${revId}/restore`,
        { method: "POST" },
      ),
    onSuccess: (res) => {
      selectDoc(res.document);
      void qc.invalidateQueries({ queryKey: ["documents", team.id] });
      void qc.invalidateQueries({ queryKey: ["doc-revs", team.id, res.document.id] });
      toast({ title: "Version restored", tone: "success" });
    },
  });

  const createShare = async () => {
    if (!selected) return;
    const res = await apiFetch<{ token: string }>(
      `/api/workspaces/${team.workspaceId}/knowledge/pages/${selected.id}/share-links`,
      { method: "POST", body: JSON.stringify({ expiresInDays: 7 }) },
    );
    setShareToken(res.token);
    toast({ title: "Public share link created", tone: "success" });
  };

  const allDocs = docsQuery.data?.documents ?? [];
  const docs = allDocs.filter((d) =>
    docSearch.trim() ? d.title.toLowerCase().includes(docSearch.trim().toLowerCase()) : true,
  );
  const treeRows = docSearch.trim()
    ? docs.map((doc) => ({ doc, depth: 0, hasChildren: false }))
    : buildDocTree(docs, collapsed);
  const isDirty = Boolean(selected && (editTitle !== selected.title || editBody !== selected.body));
  const shareUrl = shareToken ? `${window.location.origin}/share/${shareToken}` : "";

  return (
    <div className="doc-layout flex h-full overflow-hidden">
      {team.role !== "GUEST" && params.get("memory") === "1" && (
        <ProductMemory team={team} onClose={() => setParams(prev => { prev.delete("memory"); return prev; }, { replace: true })} />
      )}
      {/* Sidebar Document List */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-separator bg-surface/60">
        <div className="border-b border-separator p-3">
          <div className="flex items-center gap-2">
            <IconDocs className="text-muted" size={14} />
            <h1 className="text-[13px] font-semibold text-foreground">Documents</h1>
          </div>
          {team.role !== "GUEST" && (
            <Button className="mt-2 w-full" onClick={() => setParams(prev => { prev.set("memory", "1"); return prev; })}>
              Product memory
            </Button>
          )}
          <form
            className="mt-2.5 space-y-1.5"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (newTitle.trim()) createMut.mutate();
            }}
          >
            <div className="flex gap-1.5">
              <input
                aria-label="New document title"
                className="h-7 flex-1 rounded-md border border-separator bg-field-background px-2.5 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="New document title…"
                value={newTitle}
              />
              <Button loading={createMut.isPending} size="sm" type="submit" variant="primary">
                <IconPlus size={12} />
                New
              </Button>
            </div>
            <select
              aria-label="Document template"
              className="h-7 w-full rounded-md border border-separator bg-field-background px-2 text-[11px] text-foreground focus:border-accent focus:outline-none"
              value={templateKey}
              onChange={(e) => setTemplateKey(e.target.value)}
            >
              {Object.entries(DOC_TEMPLATES).map(([k, v]) => (
                <option key={k} value={k}>
                  Template: {v.label}
                </option>
              ))}
            </select>
            {templateKey === "memory" && (
              <p className="text-[12px] leading-relaxed text-muted">
                Include this document in team and issue briefs for agents with access.
                Keep secrets out. Remove the first line to stop including it in future briefs.
              </p>
            )}
          </form>
          <div className="relative mt-2 flex items-center">
            <IconSearch className="pointer-events-none absolute left-2 text-muted" size={12} />
            <input
              aria-label="Filter documents"
              className="h-7 w-full rounded-md border border-separator bg-field-background pr-2 pl-7 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
              onChange={(e) => setDocSearch(e.target.value)}
              placeholder="Filter docs…"
              value={docSearch}
            />
          </div>
        </div>

        <div className="verk-scroll-thin flex-1 space-y-0.5 overflow-y-auto p-2">
          {treeRows.map(({ doc: d, depth, hasChildren }) => {
            const active = selected?.id === d.id;
            const isCollapsed = Boolean(collapsed[d.id]);
            return (
              <div
                key={d.id}
                className="flex items-center gap-0.5"
                style={{ paddingLeft: `${Math.min(depth, 5) * 12}px` }}
              >
                {hasChildren ? (
                  <button
                    type="button"
                    aria-label={isCollapsed ? `Expand ${d.title}` : `Collapse ${d.title}`}
                    className="flex h-6 w-5 shrink-0 items-center justify-center rounded-md text-[11px] text-muted hover:bg-default hover:text-foreground"
                    onClick={() =>
                      setCollapsed((prev) => ({ ...prev, [d.id]: !prev[d.id] }))
                    }
                  >
                    {isCollapsed ? "▸" : "▾"}
                  </button>
                ) : (
                  <span className="inline-block w-5 shrink-0" />
                )}
                <button
                  className={`block min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left transition-colors ${
                    active
                      ? "bg-overlay font-medium text-foreground shadow-card border border-separator"
                      : "border border-transparent text-muted hover:bg-default/60 hover:text-foreground"
                  }`}
                  onClick={() => setParams({ document: d.id })}
                  type="button"
                >
                  <div className="truncate text-[12px]">{d.title}</div>
                  <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-muted">
                    <span>{formatRelativeTime(d.updatedAt)}</span>
                    {(d.embeds?.length ?? 0) > 0 && <span>{d.embeds!.length} embeds</span>}
                  </div>
                </button>
              </div>
            );
          })}
          {docsQuery.isError ? (
            <LoadError query={docsQuery} />
          ) : (
            docs.length === 0 && (
              <p className="px-3 py-6 text-center text-[12px] text-muted">No documents found.</p>
            )
          )}
        </div>
      </aside>

      {/* Main Editor Canvas */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {selected ? (
          <>
            <header className="flex min-h-[var(--toolbar-h)] flex-wrap items-center justify-between gap-2 border-b border-separator bg-background/95 px-5 py-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <input
                  aria-label="Document title"
                  className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-[15px] font-semibold tracking-tight text-foreground focus:bg-field-background focus:outline-none"
                  onChange={(e) => setEditTitle(e.target.value)}
                  value={editTitle}
                />
                <Badge mono tone={isDirty ? "warning" : "neutral"}>
                  {isDirty ? "Unsaved" : "Saved"}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-md border border-separator bg-surface p-0.5">
                  {(
                    [
                      { id: "write", label: "Write" },
                      { id: "split", label: "Split", icon: <IconSplit size={11} /> },
                      { id: "preview", label: "Preview" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        editorMode === m.id
                          ? "bg-overlay text-foreground shadow-card"
                          : "text-muted hover:text-foreground"
                      }`}
                      onClick={() => setEditorMode(m.id)}
                      type="button"
                    >
                      {"icon" in m && m.icon}
                      {m.label}
                    </button>
                  ))}
                </div>

                <Button
                  onClick={() => {
                    setShowInspector((v) => !v);
                    setShowHistory(false);
                  }}
                  size="sm"
                  variant={showInspector ? "secondary" : "ghost"}
                >
                  Links & Access
                </Button>
                <Button
                  onClick={() => {
                    setShowHistory((h) => !h);
                    setShowInspector(false);
                  }}
                  size="sm"
                  variant={showHistory ? "secondary" : "ghost"}
                >
                  <IconClock size={12} />
                  History
                </Button>
                <Button onClick={() => void createShare().catch(reportError)} size="sm" variant="secondary">
                  <IconLink size={12} />
                  Share
                </Button>
                <Badge tone={syncStatus === "live" ? "success" : "warning"}>
                  {
                    {
                      live: "Live sync",
                      pending: "Saving edits",
                      connecting: "Connecting",
                      offline: "Offline - retrying",
                      conflict: "Conflict - copy edits before reloading",
                      revoked: "Access revoked",
                    }[syncStatus]
                  }
                </Badge>
                <Button
                  disabled={syncStatus !== "live"}
                  loading={saveMut.isPending}
                  onClick={() => saveMut.mutate()}
                  size="sm"
                  variant="primary"
                >
                  Save
                </Button>
              </div>
            </header>

            {shareToken && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-accent/25 bg-accent-soft px-5 py-2 text-[12px] text-accent-soft-foreground">
                <div className="flex min-w-0 items-center gap-2">
                  <IconLink size={13} />
                  <span className="truncate">Link ready · Valid for 7 days</span>
                </div>
                <div className="flex items-center gap-1">
                  <CopyButton label="Copy link" value={shareUrl} />
                  <a
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-accent/25 bg-overlay px-2 text-[11px] font-medium text-foreground hover:bg-default"
                    href={shareUrl}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <IconExternal size={11} />
                    Open
                  </a>
                </div>
              </div>
            )}

            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="doc-editor mx-auto flex w-full max-w-6xl min-w-0 flex-1 gap-5 overflow-hidden p-5">
                {editorMode !== "preview" && (
                  <textarea
                    aria-label="Markdown editor"
                    readOnly={
                      syncStatus === "connecting" ||
                      syncStatus === "conflict" ||
                      syncStatus === "revoked" ||
                      syncStatus === "offline" ||
                      saveMut.isPending
                    }
                    className="verk-scroll-thin min-w-0 flex-1 resize-none rounded-md bg-background p-3 text-[14px] leading-7 text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
                    onChange={(e) => {
                      const next = e.target.value;
                      setEditBody(next);
                      session.current?.edit(next);
                    }}
                    placeholder="Write Markdown…"
                    value={editBody}
                  />
                )}
                {editorMode !== "write" && (
                  <div className="verk-scroll-thin min-w-0 flex-1 space-y-4 overflow-y-auto p-3">
                    <MarkdownView content={editBody} emptyLabel="Nothing to preview yet." />
                    {(selected.embeds?.length ?? 0) > 0 && (
                      <section className="space-y-3 border-t border-separator pt-4">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                          Embedded pages
                        </h3>
                        {selected.embeds!.map((tid) => {
                          const target = allDocs.find((d) => d.id === tid);
                          if (!target) return null;
                          return (
                            <article
                              key={tid}
                              className="rounded-lg border border-separator bg-surface p-3"
                            >
                              <div className="mb-2 flex items-center justify-between">
                                <button
                                  type="button"
                                  className="text-[13px] font-semibold text-accent hover:underline"
                                  onClick={() => setParams({ document: tid })}
                                >
                                  {target.title}
                                </button>
                                <span className="font-mono text-[10px] text-muted">
                                  Embedded
                                </span>
                              </div>
                              <MarkdownView content={target.body} emptyLabel="Empty page." />
                            </article>
                          );
                        })}
                      </section>
                    )}
                  </div>
                )}
              </div>

              {showInspector && (
                <DocInspector
                  team={team}
                  doc={selected}
                  allDocs={allDocs}
                  onSelectDoc={(id) => setParams({ document: id })}
                  onDocUpdated={(updated) => {
                    setSelected(updated);
                    void qc.invalidateQueries({ queryKey: ["documents", team.id] });
                  }}
                />
              )}

              {showHistory && (
                <aside className="verk-scroll-thin animate-verk-slide-in w-64 shrink-0 overflow-y-auto border-l border-separator bg-surface p-3">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Revision History
                    </span>
                    <Badge mono tone="neutral">
                      {revsQuery.data?.revisions.length ?? 0}
                    </Badge>
                  </div>
                  <div className="space-y-1.5">
                    {(revsQuery.data?.revisions ?? []).map((r) => (
                      <div
                        key={r.id}
                        className="rounded-lg border border-separator bg-overlay p-2.5 shadow-card"
                      >
                        <div className="flex items-center justify-between font-mono text-[11px]">
                          <span className="font-semibold text-foreground">Version {r.revisionNumber}</span>
                          <span className="text-muted">{r.kind}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted">
                          {formatRelativeTime(r.createdAt)}
                        </div>
                        <Button
                          className="mt-2 w-full"
                          onClick={() => restoreMut.mutate(r.id)}
                          size="xs"
                          variant="subtle"
                        >
                          <IconUndo size={11} />
                          Restore
                        </Button>
                      </div>
                    ))}
                  </div>
                </aside>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8">
            <EmptyState
              description="Create a document or choose one from the list to start writing."
              icon={<IconDocs size={20} />}
              title="Select or create a document"
            />
          </div>
        )}
      </div>
    </div>
  );
}

function cycleProgress(startIso: string, endIso: string): { pct: number; label: string } {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  const now = Date.now();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    return { pct: 0, label: "Scheduled" };
  }
  const pct = Math.max(0, Math.min(100, Math.round(((now - start) / (end - start)) * 100)));
  const daysLeft = Math.ceil((end - now) / 86_400_000);
  if (daysLeft < 0) return { pct: 100, label: `Ended ${Math.abs(daysLeft)}d ago` };
  if (daysLeft === 0) return { pct, label: "Ends today" };
  return { pct, label: `${daysLeft}d left` };
}

export function CyclesPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();
  const [name, setName] = useState("");
  const [params, setParams] = useSearchParams();
  const setHistoryCycleId = (id: string | null) =>
    setParams((previous) => {
      if (id) previous.set("cycle", id);
      else previous.delete("cycle");
      return previous;
    });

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

  const historyCycleId = cyclesQuery.data?.cycles.find((c) => c.id === params.get("cycle"))?.id;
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
      const end = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
      return apiFetch(`/api/teams/${team.id}/cycles`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), startDate: start, endDate: end }),
      });
    },
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: ["cycles", team.id] });
      toast({ title: "Cycle created", tone: "success" });
    },
  });

  const lifecycleAction = async (id: string, action: "activate" | "pause" | "resume" | "advance") => {
    const res = await apiFetch<{ carried?: number }>(`/api/teams/${team.id}/cycles/${id}/${action}`, {
      method: "POST",
    });
    if (action === "advance") {
      toast({
        title: "Cycle advanced",
        description: `Carried ${res.carried ?? 0} unfinished issue(s) to the next cycle.`,
        tone: "success",
      });
    } else {
      toast({ title: `Cycle ${action}d`, tone: "default" });
    }
    void qc.invalidateQueries({ queryKey: ["cycles", team.id] });
  };

  const cycles = cyclesQuery.data?.cycles ?? [];

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        actions={
          <CreateDialog
            title="New cycle"
            submit="Create cycle"
            pending={createMut.isPending}
            onCreate={() => createMut.mutateAsync()}
          >
            <label>
              Name
              <input
                required
                pattern=".*\S.*"
                data-initial-focus
                aria-label="New cycle name"
                onChange={(e) => setName(e.target.value)}
                placeholder="New cycle name…"
                value={name}
              />
            </label>
            <p className="text-muted">This cycle starts today and lasts two weeks.</p>
          </CreateDialog>
        }
        count={cycles.length}
        icon={<IconCycles size={15} />}
        title="Cycles"
      />

      <div className="verk-scroll-thin flex-1 overflow-auto p-5">
        {cyclesQuery.isError ? (
          <LoadError query={cyclesQuery} />
        ) : cyclesQuery.isLoading ? (
          <SkeletonRows count={4} />
        ) : cycles.length === 0 ? (
          <EmptyState
            description="Create your first cycle to plan sprint scope, track progress, and carry over unfinished work automatically."
            icon={<IconCycles size={18} />}
            title="No cycles yet"
          />
        ) : (
          <div className="responsive-grid grid gap-3 md:grid-cols-2">
            {cycles.map((c) => {
              const prog = cycleProgress(c.startDate, c.endDate);
              return (
                <div
                  key={c.id}
                  className={`flex flex-col rounded-xl border bg-overlay p-4 shadow-card transition-colors ${
                    c.isActive ? "border-accent/60" : "border-separator"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[14px] font-semibold text-foreground">{c.name}</h2>
                        {c.isActive && (
                          <Badge dot mono tone="accent">
                            Active
                          </Badge>
                        )}
                        {c.pausedAt && (
                          <Badge dot mono tone="warning">
                            Paused
                          </Badge>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-muted">
                        <IconCalendar size={11} />
                        <span>
                          {c.startDate.slice(0, 10)} → {c.endDate.slice(0, 10)}
                        </span>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] font-medium text-muted">{prog.label}</span>
                  </div>

                  {/* Progress Track */}
                  <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-default">
                    <div
                      className={`h-full rounded-full transition-all ${
                        c.pausedAt ? "bg-warning" : c.isActive ? "bg-accent" : "bg-muted/60"
                      }`}
                      style={{ width: `${prog.pct}%` }}
                    />
                  </div>

                  {/* Actions */}
                  <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-separator/70 pt-3">
                    {!c.isActive && (
                      <Button
                        onClick={() => void lifecycleAction(c.id, "activate").catch(reportError)}
                        size="xs"
                        variant="secondary"
                      >
                        <IconPlay size={11} />
                        Activate
                      </Button>
                    )}
                    <Button
                      onClick={() =>
                        void lifecycleAction(c.id, c.pausedAt ? "resume" : "pause").catch(reportError)
                      }
                      size="xs"
                      variant="secondary"
                    >
                      {c.pausedAt ? <IconPlay size={11} /> : <IconPause size={11} />}
                      {c.pausedAt ? "Resume" : "Pause"}
                    </Button>
                    <Button
                      onClick={() => void lifecycleAction(c.id, "advance").catch(reportError)}
                      size="xs"
                      variant="primary"
                    >
                      Advance & Rollover
                    </Button>
                    <Button
                      className="ml-auto"
                      onClick={() => setHistoryCycleId(historyCycleId === c.id ? null : c.id)}
                      size="xs"
                      variant="ghost"
                    >
                      <IconClock size={11} />
                      Capacity and history
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {historyCycleId && (
          <section className="animate-verk-rise mt-6 rounded-lg border border-separator bg-background p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-foreground">Cycle Scope Events</h2>
              <Button onClick={() => setHistoryCycleId(null)} size="xs" variant="ghost">
                Close
              </Button>
            </div>
            <CycleCapacity key={historyCycleId} team={team} id={historyCycleId} />
            <div className="relative mt-3 space-y-2 pl-4 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-separator">
              {(historyQuery.data?.events ?? []).map((ev) => (
                <div
                  key={ev.id}
                  className="relative flex items-center justify-between gap-3 rounded-lg border border-separator bg-surface/60 px-3 py-2 font-mono text-[11px]"
                >
                  <span
                    aria-hidden="true"
                    className="absolute top-1/2 -left-[15px] h-2 w-2 -translate-y-1/2 rounded-full border border-separator bg-overlay"
                  />
                  <span className="text-foreground">
                    #{ev.issueNumber} · {ev.kind.replaceAll("_", " ").toLowerCase()}{" "}
                    {ev.status?.replaceAll("_", " ").toLowerCase()}{" "}
                    {ev.reason?.replaceAll("_", " ").toLowerCase()}
                  </span>
                  <span className="text-muted">{new Date(ev.at).toLocaleString(regionalLocale)}</span>
                </div>
              ))}
              {(historyQuery.data?.events ?? []).length === 0 && (
                <p className="text-[12px] text-muted">No scope events recorded yet.</p>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
