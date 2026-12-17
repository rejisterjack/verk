"use client";

import { Button } from "@heroui/react";
import { useCallback, useEffect, useState, useTransition } from "react";

type AppRow = {
  id: string;
  name: string;
  selfRegistered: boolean;
  teamName: string;
  teamSlug: string;
  scope: "read" | "write";
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  refreshExpiresAt: string | null;
};

type AppsResponse = { apps: AppRow[] };

/** "3h ago" style ages; falls back to the calendar date. */
function timeAgo(iso: string) {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);

  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 30 * 86_400) return `${Math.floor(seconds / 86_400)}d ago`;

  return new Date(iso).toISOString().slice(0, 10);
}

/** A connection lives until its refresh credential does; a token with none lives until it expires. */
function isActive(row: AppRow) {
  const until = row.refreshExpiresAt ?? row.expiresAt;

  return until === null || new Date(until).getTime() > Date.now();
}

/**
 * The apps that can act as this person through OAuth, on the account page: every MCP host and
 * other client they approved, with per-app revoke. Revoking ends the app's access and refresh
 * credentials together; its next request is refused and it asks the person to sign in again.
 */
export function ConnectedAppsSettings() {
  const [data, setData] = useState<AppsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/account/connected-apps", {
        cache: "no-store",
      });

      if (!response.ok) throw new Error("Could not load connected apps");
      setData((await response.json()) as AppsResponse);
      setError(null);
    } catch {
      setError("Could not load your connected apps.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function revoke(id: string) {
    if (
      !window.confirm(
        "Revoke this app? It loses access at once and will ask you to sign in again.",
      )
    ) {
      return;
    }

    startTransition(async () => {
      const response = await fetch(`/api/account/connected-apps/${id}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        setError("That connection could not be revoked.");

        return;
      }

      await load();
    });
  }

  if (error && !data) {
    return (
      <p className="text-danger" role="alert">
        {error}
      </p>
    );
  }

  if (!data) {
    return <p className="text-muted">Loading connected apps…</p>;
  }

  return (
    <div className="space-y-3 text-[13px]">
      <p className="text-[12px] text-muted">
        Apps you signed in through OAuth, such as AI agents and MCP hosts. Each
        one acts as you, in the team and at the access level you approved.
      </p>

      {data.apps.length ? (
        <ul className="divide-y divide-separator rounded-lg border border-separator bg-background">
          {data.apps.map((row) => {
            const active = isActive(row);

            return (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium text-foreground">
                      {row.name}
                    </span>
                    <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                      {row.scope === "write" ? "Read and write" : "Read only"}
                    </span>
                    <span
                      className={`rounded-full border border-separator px-2 py-0.5 text-[11px] font-medium ${active ? "text-success" : "text-muted"}`}
                    >
                      {active ? "Active" : "Expired"}
                    </span>
                  </p>
                  <p className="text-[12px] text-muted">
                    {row.teamName || "Deleted team"} · added{" "}
                    {timeAgo(row.createdAt)} ·{" "}
                    {row.lastUsedAt
                      ? `last used ${timeAgo(row.lastUsedAt)}`
                      : "never used"}
                  </p>
                </div>
                <Button
                  className="text-[12px]"
                  isDisabled={pending}
                  size="sm"
                  variant="outline"
                  onPress={() => revoke(row.id)}
                >
                  Revoke
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted">
          No apps are connected. When an AI agent or MCP host asks to sign in to
          Verk as you, it appears here.
        </p>
      )}

      {error ? (
        <p className="text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
