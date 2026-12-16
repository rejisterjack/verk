"use client";

import { Button } from "@heroui/react";
import { useCallback, useEffect, useState, useTransition } from "react";

import { logoutAction } from "@/lib/actions/auth";

type SessionRow = {
  id: string;
  browser: string;
  os: string;
  deviceType: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
};

type SessionsResponse = {
  currentSessionId: string | null;
  sessions: SessionRow[];
};

/** "3h ago" style ages for the session list; falls back to the calendar date. */
function timeAgo(iso: string) {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);

  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 30 * 86_400) return `${Math.floor(seconds / 86_400)}d ago`;

  return new Date(iso).toISOString().slice(0, 10);
}

function deviceLabel(row: SessionRow) {
  const name = [row.browser, row.os].filter(Boolean).join(" · ");

  return (
    name || (row.deviceType === "mobile" ? "Mobile device" : "Unknown device")
  );
}

/**
 * Active sessions on the account page: every device signed in as this user, with
 * per-device revoke and "sign out everywhere". Revoking the current device signs it
 * out immediately; the server refuses every other revoked device on its next request.
 */
export function SessionSettings() {
  const [data, setData] = useState<SessionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/account/sessions", {
        cache: "no-store",
      });

      if (!response.ok) throw new Error("Could not load sessions");
      setData((await response.json()) as SessionsResponse);
      setError(null);
    } catch {
      setError("Could not load your active sessions.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function revoke(sessionId: string, current: boolean) {
    if (
      !window.confirm(
        current
          ? "Sign out this device? You will need to sign in again here."
          : "Sign out this device? It will lose access on its next request.",
      )
    ) {
      return;
    }

    startTransition(async () => {
      const response = await fetch(`/api/account/sessions/${sessionId}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        setError("That session could not be signed out.");

        return;
      }

      if (current) {
        await logoutAction();

        return;
      }

      await load();
    });
  }

  function revokeAll() {
    if (
      !window.confirm(
        "Sign out everywhere? Every device, including this one, will need to sign in again.",
      )
    ) {
      return;
    }

    startTransition(async () => {
      const response = await fetch("/api/account/sessions/revoke-all", {
        method: "POST",
      });

      if (!response.ok) {
        setError("Sessions could not be signed out.");

        return;
      }

      await logoutAction();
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
    return <p className="text-muted">Loading sessions…</p>;
  }

  return (
    <div className="space-y-3 text-[13px]">
      <p className="text-[12px] text-muted">
        Devices currently signed in as you. Signing one out ends its access on
        the next request.
      </p>

      {data.sessions.length ? (
        <ul className="divide-y divide-separator rounded-lg border border-separator bg-background">
          {data.sessions.map((row) => {
            const current = row.id === data.currentSessionId;

            return (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium text-foreground">
                      {deviceLabel(row)}
                    </span>
                    {current ? (
                      <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                        This device
                      </span>
                    ) : null}
                  </p>
                  <p className="text-[12px] text-muted">
                    Signed in {timeAgo(row.createdAt)} · active{" "}
                    {timeAgo(row.lastSeenAt)}
                    {row.ip ? ` · ${row.ip}` : ""}
                  </p>
                </div>
                <Button
                  className="text-[12px]"
                  isDisabled={pending}
                  size="sm"
                  variant="outline"
                  onPress={() => revoke(row.id, current)}
                >
                  Sign out
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted">
          No tracked sessions yet. Sessions signed in from now on appear here.
        </p>
      )}

      {data.sessions.length > 1 ? (
        <div>
          <Button
            className="text-[12px]"
            isDisabled={pending}
            size="sm"
            variant="outline"
            onPress={revokeAll}
          >
            Sign out everywhere
          </Button>
        </div>
      ) : null}

      {error ? (
        <p className="text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
