"use client";

import { Button, toast } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { EmptyState } from "@/components/empty-state";
import { apiFetch, describeError } from "@/lib/api-fetch";
import {
  DELETED_STATUS_LABELS,
  issueIdentifier,
  restoreWindow,
  type RecentlyDeletedIssue,
} from "@/lib/archives";

/** A row as the page hands it over: when it was deleted is already put into words. */
export type RecentlyDeletedItem = RecentlyDeletedIssue & { deletedAgo: string };

/**
 * Recently deleted: the issues the team deleted and can still take back. Each row says who
 * deleted it and how long is left. Restore puts an issue back exactly as it was, inside its
 * window: comments, relations, subscribers and sub-issues included.
 *
 * An admin can restore anything; anybody else only what they deleted themselves. The server
 * checks the same rule, so hiding a button is a courtesy, not the guard.
 *
 * `#` restores the row that has focus, the way Linear's archives do.
 */
export function RecentlyDeletedList({
  teamId,
  teamSlug,
  teamKey,
  initialItems,
  canRestoreAll,
  userId,
  recoveryDays,
}: {
  teamId: string;
  teamSlug: string;
  teamKey: string | null;
  initialItems: RecentlyDeletedItem[];
  /** Admins and owners restore anything. */
  canRestoreAll: boolean;
  userId: string;
  /** How long a deleted issue can be restored, in days. */
  recoveryDays: number;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [restoring, setRestoring] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef<Set<string>>(new Set());

  // A refresh brings the server's list. Adopt it unless a restore is still in flight; that
  // restore refreshes the page when it lands.
  useEffect(() => {
    if (inFlightRef.current.size) return;

    setItems(initialItems);
  }, [initialItems]);

  function canRestore(item: RecentlyDeletedItem): boolean {
    return canRestoreAll || item.deletedById === userId;
  }

  async function restore(item: RecentlyDeletedItem) {
    if (inFlightRef.current.has(item.id)) return;

    inFlightRef.current.add(item.id);
    setRestoring((prev) => new Set(prev).add(item.id));
    setError(null);

    try {
      await apiFetch(
        `/api/teams/${teamId}/issues/deleted/${item.id}/restore`,
        { method: "POST" },
      );
      setItems((current) => current.filter((row) => row.id !== item.id));

      const name = issueIdentifier(teamKey, item.number) ?? "The issue";

      toast.success(`${name} restored`, {
        ...(item.number != null
          ? {
              actionProps: {
                children: "Open",
                size: "sm",
                variant: "ghost",
                onPress: () =>
                  router.push(`/t/${teamSlug}/issues/${item.number}`),
              },
            }
          : {}),
      });
      router.refresh();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      inFlightRef.current.delete(item.id);
      setRestoring((prev) => {
        const next = new Set(prev);

        next.delete(item.id);

        return next;
      });
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key !== "#" || event.defaultPrevented) return;

    const row = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-deleted-id]",
    );
    const item = row
      ? items.find((candidate) => candidate.id === row.dataset.deletedId)
      : undefined;

    if (!item || !canRestore(item)) return;

    event.preventDefault();
    void restore(item);
  }

  if (items.length === 0) {
    return (
      <div className="p-4">
        <EmptyState
          description={`Issues you delete can be restored here for ${recoveryDays} days. After that they are removed for good. An archived issue is different: it stays in the archive until somebody deletes it.`}
          title="Nothing deleted"
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error ? (
        <p
          className="shrink-0 border-b border-separator px-4 py-2 text-[12px] text-danger"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      <ul
        aria-label="Recently deleted issues"
        className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0"
        onKeyDown={onKeyDown}
      >
        {items.map((item) => {
          const identifier = issueIdentifier(teamKey, item.number);
          const busy = restoring.has(item.id);
          const deletedBy = item.deletedBy?.name ? ` by ${item.deletedBy.name}` : "";
          const status = item.status ? (DELETED_STATUS_LABELS[item.status] ?? null) : null;

          return (
            <li
              key={item.id}
              className="flex items-center gap-3 border-b border-separator px-4 py-2 transition-colors last:border-b-0 hover:bg-default/50"
              data-deleted-id={item.id}
            >
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-baseline gap-2">
                  {identifier ? (
                    <span className="shrink-0 font-mono text-[12px] text-muted">
                      {identifier}
                    </span>
                  ) : null}
                  <span className="truncate text-[13px] text-foreground">
                    {item.title || "Untitled"}
                  </span>
                </div>
                <p className="truncate text-[11px] text-muted">
                  {[status, `Deleted ${item.deletedAgo}${deletedBy}`, restoreWindow(item.daysLeft)]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {canRestore(item) ? (
                <Button
                  aria-label={`Restore ${identifier ?? item.title}`}
                  className="h-7 shrink-0 px-2 text-[12px]"
                  isDisabled={busy}
                  size="sm"
                  variant="outline"
                  onPress={() => void restore(item)}
                >
                  {busy ? "Restoring…" : "Restore"}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}