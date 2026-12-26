import { useReportError } from "../components/Toast";
import { LoadError } from "../components/UI";
import { useEffect, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import {
  IconArchive,
  IconCheck,
  IconClock,
  IconInbox,
  IconTriage,
  IconX,
  PriorityIcon,
  priorityLabel,
} from "../components/Icons";
import { useToast } from "../components/Toast";
import {
  Badge,
  Button,
  EmptyState,
  formatRelativeTime,
  Kbd,
  PageHeader,
  SkeletonRows,
} from "../components/UI";

interface TriageItem {
  id: string;
  identifier: string;
  title: string;
  priority: string;
  triageAt: string;
}

export function TriagePage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const triageQuery = useQuery({
    queryKey: ["triage", team.id],
    queryFn: () => apiFetch<{ issues: TriageItem[] }>(`/api/teams/${team.id}/triage`),
  });

  const decideMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: string }) =>
      apiFetch(`/api/teams/${team.id}/triage/${id}`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      }),
    onSuccess: (_, vars) => {
      void qc.invalidateQueries({ queryKey: ["triage", team.id] });
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
      const labels: Record<string, string> = {
        accept: "Accepted into Todo",
        snooze: "Snoozed for 24h",
        duplicate: "Marked as duplicate",
        decline: "Declined",
      };
      toast({
        title: labels[vars.decision] ?? "Decision saved",
        tone: vars.decision === "accept" ? "success" : "default",
      });
    },
  });

  const items = triageQuery.data?.issues ?? [];
  const active = items.find((i) => i.id === selectedId) ?? items[0] ?? null;

  // Quick keyboard triage: J/K select, A accept, S snooze, D decline
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) {
        return;
      }
      if (items.length === 0 || !active) return;
      const idx = items.findIndex((i) => i.id === active.id);
      const k = e.key.toLowerCase();
      if (k === "j") {
        e.preventDefault();
        setSelectedId(items[Math.min(idx + 1, items.length - 1)].id);
      } else if (k === "k") {
        e.preventDefault();
        setSelectedId(items[Math.max(idx - 1, 0)].id);
      } else if (k === "a") {
        e.preventDefault();
        decideMut.mutate({ id: active.id, decision: "accept" });
      } else if (k === "s") {
        e.preventDefault();
        decideMut.mutate({ id: active.id, decision: "snooze" });
      } else if (k === "d") {
        e.preventDefault();
        decideMut.mutate({ id: active.id, decision: "decline" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, decideMut, items]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <PageHeader
        actions={
          <div className="hidden items-center gap-2 text-[11px] text-muted sm:flex">
            <span className="flex items-center gap-1">
              <Kbd>A</Kbd> Accept
            </span>
            <span className="flex items-center gap-1">
              <Kbd>S</Kbd> Snooze
            </span>
            <span className="flex items-center gap-1">
              <Kbd>D</Kbd> Decline
            </span>
          </div>
        }
        count={items.length}
        icon={<IconTriage size={15} />}
        title="Triage Queue"
      />

      {triageQuery.isError ? (
        <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto p-5">
          <LoadError query={triageQuery} />
        </div>
      ) : triageQuery.isLoading ? (
        <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto p-5">
          <SkeletonRows count={5} />
        </div>
      ) : items.length === 0 ? (
        <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto p-5">
          <EmptyState
            description="All incoming requests have been reviewed. Nice work keeping the queue spotless."
            icon={<IconTriage size={18} />}
            title="Triage queue is clear"
          />
        </div>
      ) : (
        <div className="queue flex min-h-0 flex-1 overflow-hidden">
          {/* Left list */}
          <div className="verk-scroll-thin w-80 shrink-0 overflow-y-auto border-r border-separator p-2">
            <div className="space-y-1.5">
              {items.map((item) => {
                const isSelected = active?.id === item.id;
                return (
                  <button
                    key={item.id}
                    className={`w-full rounded-md border border-transparent p-3 text-left transition-colors ${
                      isSelected ? "bg-accent-soft text-accent-soft-foreground" : "hover:bg-surface"
                    }`}
                    onClick={() => setSelectedId(item.id)}
                    type="button"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <PriorityIcon priority={item.priority} size={13} />
                        <span className="font-mono text-[11px] text-muted">{item.identifier}</span>
                      </div>
                      <span className="text-[11px] text-muted">
                        {formatRelativeTime(item.triageAt)}
                      </span>
                    </div>
                    <div className="mt-1.5 line-clamp-2 text-[13px] font-medium text-foreground">
                      {item.title}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Decision Pane */}
          {active && (
            <div className="verk-scroll-thin flex min-w-0 flex-1 flex-col overflow-y-auto p-6">
              <div className="mx-auto w-full max-w-2xl">
                <div className="flex items-center gap-2">
                  <Badge dot mono tone="warning">
                    Triage
                  </Badge>
                  <span className="font-mono text-[12px] text-muted">{active.identifier}</span>
                </div>
                <h2 className="mt-3 text-[20px] font-semibold tracking-tight text-foreground">
                  {active.title}
                </h2>
                <div className="mt-4 flex flex-wrap items-center gap-4 rounded-lg border border-separator bg-overlay px-4 py-3 text-[12px]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted">Priority:</span>
                    <PriorityIcon priority={active.priority} size={13} />
                    <span className="font-medium text-foreground">
                      {priorityLabel(active.priority)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-muted">
                    <IconClock size={13} />
                    <span>Queued {formatRelativeTime(active.triageAt)}</span>
                  </div>
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-2">
                  <Button
                    loading={decideMut.isPending}
                    onClick={() => decideMut.mutate({ id: active.id, decision: "accept" })}
                    size="md"
                    variant="primary"
                  >
                    <IconCheck size={14} />
                    Accept into Todo
                  </Button>
                  <Button
                    onClick={() => decideMut.mutate({ id: active.id, decision: "snooze" })}
                    size="md"
                    variant="secondary"
                  >
                    <IconClock size={14} />
                    Snooze 24h
                  </Button>
                  <Button
                    onClick={() => decideMut.mutate({ id: active.id, decision: "duplicate" })}
                    size="md"
                    variant="subtle"
                  >
                    Duplicate
                  </Button>
                  <Button
                    onClick={() => decideMut.mutate({ id: active.id, decision: "decline" })}
                    size="md"
                    variant="danger"
                  >
                    <IconX size={14} />
                    Decline
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface InboxNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  threadKey: string;
  readAt: string | null;
  snoozedUntil: string | null;
  createdAt: string;
}

export function InboxPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();
  const [filter, setFilter] = useState<"all" | "unread" | "snoozed">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const inboxQuery = useQuery({
    queryKey: ["inbox", team.id],
    queryFn: () => apiFetch<{ notifications: InboxNotification[] }>(`/api/teams/${team.id}/inbox`),
  });

  const markMut = useMutation({
    mutationFn: ({ id, ...changes }: { id: string; read?: boolean; archive?: boolean; snoozedUntil?: number | null }) =>
      apiFetch(`/api/teams/${team.id}/notifications/${id}`, {
        method: "PATCH",
        body: JSON.stringify(changes),
      }),
    onError: reportError,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["inbox", team.id] });
    },
  });

  const notifications = inboxQuery.data?.notifications ?? [];
  const now = Date.now();
  const snoozed = (n: InboxNotification) => Boolean(n.snoozedUntil && Date.parse(n.snoozedUntil) > now);
  const allItems = notifications.filter((n) => !snoozed(n));
  const unreadItems = allItems.filter((n) => !n.readAt);
  const items = filter === "snoozed" ? notifications.filter(snoozed) : filter === "unread" ? unreadItems : allItems;
  const active = items.find((n) => n.id === selectedId) ?? items[0] ?? null;

  const markAllRead = async () => {
    await apiFetch(`/api/teams/${team.id}/notifications/mark-all`, {
      method: "POST",
      body: JSON.stringify({ read: true }),
    });
    void qc.invalidateQueries({ queryKey: ["inbox", team.id] });
    toast({ title: "Marked all as read", tone: "success" });
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <PageHeader
        actions={
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-separator bg-surface p-0.5">
              {(["all", "unread", "snoozed"] as const).map((f) => (
                <button
                  key={f}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors ${
                    filter === f
                      ? "bg-overlay text-foreground shadow-card"
                      : "text-muted hover:text-foreground"
                  }`}
                  onClick={() => setFilter(f)}
                  type="button"
                >
                  {f === "unread" ? `Unread (${unreadItems.length})` : f === "snoozed" ? "Snoozed" : "All"}
                </button>
              ))}
            </div>
            {unreadItems.length > 0 && (
              <Button
                onClick={() => void markAllRead().catch(reportError)}
                size="sm"
                variant="secondary"
              >
                <IconCheck size={12} />
                Mark all read
              </Button>
            )}
          </div>
        }
        count={unreadItems.length}
        icon={<IconInbox size={15} />}
        title="Inbox"
      />

      {inboxQuery.isError ? (
        <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto p-5">
          <LoadError query={inboxQuery} />
        </div>
      ) : inboxQuery.isLoading ? (
        <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto p-5">
          <SkeletonRows count={5} />
        </div>
      ) : items.length === 0 ? (
        <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto p-5">
          <EmptyState
            description={
              filter === "unread"
                ? "You're completely caught up with unread notifications."
                : "Notifications for issue assignments, mentions, and updates appear here."
            }
            icon={<IconInbox size={18} />}
            title="Inbox zero"
          />
        </div>
      ) : (
        <div className="queue flex min-h-0 flex-1 overflow-hidden">
          <div className="verk-scroll-thin w-80 shrink-0 overflow-y-auto border-r border-separator p-2">
            <div className="space-y-1.5">
              {items.map((n) => {
                const isSelected = active?.id === n.id;
                const isUnread = !n.readAt;
                return (
                  <button
                    key={n.id}
                    className={`w-full rounded-md border border-transparent p-3 text-left transition-colors ${
                      isSelected
                        ? "bg-accent-soft text-accent-soft-foreground"
                        : isUnread
                          ? "hover:bg-surface"
                          : "text-muted hover:bg-surface"
                    }`}
                    onClick={() => setSelectedId(n.id)}
                    type="button"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {isUnread && (
                          <span aria-label="Unread" className="h-2 w-2 rounded-full bg-accent" />
                        )}
                        <Badge mono tone={isUnread ? "accent" : "neutral"}>
                          {n.type.toLowerCase().replaceAll("_", " ")}
                        </Badge>
                      </div>
                      <span className="text-[11px] text-muted">
                        {formatRelativeTime(n.createdAt)}
                      </span>
                    </div>
                    <div
                      className={`mt-1.5 line-clamp-2 text-[13px] ${
                        isUnread ? "font-medium text-foreground" : "text-muted"
                      }`}
                    >
                      {n.title}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {active && (
            <div className="verk-scroll-thin flex min-w-0 flex-1 flex-col overflow-y-auto p-6">
              <div className="mx-auto w-full max-w-2xl">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Badge mono tone={active.readAt ? "neutral" : "accent"}>
                      {active.type.toLowerCase().replaceAll("_", " ")}
                    </Badge>
                    <span className="text-[11px] text-muted">
                      {formatRelativeTime(active.createdAt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      onClick={() => markMut.mutate({ id: active.id, read: !active.readAt })}
                      size="sm"
                      variant="secondary"
                    >
                      <IconCheck size={12} />
                      {active.readAt ? "Mark unread" : "Mark read"}
                    </Button>
                    <Button
                      onClick={() => markMut.mutate({ id: active.id, snoozedUntil: snoozed(active) ? null : Date.now() + 3_600_000 })}
                      size="sm"
                      variant="secondary"
                    >
                      {snoozed(active) ? "Unsnooze" : "Snooze 1 hour"}
                    </Button>
                    <Button
                      onClick={() => markMut.mutate({ id: active.id, archive: true })}
                      size="sm"
                      variant="ghost"
                    >
                      <IconArchive size={12} />
                      Archive
                    </Button>
                  </div>
                </div>
                <h2 className="mt-4 text-[18px] font-semibold tracking-tight text-foreground">
                  {active.title}
                </h2>
                {active.body && (
                  <div className="mt-4 rounded-xl border border-separator bg-overlay p-4 text-[13px] leading-relaxed text-foreground shadow-card">
                    {active.body}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}