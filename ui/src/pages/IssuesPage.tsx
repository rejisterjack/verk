import { temporaryFailure } from "../lib/workspaceSession";
import { AttachmentRow, type Attachment } from "../components/AttachmentRow";
import { IssuePlanning, type Planning } from "../components/IssuePlanning";
import { confirmIssue, reconcileIssue } from "../lib/issueCache";
import { statesByIssue, statusLocked, WorkState, type StatusData } from "../components/WorkState";
import { IssueWindow } from "../components/IssueWindow";
import { useKeyMap, keyLabel, editing } from "../lib/shortcuts";
import { IssueHierarchy, DescriptionEditor } from "../components/IssueHierarchy";
import { IssueCollaboration } from "../components/IssueCollaboration";
import { IssueComposer } from "../components/IssueComposer";
import { IssueDevelopmentPanel } from "../components/IssueDevelopmentPanel";
import { DecisionControl, IssueHandoff } from "../components/IssueHandoff";
import { IssueSchedule } from "../components/IssueSchedule";
import { useReportError } from "../components/Toast";
import { LoadError } from "../components/UI";
import { Dialog } from "../components/Dialog";
import { userMessage } from "../lib/api";
import { type DragEvent, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Issue, type Team } from "../lib/api";
import { MarkdownView } from "../lib/markdown";
import {
  IconActivity,
  IconExternal,
  IconSplit,
  IconFilter,
  IconArchive,
  IconBoard,
  IconChevronDown,
  IconChevronRight,
  IconIssues,
  IconList,
  IconMessage,
  IconPaperclip,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconUpload,
  IconX,
  PRIORITIES,
  PriorityIcon,
  priorityLabel,
  StatusIcon,
  statusLabel,
  WORKFLOW_STATUSES,
} from "../components/Icons";
import { useToast } from "../components/Toast";
import {
  Avatar,
  Breadcrumb,
  Badge,
  Button,
  CopyButton,
  EmptyState,
  formatRelativeTime,
  Kbd,
  SkeletonRows,
} from "../components/UI";

const GROUP_ORDER = ["IN_PROGRESS", "TODO", "BACKLOG", "DONE", "CANCELLED"] as const;

function activitySummary(field: string, value: string) {
  switch (field) {
    case "agentClaim": return `${value} claimed this issue`;
    case "agentReleased": return `Released the claim for ${value}`;
    case "agentProgress": return `Agent progress · ${value}`;
    case "agentResult": return `Submitted for review · ${value}`;
    case "agentReview": return `Reviewed submission · ${value}`;
    case "decision": return `${value} a decision`;
    case "status": return `Updated status to ${statusLabel(value)}`;
    case "priority": return `Updated priority to ${priorityLabel(value)}`;
    case "created": return "Created this issue";
    default: return `Updated ${field.endsWith("Id") ? field.slice(0, -2) : field.replaceAll("_", " ")}`;
  }
}

export function IssuesPage({ mode }: { mode: "list" | "board" }) {
  const { keys } = useKeyMap();
  const { team } = useOutletContext<{ team: Team }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();

  const [creating, setCreating] = useState(false);
  const [filterOpen, setFilterOpen] = useState(() =>
    ["status", "priority", "search", "includeArchived", "rootsOnly", "parentId"].some((k) =>
      searchParams.has(k),
    ),
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Create form
  const [newPriority, setNewPriority] = useState<string>();
  const laneKey = "verk.board.lanes." + team.id;
  const [lanes, setLanes] = useState(() => {
    try {
      return localStorage.getItem(laneKey) === "priority";
    } catch {
      return false;
    }
  });
  const [newStatus, setNewStatus] = useState("TODO");

  // Keep the URL authoritative for saved views and browser history.
  const filterSearch = searchParams.get("search") ?? "";
  const filterStatus = searchParams.get("status") ?? "";
  const filterPriority = searchParams.get("priority") ?? "";
  const includeArchived = searchParams.get("includeArchived") === "true";
  const rootsOnly = searchParams.get("rootsOnly") === "true";
  const parentFilter = searchParams.get("parentId") ?? "";
  const page = Math.max(0, Math.min(1000000, Math.floor(Number(searchParams.get("page")) || 0)));
  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (key !== "page") next.delete("page");
    if (key === "rootsOnly") next.delete("parentId");
    if (key === "page") {
      next.delete("issue");
      next.delete("view");
      setFocusedIdx(-1);
    }
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };
  const clearFilters = () => {
    const next = new URLSearchParams(searchParams);
    next.delete("page");
    for (const key of ["status", "priority", "search", "includeArchived", "rootsOnly", "parentId"])
      next.delete(key);
    setSearchParams(next, { replace: true });
  };
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [focusedIdx, setFocusedIdx] = useState<number>(-1);
  const [statusMenuIssueId, setStatusMenuIssueId] = useState<string | null>(null);

  // Drag & drop state
  const [dragIssueId, setDragIssueId] = useState<string | null>(null);
  const [dropStatus, setDropStatus] = useState<string | null>(null);

  // Detail drawer state
  const [selected, setSelected] = useState<Issue | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [descMode, setDescMode] = useState<"write" | "preview">("write");
  const panelAnchor = useRef<HTMLDivElement>(null);
  const [drawerTab, setDrawerTab] = useState<"comments" | "attachments" | "activity">("comments");
  const [commentText, setCommentText] = useState("");
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);

  const issueId = searchParams.get("issue");
  const fullPage = searchParams.get("view") === "full";
  const drafts = useRef(
    new Map<string, { title: string; description: string; comment: string; base: Issue }>(),
  );
  const opener = useRef<HTMLElement | null>(null);
  const inspector = useRef<HTMLElement>(null);
  const openDetail = (issue: Issue, targetPage = page) => {
    if (issueId === issue.id) return;
    const next = new URLSearchParams(searchParams);
    next.set("issue", issue.id);
    if (targetPage !== page) {
      if (targetPage) next.set("page", String(targetPage));
      else next.delete("page");
      setFocusedIdx(-1);
    }
    setSearchParams(next);
  };
  const closeDetail = () => {
    const next = new URLSearchParams(searchParams);
    next.delete("issue");
    next.delete("view");
    setSearchParams(next, { replace: true });
  };
  const toggleExpanded = () => {
    const next = new URLSearchParams(searchParams);
    if (fullPage) next.delete("view");
    else next.set("view", "full");
    setSearchParams(next, { replace: true });
  };

  const qs = new URLSearchParams();
  if (filterStatus) qs.set("status", filterStatus);
  if (filterPriority) qs.set("priority", filterPriority);
  if (filterSearch.trim()) qs.set("search", filterSearch.trim());
  if (includeArchived) qs.set("includeArchived", "true");

  if (rootsOnly) qs.set("rootsOnly", "true");
  if (parentFilter) qs.set("parentId", parentFilter);
  const pageOptions = (index: number) => {
    const request = new URLSearchParams(qs);
    request.set("limit", "101");
    request.set("offset", String(100 * index));
    return {
      queryKey: [
        "issues", team.id, filterStatus, filterPriority, filterSearch,
        includeArchived, rootsOnly, parentFilter, index,
      ],
      queryFn: () => apiFetch<{ issues: Issue[] }>("/api/teams/" + team.id + "/issues?" + request.toString()),
    };
  };
  const issuesQuery = useQuery(pageOptions(page));
  const staleIssues = issuesQuery.data && temporaryFailure(issuesQuery.error);
  // One team read for both views. Never infer review state from the coarse workflow status.
  const overview = useQuery({
    queryKey: ["today", team.id],
    queryFn: ({ signal }) => apiFetch<StatusData>(`/api/teams/${team.id}/today`, { signal }),
    refetchInterval: 30_000,
    staleTime: 0,
    retry: false,
  });
  const work = useMemo(() => statesByIssue(overview.isError ? undefined : overview.data), [overview.data, overview.isError]);
  const locked = (id: string) => statusLocked(work.get(id));

  const more = (issuesQuery.data?.issues.length ?? 0) > 100;
  const issues = useMemo(() => issuesQuery.data?.issues.slice(0, 100) ?? [], [issuesQuery.data?.issues]);

  const match = issues.find((issue) => issue.id === issueId);
  const detailQuery = useQuery({
    queryKey: ["issue-detail", team.id, issueId],
    enabled: Boolean(issueId && !match && !issuesQuery.isPending),
    queryFn: () =>
      apiFetch<{ issue: Issue }>(`/api/teams/${team.id}/issues/${encodeURIComponent(issueId!)}`),
    retry: false,
  });
  // Keep drafts in this team's mounted view, including the revision they were
  // written against. Switching views must never silently rebase unsaved edits.
  useEffect(() => {
    if (!selected) return;
    if (selected.title !== editTitle || selected.description !== editDesc || commentText) {
      drafts.current.set(selected.id, {
        title: editTitle,
        description: editDesc,
        comment: commentText,
        base: selected,
      });
    } else drafts.current.delete(selected.id);
  }, [selected, editTitle, editDesc, commentText]);

  const target = match ?? detailQuery.data?.issue;
  useEffect(() => {
    // A review or agent claim can change status while the inspector stays open.
    // Refresh clean records without resetting its tab or rebasing an unsaved draft.
    if (selected && target?.id === selected.id && (issueId === selected.id || issueId === selected.identifier)) {
      if (target.revision > selected.revision && !drafts.current.has(selected.id)) {
        setSelected(target);
        setEditTitle(target.title);
        setEditDesc(target.description);
      }
      return;
    }
    if (issueId === selected?.id) return;
    if (!issueId) {
      setSelected(null);
      setConflictBanner(null);
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
      return;
    }
    if (!target) {
      setSelected(null);
      return;
    }
    if (!opener.current && document.activeElement instanceof HTMLElement)
      opener.current = document.activeElement;
    const draft = drafts.current.get(target.id);
    setSelected(draft?.base ?? target);
    setEditTitle(draft?.title ?? target.title);
    setEditDesc(draft?.description ?? target.description);
    setCommentText(draft?.comment ?? "");
    setDrawerTab("comments");
    setDescMode("write");
    setConflictBanner(null);
    setStatusMenuIssueId(null);
  }, [issueId, target, selected]);
  useEffect(() => {
    if (selected) inspector.current?.focus({ preventScroll: true });
  }, [selected?.id]);

  const laneOrder = useMemo<(string | null)[]>(
    () =>
      mode === "board" && lanes ? PRIORITIES.filter((p) => issues.some((i) => i.priority === p)) : [null],
    [mode, lanes, issues],
  );
  const orderPage = useMemo(() => (rows: Issue[]) => {
    const statuses = mode === "list" ? GROUP_ORDER : WORKFLOW_STATUSES;
    const priorities = mode === "board" && lanes ? PRIORITIES : [null];
    return priorities.flatMap((lane) =>
      statuses.flatMap((status) =>
        mode === "list" && collapsedGroups[status]
          ? []
          : rows.filter((i) => i.status === status && (!lane || i.priority === lane)),
      ),
    );
  }, [mode, lanes, collapsedGroups]);
  const flatOrderedIssues = useMemo(() => orderPage(issues), [issues, orderPage]);
  const indexById = useMemo(
    () => new Map(flatOrderedIssues.map((row, index) => [row.id, index] as const)),
    [flatOrderedIssues],
  );

  const currentIndex = flatOrderedIssues.findIndex((row) => row.id === selected?.id);
  const atStart = currentIndex === 0 && page > 0;
  const atEnd = currentIndex >= 0 && currentIndex === flatOrderedIssues.length - 1 && more;
  const priorPage = useQuery({ ...pageOptions(Math.max(0, page - 1)), enabled: atStart });
  const followingPage = useQuery({ ...pageOptions(page + 1), enabled: atEnd });
  const previous = atStart
    ? orderPage(priorPage.data?.issues.slice(0, 100) ?? []).at(-1)
    : flatOrderedIssues[currentIndex - 1];
  const nextIssue = atEnd
    ? orderPage(followingPage.data?.issues.slice(0, 100) ?? [])[0]
    : currentIndex >= 0 ? flatOrderedIssues[currentIndex + 1] : undefined;
  const stepDetail = (forward: boolean) => {
    if (forward && nextIssue) openDetail(nextIssue, atEnd ? page + 1 : page);
    if (!forward && previous) openDetail(previous, atStart ? page - 1 : page);
  };
  // Close popovers on outside click
  useEffect(() => {
    if (!statusMenuIssueId) return;
    const onClick = () => setStatusMenuIssueId(null);
    window.addEventListener("click", onClick);
    return () => window.removeEventListener("click", onClick);
  }, [statusMenuIssueId]);

  // Keyboard shortcuts: J/K select, Enter open, X toggle check, Esc close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (editing(e.target) && e.key !== "Escape") return;

      if (e.key === "Escape") {
        if (statusMenuIssueId) setStatusMenuIssueId(null);
        else if (issueId) closeDetail();
        else if (filterOpen) setFilterOpen(false);
        return;
      }

      if (e.key.toLowerCase() === keys.create && !selected && team.role !== "GUEST" && !e.repeat) {
        e.preventDefault();
        setCreating(true);
        return;
      }
      if (selected && (e.key.toLowerCase() === keys.next || e.key.toLowerCase() === keys.previous)) {
        const row = e.key.toLowerCase() === keys.next ? nextIssue : previous;
        if (row) {
          e.preventDefault();
          stepDetail(e.key.toLowerCase() === keys.next);
        }
        return;
      }
      if (selected || (e.key === "Enter" && (e.target as HTMLElement).closest("button, a"))) return;
      if (mode !== "list" || flatOrderedIssues.length === 0) return;
      const k = e.key.toLowerCase();
      if (k === keys.next) {
        e.preventDefault();
        setFocusedIdx((prev) => Math.min(prev + 1, flatOrderedIssues.length - 1));
      } else if (k === keys.previous) {
        e.preventDefault();
        setFocusedIdx((prev) => (prev <= 0 ? 0 : prev - 1));
      } else if (e.key === "Enter" && focusedIdx >= 0 && flatOrderedIssues[focusedIdx]) {
        e.preventDefault();
        openDetail(flatOrderedIssues[focusedIdx]);
      } else if (k === keys.select && !e.repeat && focusedIdx >= 0 && flatOrderedIssues[focusedIdx]) {
        e.preventDefault();
        const id = flatOrderedIssues[focusedIdx].id;
        setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    keys,
    team.role,
    flatOrderedIssues,
    focusedIdx,
    mode,
    selected,
    statusMenuIssueId,
    searchParams,
    filterOpen,
    nextIssue,
    previous,
    atStart,
    atEnd,
  ]);
  useEffect(() => {
    document.querySelector("[data-issue-focused=true]")?.scrollIntoView({ block: "nearest" });
  }, [focusedIdx]);

  const commentsQuery = useQuery({
    queryKey: ["comments", team.id, selected?.id],
    enabled: Boolean(selected),
    queryFn: () =>
      apiFetch<{
        comments: Array<{
          id: string;
          body: string;
          isDecision: boolean;
          updatedAt: string;
          resolvedAt: string | null;
          createdAt: string;
          author: { name: string | null; email: string };
        }>;
      }>(`/api/teams/${team.id}/issues/${selected!.id}/comments`),
  });

  const attachmentsQuery = useQuery({
    queryKey: ["attachments", team.id, selected?.id],
    enabled: Boolean(selected) && team.role !== "GUEST",
    queryFn: () =>
      apiFetch<{
        attachments: Attachment[];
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

  // Board / status move sends strictly { status, order } with If-Match revision check
  const moveMut = useMutation({
    mutationFn: ({ issue, status }: { issue: Issue; status: string }) =>
      apiFetch<{ issue: Issue }>(`/api/teams/${team.id}/issues/${issue.id}`, {
        method: "PATCH",
        ifMatchRevision: issue.revision,
        body: JSON.stringify({ status, order: Date.now() }),
      }),
    onSuccess: (res) => {
      setConflictBanner(null);
      setSelected((current) => (current?.id === res.issue.id && current.revision <= res.issue.revision ? res.issue : current));
      confirmIssue(qc, res.issue);
      toast({
        title: `${res.issue.identifier} moved to ${statusLabel(res.issue.status)}`,
        tone: "default",
        durationMs: 2200,
      });
    },
    onError: (err) => {
      const msg = userMessage(err);
      toast({ title: "Couldn’t move issue", description: msg, tone: "warning" });
      reconcileIssue(qc, team.id, selected?.id);
    },
  });

  const priorityMut = useMutation({
    mutationFn: ({ issue, priority }: { issue: Issue; priority: string }) =>
      apiFetch<{ issue: Issue }>(`/api/teams/${team.id}/issues/${issue.id}`, {
        method: "PATCH",
        ifMatchRevision: issue.revision,
        body: JSON.stringify({ priority }),
      }),
    onSuccess: (res) => {
      setSelected((current) => (current?.id === res.issue.id && current.revision <= res.issue.revision ? res.issue : current));
      confirmIssue(qc, res.issue);
    },
    onError: (err) => {
      toast({
        title: "Failed to update priority",
        description: userMessage(err),
        tone: "warning",
      });
      reconcileIssue(qc, team.id, selected?.id);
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
      drafts.current.delete(res.issue.id);
      setSelected((current) => (current?.id === res.issue.id && current.revision <= res.issue.revision ? res.issue : current));
      confirmIssue(qc, res.issue);
      toast({ title: `Saved ${res.issue.identifier}`, tone: "success", durationMs: 2000 });
    },
    onError: (err) => {
      const msg = userMessage(err);
      setConflictBanner(msg);
      reconcileIssue(qc, team.id, selected?.id);
    },
  });

  const planningMut = useMutation({
    mutationFn: ({ issue, patch }: { issue: Issue; patch: Planning }) =>
      apiFetch<{ issue: Issue }>("/api/teams/" + team.id + "/issues/" + issue.id, {
        method: "PATCH", ifMatchRevision: issue.revision, body: JSON.stringify(patch),
      }),
    onSuccess: ({ issue }) => {
      setSelected(current => current?.id === issue.id && current.revision <= issue.revision ? issue : current);
      confirmIssue(qc, issue);
    },
    onError: (error, { issue }) => {
      toast({ title: "Couldn’t update issue", description: userMessage(error), tone: "warning" });
      reconcileIssue(qc, team.id, issue.id);
    },
  });
  const writing = moveMut.isPending || priorityMut.isPending || planningMut.isPending || saveEditMut.isPending;
  const bulkMut = useMutation({
    mutationFn: ({ action, patch }: { action: string; patch?: Record<string, unknown> }) =>
      apiFetch(`/api/teams/${team.id}/issues/bulk`, {
        method: "POST",
        body: JSON.stringify({ issueIds: checkedIds, action, patch }),
      }),
    onSuccess: (_, vars) => {
      const count = checkedIds.length;
      setCheckedIds([]);
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
      void qc.invalidateQueries({ queryKey: ["today", team.id] });
      toast({
        title: `Updated ${count} issue${count === 1 ? "" : "s"}`,
        description: vars.action === "delete" ? "Moved to Recently deleted" : "Your changes were saved.",
        tone: "success",
      });
    },
  });

  type Comments = NonNullable<typeof commentsQuery.data>;
  const commentMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: string }) =>
      apiFetch<{ comment: Comments["comments"][number] }>("/api/teams/" + team.id + "/issues/" + id + "/comments", {
        method: "POST", body: JSON.stringify({ body }),
      }),
    onSuccess: ({ comment }, { id, body }) => {
      if (selected?.id === id) setCommentText(text => text === body ? "" : text);
      const draft = drafts.current.get(id);
      if (draft?.comment === body) drafts.current.set(id, { ...draft, comment: "" });
      const queryKey = ["comments", team.id, id];
      void qc.cancelQueries({ queryKey });
      qc.setQueryData<Comments>(queryKey, current => ({
        comments: [...(current?.comments ?? []).filter(item => item.id !== comment.id), comment],
      }));
      void qc.invalidateQueries({ queryKey });
    },
    onError: reportError,
  });

  const [uploading, setUploading] = useState("");
  const uploadLock = useRef(false);
  const uploadFiles = async (files: File[]) => {
    if (!files.length || !selected || uploadLock.current || team.role === "GUEST" || selected.archivedAt)
      return;
    uploadLock.current = true;
    let done = 0;
    try {
      for (const [index, file] of files.entries()) {
        setUploading("Uploading " + (index + 1) + " of " + files.length);
        if (file.size > 25 * 1024 * 1024 || file.webkitRelativePath) {
          toast({ title: "Choose individual files up to 25 MB", description: file.name, tone: "danger" });
          continue;
        }
        const form = new FormData();
        form.append("issueId", selected.id);
        form.append("file", file);
        try {
          const { attachment } = await apiFetch<{ attachment: Attachment }>("/api/teams/" + team.id + "/uploads", { method: "POST", body: form });
          const queryKey = ["attachments", team.id, selected.id];
          void qc.cancelQueries({ queryKey });
          qc.setQueryData<{ attachments: Attachment[] }>(queryKey, previous => ({
            attachments: [attachment, ...(previous?.attachments ?? []).filter(item => item.id !== attachment.id)],
          }));
          done++;
        } catch (error) {
          reportError(error);
        }
      }
    } finally {
      uploadLock.current = false;
      setUploading("");
      if (done) {
        void qc.invalidateQueries({ queryKey: ["attachments", team.id, selected.id] });
        toast({
          title: done === 1 ? "Attachment uploaded" : done + " attachments uploaded",
          tone: "success",
        });
      }
    }
  };

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const quickAddToStatus = (status: string, priority?: string | null) => {
    if (team.role === "GUEST") return;
    setNewPriority(priority ?? undefined);
    setNewStatus(status);
    setCreating(true);
  };

  // Drag-and-drop handlers for Kanban board
  const onDragStart = (e: DragEvent, issue: Issue) => {
    setDragIssueId(issue.id);
    e.dataTransfer.setData("text/plain", issue.identifier);
    e.dataTransfer.setData("application/x-verk-issue", issue.id);
    e.dataTransfer.effectAllowed = "move";
  };

  const onDragOverCol = (e: DragEvent, status: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dropStatus !== status) setDropStatus(status);
  };

  const onDropCol = (e: DragEvent, targetStatus: string, lane: string | null) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("application/x-verk-issue") || dragIssueId;
    setDragIssueId(null);
    setDropStatus(null);
    if (writing || !id || id !== dragIssueId || team.role === "GUEST") return;
    const issue = issues.find((i) => i.id === id);
    if (!issue || locked(issue.id) || issue.archivedAt || issue.status === targetStatus || (lane && issue.priority !== lane))
      return;
    moveMut.mutate({ issue, status: targetStatus });
  };

  useEffect(() => {
    setCheckedIds((ids) =>
      ids.length ? ids.filter((id) => issues.some((issue) => issue.id === id)) : ids,
    );
  }, [issues]);

  const hasActiveFilters = Boolean(
    filterSearch.trim() || filterStatus || filterPriority || includeArchived || rootsOnly || parentFilter,
  );

  const isDirty = Boolean(selected && (editTitle !== selected.title || editDesc !== selected.description));

  const panelQuery = { comments: commentsQuery, attachments: attachmentsQuery, activity: activityQuery }[drawerTab];
  const counts = { comments: commentsQuery.data?.comments.length, attachments: attachmentsQuery.data?.attachments.length, activity: activityQuery.data?.activity.length };
  const base = `/t/${team.slug}`;

  return (
    <div
      className="issue-workspace relative flex h-full flex-col overflow-hidden"
      data-expanded={!!selected && fullPage}
    >
      {writing && <p role="status" className="shrink-0 bg-surface px-4 py-1 text-xs text-muted">
        {moveMut.isPending ? "Moving " + moveMut.variables.issue.identifier + " to " + statusLabel(moveMut.variables.status) + "…" : "Saving issue…"}
      </p>}
      {/* Top Toolbar */}
      <header className="shrink-0 border-b border-separator bg-background/95 backdrop-blur-sm">
        <div className="section-header flex flex-wrap items-center justify-between gap-3 py-2">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <Breadcrumb />
              {mode === "board" ? (
                <IconBoard className="text-muted" size={15} />
              ) : (
                <IconIssues className="text-muted" size={15} />
              )}
              <h1 className="text-[14px] font-semibold tracking-tight text-foreground">
                {mode === "board" ? "Board" : "Issues"}
              </h1>
              <span className="rounded-full bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-muted">
                {issues.length}
                {more ? "+" : ""}
              </span>
              {(page > 0 || more) && (
                <div className="flex items-center gap-1 text-xs text-muted">
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!page}
                    onClick={() => setFilter("page", String(page - 1))}
                  >
                    Previous
                  </Button>
                  <span>Page {page + 1}</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!more}
                    onClick={() => setFilter("page", String(page + 1))}
                  >
                    Next
                  </Button>
                </div>
              )}
            </div>

            {/* Segmented List / Board switcher */}
            <div
              aria-label="Issue layout"
              className="inline-flex rounded-md border border-separator bg-surface p-0.5"
              role="group"
            >
              <button
                aria-pressed={mode === "list"}
                className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                  mode === "list"
                    ? "bg-overlay text-foreground shadow-card"
                    : "text-muted hover:text-foreground"
                }`}
                onClick={() => navigate({ pathname: `${base}/issues`, search: searchParams.toString() })}
                type="button"
              >
                <IconList size={12} />
                <span>List</span>
              </button>
              <button
                aria-pressed={mode === "board"}
                className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                  mode === "board"
                    ? "bg-overlay text-foreground shadow-card"
                    : "text-muted hover:text-foreground"
                }`}
                onClick={() => navigate({ pathname: `${base}/board`, search: searchParams.toString() })}
                type="button"
              >
                <IconBoard size={12} />
                <span>Board</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {mode === "board" && (
              <Button
                size="sm"
                aria-pressed={lanes}
                variant={lanes ? "subtle" : "ghost"}
                onClick={() => {
                  setLanes(!lanes);
                  try {
                    localStorage.setItem(laneKey, lanes ? "none" : "priority");
                  } catch {
                    /* Session only */
                  }
                }}
              >
                Priority lanes
              </Button>
            )}
            <Button
              aria-expanded={filterOpen}
              variant={hasActiveFilters ? "subtle" : "ghost"}
              onClick={() => setFilterOpen(!filterOpen)}
            >
              <IconFilter size={14} /> Filter{hasActiveFilters && ` (${qs.size})`}
            </Button>
            <Button
              variant="primary"
              disabled={team.role === "GUEST"}
              title={"New issue (" + keyLabel(keys.create) + ")"}
              onClick={() => setCreating(true)}
            >
              <IconPlus size={14} />
              New issue
            </Button>
          </div>
        </div>

        {/* Filter Bar */}
        {filterOpen && (
          <div
            className="flex min-h-[var(--filters-row-h)] flex-wrap items-center gap-2 border-t border-separator/70 bg-surface/50 px-5 py-1.5 text-[12px]"
            data-issue-filters
          >
            <div className="relative flex items-center">
              <IconSearch className="pointer-events-none absolute left-2 text-muted" size={12} />
              <input
                aria-label="Filter issues"
                className="h-7 w-48 rounded-md border border-separator bg-field-background pr-2 pl-7 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none sm:w-56"
                onChange={(e) => setFilter("search", e.target.value)}
                placeholder="Filter title or description…"
                value={filterSearch}
              />
            </div>

            <select
              aria-label="Filter by status"
              className="h-7 rounded-md border border-separator bg-field-background px-2 text-[12px] text-foreground focus:border-accent focus:outline-none"
              onChange={(e) => setFilter("status", e.target.value)}
              value={filterStatus}
            >
              <option value="">All statuses</option>
              {WORKFLOW_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(s)}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by priority"
              className="h-7 rounded-md border border-separator bg-field-background px-2 text-[12px] text-foreground focus:border-accent focus:outline-none"
              onChange={(e) => setFilter("priority", e.target.value)}
              value={filterPriority}
            >
              <option value="">All priorities</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {priorityLabel(p)}
                </option>
              ))}
            </select>

            <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-separator bg-field-background px-2.5 text-[12px] text-muted transition-colors hover:text-foreground">
              <input
                checked={includeArchived}
                className="accent-[var(--accent)]"
                onChange={(e) => setFilter("includeArchived", e.target.checked ? "true" : "")}
                type="checkbox"
              />
              <span>Archived</span>
            </label>

            <label className="inline-flex items-center gap-1.5 text-muted">
              <input
                type="checkbox"
                checked={rootsOnly}
                onChange={(e) => setFilter("rootsOnly", e.target.checked ? "true" : "")}
              />{" "}
              Top-level only
            </label>
            {hasActiveFilters && (
              <Button onClick={clearFilters} size="xs" variant="ghost">
                <IconX size={11} />
                Clear filters
              </Button>
            )}

            {mode === "list" && (
              <div className="ml-auto hidden items-center gap-2 text-[11px] text-muted lg:flex">
                <span className="flex items-center gap-1">
                  <Kbd>{keyLabel(keys.next)}</Kbd>
                  <Kbd>{keyLabel(keys.previous)}</Kbd> navigate
                </span>
                <span className="flex items-center gap-1">
                  <Kbd>Enter</Kbd> open
                </span>
                <span className="flex items-center gap-1">
                  <Kbd>{keyLabel(keys.select)}</Kbd> select
                </span>
              </div>
            )}
          </div>
        )}
      </header>

      {creating && (
        <IssueComposer
          key={team.id}
          team={team}
          status={newStatus}
          priority={newPriority ?? (filterPriority || undefined)}
          close={() => {
            setCreating(false);
            setNewStatus("TODO");
            setNewPriority(undefined);
          }}
        />
      )}

      {/* Optimistic Conflict Banner */}
      {(conflictBanner || detailQuery.isError) && (
        <div
          className="flex items-center justify-between gap-3 border-b border-warning/30 bg-warning-soft px-5 py-2 text-[12px] text-warning-soft-foreground"
          role="alert"
        >
          <span>{conflictBanner ?? "This issue can’t be opened."}</span>
          <Button
            onClick={() => {
              if (detailQuery.isError) {
                closeDetail();
                return;
              }
              if (match) {
                setSelected(match);
                setEditTitle(match.title);
                setEditDesc(match.description);
              }
              setConflictBanner(null);
              void qc.invalidateQueries({ queryKey: ["issues", team.id] });
              void qc.invalidateQueries({ queryKey: ["today", team.id] });
            }}
            size="xs"
            variant="secondary"
          >
            <IconRefresh size={11} />
            {detailQuery.isError ? "Dismiss" : "Reload and discard edits"}
          </Button>
        </div>
      )}

      {staleIssues && (
        <div role="status" className="flex flex-wrap items-center gap-2 bg-warning-soft px-4 py-2 text-[12px] text-warning-soft-foreground">
          Showing the last loaded issues. Changes may not save until you reconnect.
          <Button size="xs" disabled={issuesQuery.isFetching} onClick={() => void issuesQuery.refetch()}>Refresh issues</Button>
        </div>
      )}
      {overview.isError && (
        <div className="flex flex-wrap items-center gap-2 bg-warning-soft px-4 py-2 text-[12px] text-warning-soft-foreground" role="alert">
          Agent and dependency status is unavailable.
          <Button size="xs" onClick={() => void overview.refetch()}>Retry status</Button>
        </div>
      )}
      {/* Main Content + Inspector Split */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={`issue-canvas verk-scroll-thin min-w-0 flex-1 overflow-auto ${mode === "board" ? "p-4" : ""}`}
        >
          {issuesQuery.isError && !staleIssues ? (
            <LoadError query={issuesQuery} />
          ) : issuesQuery.isLoading ? (
            <SkeletonRows count={7} />
          ) : issues.length === 0 ? (
            <EmptyState
              action={
                hasActiveFilters ? (
                  <Button onClick={clearFilters} variant="secondary">
                    Clear filters
                  </Button>
                ) : (
                  <Button onClick={() => setCreating(true)} variant="primary">
                    <IconPlus size={13} />
                    Create your first issue
                  </Button>
                )
              }
              description={
                hasActiveFilters
                  ? "No issues match your current filters. Try loosening them or clearing search."
                  : "Create an issue to track a task, report a bug or capture an idea."
              }
              icon={<IconIssues size={18} />}
              title={hasActiveFilters ? "No matches found" : "No issues yet"}
            />
          ) : mode === "list" ? (
            /* ── Grouped Linear-Style List View ───────────────────────────── */
            <div className="issue-list">
              {GROUP_ORDER.map((status) => {
                const groupIssues = issues.filter((i) => i.status === status);
                if (groupIssues.length === 0) return null;
                const isCollapsed = Boolean(collapsedGroups[status]);

                return (
                  <section key={status} className="border-b border-separator">
                    {/* Group Header */}
                    <div className="flex h-9 items-center justify-between border-b border-separator/80 bg-surface/80 px-5">
                      <button
                        aria-expanded={!isCollapsed}
                        className="flex items-center gap-2 text-[12px] font-semibold text-foreground transition-opacity hover:opacity-80"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({
                            ...prev,
                            [status]: !prev[status],
                          }))
                        }
                        type="button"
                      >
                        {isCollapsed ? (
                          <IconChevronRight className="text-muted" size={12} />
                        ) : (
                          <IconChevronDown className="text-muted" size={12} />
                        )}
                        <StatusIcon size={14} status={status} />
                        <span>{statusLabel(status)}</span>
                        <span className="rounded-full bg-default px-1.5 py-0.5 font-mono text-[11px] font-medium leading-none text-muted">
                          {groupIssues.length}
                        </span>
                      </button>
                      <button
                        aria-label={`Add issue to ${statusLabel(status)}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-default hover:text-foreground"
                        onClick={() => quickAddToStatus(status)}
                        title={`Add issue to ${statusLabel(status)}`}
                        type="button"
                      >
                        <IconPlus size={13} />
                      </button>
                    </div>

                    {/* Issue Rows */}
                    {!isCollapsed && (
                      <div className="divide-y divide-separator/60">
                        {groupIssues.map((issue) => {
                          const flatIndex = indexById.get(issue.id);
                          const isChecked = checkedIds.includes(issue.id);
                          const isSelected = selected?.id === issue.id;
                          const isFocused = flatIndex === focusedIdx;
                          const menuOpen = statusMenuIssueId === issue.id;

                          return (
                            <IssueWindow
                              key={issue.id}
                              label={issue.identifier}
                              pinned={groupIssues.length < 25 || isFocused || menuOpen || isSelected}
                            >
                              <div
                                key={issue.id}
                                className={`issue-row group relative flex cursor-pointer min-h-[var(--row-h)] items-center gap-2.5 px-5 py-1.5 transition-colors ${
                                  isSelected
                                    ? "bg-accent-soft/60"
                                    : isFocused
                                      ? "bg-default/70"
                                      : "hover:bg-default/45"
                                }`}
                                data-issue-focused={isFocused}
                                onClick={() => openDetail(issue)}
                              >
                                {/* Checkbox */}
                                <div
                                  className="flex shrink-0 items-center"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    aria-label={`Select ${issue.identifier}`}
                                    checked={isChecked}
                                    className={`h-3.5 w-3.5 cursor-pointer accent-[var(--accent)] transition-opacity ${
                                      isChecked
                                        ? "opacity-100"
                                        : "opacity-25 group-hover:opacity-100 focus:opacity-100"
                                    }`}
                                    onChange={() => toggleChecked(issue.id)}
                                    type="checkbox"
                                  />
                                </div>

                                <label
                                  className="relative grid size-6 shrink-0 place-items-center rounded-md hover:bg-default focus-within:ring-2 focus-within:ring-accent"
                                  onClick={(e) => e.stopPropagation()}
                                  title={priorityLabel(issue.priority)}
                                >
                                  <PriorityIcon priority={issue.priority} size={14} />
                                  <select
                                    className="verk-select-overlay absolute inset-0 size-full"
                                    aria-label={`Change priority for ${issue.identifier}`}
                                    disabled={writing || team.role === "GUEST" || !!issue.archivedAt}
                                    value={issue.priority}
                                    onChange={(event) =>
                                      priorityMut.mutate({ issue, priority: event.target.value })
                                    }
                                  >
                                    {PRIORITIES.map((priority) => (
                                      <option key={priority} value={priority}>
                                        {priorityLabel(priority)}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                {/* Identifier */}
                                <span className="min-w-[46px] shrink-0 font-mono text-[12px] text-muted">
                                  {issue.identifier}
                                </span>

                                {/* Status Quick-Switcher */}
                                <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    aria-label={`Change status for ${issue.identifier}`}
                                    disabled={writing || locked(issue.id) || team.role === "GUEST" || !!issue.archivedAt}
                                    className="flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-default"
                                    onClick={() => setStatusMenuIssueId(menuOpen ? null : issue.id)}
                                    title={`Status: ${statusLabel(issue.status)}`}
                                    type="button"
                                  >
                                    <StatusIcon size={14} status={issue.status} />
                                  </button>
                                  {menuOpen && (
                                    <div
                                      className="animate-verk-fade-in absolute top-full left-0 z-30 mt-1 w-40 rounded-lg border border-separator bg-overlay p-1 shadow-popover"
                                      role="menu"
                                    >
                                      {WORKFLOW_STATUSES.map((s) => (
                                        <button
                                          key={s}
                                          className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[12px] transition-colors ${
                                            issue.status === s
                                              ? "bg-default font-medium text-foreground"
                                              : "text-foreground/90 hover:bg-default/60"
                                          }`}
                                          onClick={() => {
                                            setStatusMenuIssueId(null);
                                            if (issue.status !== s) {
                                              moveMut.mutate({ issue, status: s });
                                            }
                                          }}
                                          role="menuitem"
                                          type="button"
                                        >
                                          <StatusIcon size={13} status={s} />
                                          <span>{statusLabel(s)}</span>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                {/* Title + Labels */}
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                  <button
                                    type="button"
                                    className={`truncate text-left text-[var(--ui-text)] font-medium ${
                                      issue.status === "DONE" || issue.status === "CANCELLED"
                                        ? "text-muted"
                                        : "text-foreground"
                                    }`}
                                  >
                                    {issue.title}
                                  </button>
                                  <WorkState compact state={work.get(issue.id)} />
                                  {issue.archivedAt && (
                                    <Badge mono tone="neutral">
                                      Archived
                                    </Badge>
                                  )}
                                  {issue.labels?.slice(0, 2).map((lbl) => (
                                    <span
                                      key={lbl.id}
                                      className="hidden items-center gap-1 rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted sm:inline-flex"
                                    >
                                      <span
                                        aria-hidden="true"
                                        className="h-1.5 w-1.5 rounded-full bg-accent"
                                      />
                                      {lbl.name}
                                    </span>
                                  ))}
                                </div>

                                {/* Trailing Metadata */}
                                <div className="hidden shrink-0 items-center gap-3 text-[11px] text-muted md:flex">
                                  <span className="w-16 text-right">
                                    {formatRelativeTime(issue.updatedAt)}
                                  </span>
                                </div>
                              </div>
                            </IssueWindow>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            /* ── Drag-and-Drop Kanban Board View ──────────────────────────── */
            <div className="verk-scroll-thin h-full overflow-auto pb-4">
              {laneOrder.map((lane) => (
                <section
                  key={lane ?? "all"}
                  className={lane ? "mb-6 w-max min-w-full" : "h-full w-max min-w-full"}
                >
                  {lane && (
                    <h2 className="sticky left-0 mb-2 flex w-fit items-center gap-2 text-xs font-medium">
                      <PriorityIcon priority={lane} size={14} />
                      {priorityLabel(lane)}
                      <span className="text-muted">{issues.filter((i) => i.priority === lane).length}</span>
                    </h2>
                  )}
                  <div className={lane ? "flex h-80 items-start gap-3" : "flex h-full items-start gap-3"}>
                    {WORKFLOW_STATUSES.map((status) => {
                      const colIssues = issues.filter(
                        (i) => i.status === status && (!lane || lane === i.priority),
                      );
                      const dropKey = (lane ?? "all") + "-" + status;
                      const canDrop =
                        !!dragIssueId &&
                        (!lane || issues.some((i) => i.id === dragIssueId && i.priority === lane));
                      const isDropTarget = dropStatus === dropKey && canDrop;

                      return (
                        <div
                          key={status}
                          className={`flex h-full w-[278px] shrink-0 flex-col rounded-xl border p-2.5 transition-colors ${
                            isDropTarget
                              ? "border-accent bg-accent-soft/40 ring-2 ring-accent/20"
                              : "border-transparent bg-surface/70"
                          }`}
                          onDragLeave={() => {
                            if (dropStatus === dropKey) setDropStatus(null);
                          }}
                          onDragOver={(e) => canDrop && onDragOverCol(e, dropKey)}
                          onDrop={(e) => onDropCol(e, status, lane)}
                        >
                          {/* Column Header */}
                          <div className="mb-2 flex items-center justify-between px-1 py-0.5">
                            <div className="flex items-center gap-2 text-[12px] font-semibold text-foreground">
                              <StatusIcon size={14} status={status} />
                              <span>{statusLabel(status)}</span>
                              <span className="rounded-full bg-default px-1.5 py-0.5 font-mono text-[11px] font-medium leading-none text-muted">
                                {colIssues.length}
                              </span>
                            </div>
                            <button
                              aria-label={`Add issue to ${statusLabel(status)}`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-default hover:text-foreground"
                              onClick={() => quickAddToStatus(status, lane)}
                              type="button"
                            >
                              <IconPlus size={13} />
                            </button>
                          </div>

                          {/* Cards */}
                          <div className="verk-scroll-thin flex-1 space-y-2 overflow-y-auto pr-0.5">
                            {colIssues.map((issue) => {
                              const isDragging = dragIssueId === issue.id;
                              const isSelected = selected?.id === issue.id;
                              return (
                                <IssueWindow
                                  key={issue.id}
                                  label={issue.identifier}
                                  card
                                  pinned={colIssues.length < 15 || isSelected || isDragging}
                                >
                                  <div
                                    key={issue.id}
                                    className={`cursor-grab rounded-lg border bg-overlay p-3 shadow-card transition-all active:cursor-grabbing ${
                                      isDragging
                                        ? "opacity-45 scale-[0.98]"
                                        : isSelected
                                          ? "border-accent ring-1 ring-accent/30"
                                          : "border-separator hover:border-foreground/25 hover:shadow-popover"
                                    }`}
                                    draggable={!writing && team.role !== "GUEST" && !issue.archivedAt && !locked(issue.id)}
                                    onClick={() => openDetail(issue)}
                                    onDragEnd={() => {
                                      setDragIssueId(null);
                                      setDropStatus(null);
                                    }}
                                    onDragStart={(e) => onDragStart(e, issue)}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-mono text-[11px] text-muted">
                                        {issue.identifier}
                                      </span>
                                      <PriorityIcon priority={issue.priority} size={13} />
                                    </div>
                                    <button
                                      type="button"
                                      className="mt-1.5 w-full text-left text-[13px] font-medium leading-snug text-foreground break-words"
                                    >
                                      {issue.title}
                                    </button>
                                    <WorkState state={work.get(issue.id)} />
                                    {issue.labels?.length > 0 && (
                                      <div className="mt-2 flex flex-wrap gap-1">
                                        {issue.labels.slice(0, 3).map((lbl) => (
                                          <span
                                            key={lbl.id}
                                            className="inline-flex items-center gap-1 rounded-full border border-separator bg-surface px-1.5 py-0.5 text-[11px] text-muted"
                                          >
                                            <span
                                              aria-hidden="true"
                                              className="h-1.5 w-1.5 rounded-full bg-accent"
                                            />
                                            {lbl.name}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-muted">
                                      <select
                                        disabled={writing || team.role === "GUEST" || !!issue.archivedAt || locked(issue.id)}
                                        aria-label={`Move ${issue.identifier}`}
                                        className="max-w-32 rounded-md bg-surface px-1 py-1"
                                        value={issue.status}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={(e) => moveMut.mutate({ issue, status: e.target.value })}
                                      >
                                        {WORKFLOW_STATUSES.map((status) => (
                                          <option key={status} value={status}>
                                            {statusLabel(status)}
                                          </option>
                                        ))}
                                      </select>
                                      <span>{formatRelativeTime(issue.updatedAt)}</span>
                                    </div>
                                  </div>
                                </IssueWindow>
                              );
                            })}
                            {colIssues.length === 0 && (
                              <div className="rounded-lg border border-dashed border-separator/80 px-3 py-6 text-center text-[11px] text-muted">
                                No issues
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        {/* ── Slide-over Issue Detail Inspector ────────────────────────────── */}
        {selected && (
          <aside
            ref={inspector}
            tabIndex={-1}
            aria-label={`Issue details for ${selected.identifier}`}
            className="issue-inspector animate-verk-slide-in flex shrink-0 flex-col border-l border-separator bg-background outline-none"
          >
            {/* Inspector Top Bar */}
            <div className="flex h-[var(--toolbar-h)] shrink-0 items-center justify-between gap-2 border-b border-separator px-4">
              <div className="flex items-center gap-1.5 font-mono text-[12px]">
                <span className="text-muted">{team.key}</span>
                <span className="text-muted">/</span>
                <span className="font-semibold text-foreground">{selected.identifier}</span>
                <CopyButton label="" value={selected.identifier} />
              </div>
              <div className="flex items-center gap-1">
                <Button
                  onClick={async () => {
                    try {
                      await apiFetch(`/api/teams/${team.id}/issues/${selected.id}/archive`, {
                        method: selected.archivedAt ? "DELETE" : "POST",
                        ifMatchRevision: selected.revision,
                      });
                      toast({
                        title: selected.archivedAt
                          ? `Restored ${selected.identifier}`
                          : `Archived ${selected.identifier}`,
                        tone: "success",
                      });
                      closeDetail();
                      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
                      void qc.invalidateQueries({ queryKey: ["today", team.id] });
                    } catch (error) {
                      reportError(error);
                    }
                  }}
                  size="xs"
                  variant="ghost"
                >
                  <IconArchive size={12} />
                  {selected.archivedAt ? "Restore" : "Archive"}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={toggleExpanded}
                  aria-label={fullPage ? "Show side panel" : "Expand issue"}
                  title={fullPage ? "Show side panel" : "Expand issue"}
                >
                  {fullPage ? <IconSplit size={14} /> : <IconExternal size={14} />}
                </Button>
                <button
                  aria-label="Close inspector"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-default hover:text-foreground"
                  onClick={closeDetail}
                  title="Close (Esc)"
                  type="button"
                >
                  <IconX size={14} />
                </button>
              </div>
            </div>

              {/* Inspector Tabs */}
              <div className="flex shrink-0 flex-wrap gap-1 px-2 border-b border-separator bg-background pt-2">
                {(
                  [
                    { id: "comments", label: "Comments", icon: <IconMessage size={12} /> },
                    { id: "attachments", label: "Attachments", icon: <IconPaperclip size={12} /> },
                    { id: "activity", label: "Activity", icon: <IconActivity size={12} /> },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    className={`inline-flex items-center gap-1.5 border-b-2 px-1.5 pb-2 text-[12px] font-medium transition-colors ${
                      drawerTab === t.id
                        ? "border-accent text-foreground"
                        : "border-transparent text-muted hover:text-foreground"
                    }`}
                    aria-pressed={drawerTab === t.id}
                    onClick={() => {
                      setDrawerTab(t.id);
                      requestAnimationFrame(() => panelAnchor.current?.scrollIntoView({ block: "start" }));
                    }}
                    type="button"
                  >
                    {t.icon}
                    <span>{t.label}</span>
                    {counts[t.id] !== undefined && (
                      <span className="rounded-full bg-default px-1.5 font-mono text-[11px] text-muted">
                        {counts[t.id]}
                      </span>
                    )}
                  </button>
                ))}
              </div>

            {/* Scrollable Body */}
            <div className="issue-body verk-scroll-thin flex-1 overflow-y-auto p-5">
              {currentIndex >= 0 && (
                <nav
                  className="mb-3 flex items-center justify-between text-xs text-muted"
                  aria-label="Filtered issues"
                >
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!previous}
                    title={"Previous issue (" + keyLabel(keys.previous) + ")"}
                    onClick={() => stepDetail(false)}
                  >
                    ← Previous
                  </Button>
                  <span>
                    {(more || page > 0) && "Page " + (page + 1) + " · "}{currentIndex + 1} of {flatOrderedIssues.length}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!nextIssue}
                    title={"Next issue (" + keyLabel(keys.next) + ")"}
                    onClick={() => stepDetail(true)}
                  >
                    Next →
                  </Button>
                </nav>
              )}
              {atStart && priorPage.isError && <LoadError query={priorPage} />}
              {atEnd && followingPage.isError && <LoadError query={followingPage} />}
              {/* Editable Title */}
              <input
                readOnly={saveEditMut.isPending}
                aria-label="Issue title"
                className="w-full rounded-md border border-transparent bg-transparent px-1 py-1 text-[16px] font-semibold leading-snug tracking-tight text-foreground transition-colors hover:bg-default/50 focus:border-accent focus:bg-field-background focus:outline-none"
                onChange={(e) => setEditTitle(e.target.value)}
                value={editTitle}
              />

              <WorkState state={work.get(selected.id)} />
              {locked(selected.id) && <p className="mt-1 text-[12px] text-muted">Release the active claim or review the submission to change this status.</p>}
              {team.role !== "GUEST" && (
                <IssueHandoff
                  key={"handoff-" + selected.id}
                  team={team}
                  issue={selected}
                  dirty={editTitle !== selected.title || editDesc !== selected.description || Boolean(commentText.trim())}
                  decisions={commentsQuery.data?.comments.filter(c => c.isDecision).length ?? 0}
                />
              )}

              {/* Properties Grid */}
              <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-separator bg-overlay p-2 text-[12px]">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted">Status</span>
                  <div className="flex items-center gap-1.5">
                    <StatusIcon size={13} status={selected.status} />
                    <select
                      className="h-6 flex-1 rounded-md border border-separator bg-field-background px-1.5 text-[12px] text-foreground focus:border-accent focus:outline-none"
                      disabled={writing || locked(selected.id) || team.role === "GUEST" || !!selected.archivedAt}
                      onChange={(e) => moveMut.mutate({ issue: selected, status: e.target.value })}
                      value={selected.status}
                    >
                      {WORKFLOW_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {statusLabel(s)}
                        </option>
                      ))}
                    </select>
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted">Priority</span>
                  <div className="flex items-center gap-1.5">
                    <PriorityIcon priority={selected.priority} size={13} />
                    <select
                      className="h-6 flex-1 rounded-md border border-separator bg-field-background px-1.5 text-[12px] text-foreground focus:border-accent focus:outline-none"
                      onChange={(e) => priorityMut.mutate({ issue: selected, priority: e.target.value })}
                      disabled={writing || team.role === "GUEST" || !!selected.archivedAt}
                      value={selected.priority}
                    >
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {priorityLabel(p)}
                        </option>
                      ))}
                    </select>
                  </div>
                </label>

                {team.role !== "GUEST" && <div className="col-span-2">
                  <IssuePlanning team={team} value={selected} disabled={writing || !!selected.archivedAt}
                    change={patch => planningMut.mutate({ issue: selected, patch })} />
                </div>}
                <div className="flex flex-col gap-0.5 pt-1">
                  <span className="text-[11px] font-medium text-muted">Created</span>
                  <span className="font-mono text-[12px] text-foreground">
                    {formatRelativeTime(selected.createdAt)}
                  </span>
                </div>

                <div className="flex flex-col gap-0.5 pt-1">
                  <span className="text-[11px] font-medium text-muted">Updated</span>
                  <span className="text-[12px] text-foreground">
                    {formatRelativeTime(selected.updatedAt)}
                  </span>
                </div>
              </div>

              {team.role !== "GUEST" && !selected.archivedAt && (
                <IssueSchedule key={"schedule-" + selected.id} teamId={team.id} issueId={selected.id} />
              )}

              <IssueHierarchy
                key={"hierarchy-" + selected.id}
                team={team}
                issue={selected}
                open={openDetail}
                update={(issue) => setSelected((current) => (current?.id === issue.id ? issue : current))}
              />
              <IssueCollaboration
                key={"collaboration-" + selected.id}
                team={team}
                issueId={selected.id}
                editable={team.role !== "GUEST" && !selected.archivedAt}
              />
              <IssueDevelopmentPanel
                key={"dev-" + selected.id}
                team={team}
                issueId={selected.id}
                editable={team.role !== "GUEST" && !selected.archivedAt}
              />

              {/* Description with Write / Preview toggle */}
              <div className="mt-4">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Description
                  </span>
                  <div className="inline-flex rounded-md border border-separator bg-overlay p-0.5">
                    {(["write", "preview"] as const).map((m) => (
                      <button
                        key={m}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium capitalize transition-colors ${
                          descMode === m ? "bg-default text-foreground" : "text-muted hover:text-foreground"
                        }`}
                        onClick={() => setDescMode(m)}
                        type="button"
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                {descMode === "write" ? (
                  <DescriptionEditor value={editDesc} change={setEditDesc} />
                ) : (
                  <div className="min-h-28 rounded-lg border border-separator bg-overlay p-3">
                    <MarkdownView
                      content={editDesc}
                      emptyLabel="No description yet. Switch to Write to add one."
                    />
                  </div>
                )}

                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[11px] text-muted">
                    {isDirty ? "Unsaved changes" : "Up to date"}
                  </span>
                  <Button
                    disabled={writing || !isDirty}
                    loading={saveEditMut.isPending}
                    onClick={() => saveEditMut.mutate()}
                    size="sm"
                    variant="primary"
                  >
                    Save changes
                  </Button>
                </div>
              </div>

              <div ref={panelAnchor} className="h-2" />
              {drawerTab === "attachments" && team.role === "GUEST" &&
                <p className="text-xs text-muted">Team membership is required to open attachments.</p>}
              {panelQuery.isError ? <LoadError query={panelQuery} /> : panelQuery.isFetching &&
                <p role="status" className="mt-2 text-xs text-muted">{panelQuery.data ? "Refreshing" : "Loading"} {drawerTab}…</p>}
              {/* Tab Content */}
              <div className="mt-3">
                {drawerTab === "comments" && (
                  <div className="space-y-2.5">
                    {(commentsQuery.data?.comments ?? []).map((c) => {
                      const authorName = c.author.name || c.author.email;
                      return (
                        <div
                          key={c.id}
                          className="rounded-lg border border-separator bg-overlay p-3 shadow-card"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <Avatar name={authorName} size="xs" />
                              <span className="truncate text-[12px] font-medium text-foreground">
                                {authorName}
                              </span>
                              <span className="shrink-0 text-[11px] text-muted">
                                {formatRelativeTime(c.createdAt)}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
                              <button
                                className="font-medium text-accent hover:underline"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/api/teams/${team.id}/comments/${c.id}/resolve`, {
                                      method: "POST",
                                      body: JSON.stringify({ resolved: !c.resolvedAt }),
                                    });
                                    void qc.invalidateQueries({
                                      queryKey: ["comments", team.id, selected.id],
                                    });
                                  } catch (error) {
                                    reportError(error);
                                  }
                                }}
                                type="button"
                              >
                                {c.resolvedAt ? "Unresolve" : "Resolve"}
                              </button>
                              {!c.isDecision && <button
                                className="text-muted hover:text-danger"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/api/teams/${team.id}/comments/${c.id}`, {
                                      method: "DELETE",
                                    });
                                    void qc.invalidateQueries({
                                      queryKey: ["comments", team.id, selected.id],
                                    });
                                  } catch (error) {
                                    reportError(error);
                                  }
                                }}
                                type="button"
                              >
                                Delete
                              </button>}
                            </div>
                          </div>
                          <div
                            className={`mt-2 whitespace-pre-wrap text-[12px] leading-relaxed ${
                              c.resolvedAt ? "text-muted line-through" : "text-foreground"
                            }`}
                          >
                            {c.body}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1">
                            {c.isDecision && (
                              <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent-soft-foreground">
                                Pinned decision
                              </span>
                            )}
                            {team.role !== "GUEST" && !selected.archivedAt && (
                              <DecisionControl teamId={team.id} issueId={selected.id} comment={c} />
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {commentsQuery.isSuccess && !commentsQuery.isFetching && commentsQuery.data.comments.length === 0 && (
                      <p className="py-4 text-center text-[12px] text-muted">
                        No comments yet. Start the discussion below.
                      </p>
                    )}
                  </div>
                )}

                {drawerTab === "attachments" && (
                  <div className="space-y-2.5">
                    {team.role !== "GUEST" && !selected.archivedAt && (
                      <label
                        className="flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border border-dashed border-separator bg-overlay px-4 py-5 text-center transition-colors hover:border-accent focus-within:border-accent focus-within:ring-1 focus-within:ring-accent"
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = uploading ? "none" : "copy";
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (
                            Array.from(e.dataTransfer.items).some(
                              (item) => item.webkitGetAsEntry?.()?.isDirectory,
                            )
                          ) {
                            toast({ title: "Select individual files instead of folders", tone: "danger" });
                            return;
                          }
                          void uploadFiles(Array.from(e.dataTransfer.files));
                        }}
                      >
                        <IconUpload className="text-muted" size={16} />
                        <span className="text-[12px] font-medium text-foreground" aria-live="polite">
                          {uploading || "Upload attachment"}
                        </span>
                        <span className="text-[11px] text-muted">
                          Choose or drop files up to 25 MB each
                        </span>
                        <input
                          className="sr-only"
                          multiple
                          disabled={!!uploading}
                          onChange={(e) => {
                            const files = Array.from(e.target.files ?? []);
                            e.target.value = "";
                            void uploadFiles(files);
                          }}
                          type="file"
                        />
                      </label>
                    )}
                    {attachmentsQuery.isSuccess && !attachmentsQuery.isFetching && !uploading && !attachmentsQuery.data.attachments.length &&
                      <p className="py-4 text-center text-xs text-muted">No attachments yet.</p>}
                    {(attachmentsQuery.data?.attachments ?? []).map(file => (
                      <AttachmentRow key={file.id} file={file} team={team.id} issue={selected.id} />
                    ))}
                  </div>
                )}

                {drawerTab === "activity" && (
                  <div className="relative space-y-3 pl-4 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-separator">
                    {(activityQuery.data?.activity ?? []).map((a) => (
                      <div key={a.id} className="relative text-[12px]">
                        <span
                          aria-hidden="true"
                          className="absolute top-1.5 -left-[15px] h-2 w-2 rounded-full border border-separator bg-overlay"
                        />
                        <div className="rounded-lg border border-separator bg-overlay px-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">{a.actor.name || "Member"}</span>
                            <span className="text-[11px] text-muted">
                              {formatRelativeTime(a.createdAt)}
                            </span>
                          </div>
                          <div className="mt-0.5 whitespace-pre-wrap text-[12px] text-muted [overflow-wrap:anywhere]">
                            {activitySummary(a.field, a.toValue)}
                          </div>
                        </div>
                      </div>
                    ))}
                    {activityQuery.isSuccess && !activityQuery.isFetching && activityQuery.data.activity.length === 0 && (
                      <p className="py-4 text-center text-[12px] text-muted">No activity recorded yet.</p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Comment Composer */}
            {drawerTab === "comments" && (
              <form
                className="flex shrink-0 gap-2 border-t border-separator bg-overlay p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (commentText.trim() && !commentMut.isPending) commentMut.mutate({ id: selected.id, body: commentText });
                }}
              >
                <input
                  aria-label="Write a comment"
                  className="h-8 flex-1 rounded-md border border-separator bg-field-background px-2.5 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Write a comment…"
                  value={commentText}
                />
                <Button
                  disabled={!commentText.trim()}
                  loading={commentMut.isPending}
                  size="md"
                  type="submit"
                  variant="primary"
                >
                  Send
                </Button>
              </form>
            )}
          </aside>
        )}
      </div>

      {/* Floating Bulk Action Bar */}
      {confirmDelete && (
        <Dialog title="Delete selected issues?" onClose={() => setConfirmDelete(false)}>
          <p className="mb-5 text-muted">You can restore these issues from Recently deleted.</p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmDelete(false);
                bulkMut.mutate({ action: "delete" });
              }}
            >
              Delete issues
            </Button>
          </div>
        </Dialog>
      )}
      {!fullPage && checkedIds.length > 0 && (
        <div
          className="animate-verk-rise fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-xl border border-separator bg-overlay px-3 py-2 shadow-dialog"
          role="region"
          aria-label="Bulk actions"
        >
          <span className="rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-accent-soft-foreground">
            {checkedIds.length} selected
          </span>
          <Button
            onClick={() => bulkMut.mutate({ action: "update", patch: { status: "IN_PROGRESS" } })}
            size="xs"
            variant="secondary"
          >
            In Progress
          </Button>
          <Button
            onClick={() => bulkMut.mutate({ action: "update", patch: { status: "DONE" } })}
            size="xs"
            variant="primary"
          >
            Mark Done
          </Button>
          <Button onClick={() => bulkMut.mutate({ action: "archive" })} size="xs" variant="secondary">
            <IconArchive size={11} />
            Archive
          </Button>
          <Button onClick={() => setConfirmDelete(true)} size="xs" variant="danger">
            <IconTrash size={11} />
            Delete
          </Button>
          <button
            className="px-1.5 text-[11px] text-muted hover:text-foreground"
            onClick={() => setCheckedIds([])}
            type="button"
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
