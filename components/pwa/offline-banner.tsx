"use client";

import {
  ArrowPathIcon,
  ExclamationTriangleIcon,
  WifiIcon,
} from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";

import { getSyncState, subscribeSyncState } from "@/lib/offline/sync-engine";

export function OfflineBanner() {
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(0);
  const [failed, setFailed] = useState(0);
  const [sessionExpired, setSessionExpired] = useState(false);
  // A warm sync round-trip takes ~150ms — flashing a banner for it is pure noise.
  // Only surface "syncing" once ops have been sitting in the queue noticeably.
  const [syncingVisible, setSyncingVisible] = useState(false);

  useEffect(() => {
    if (syncing <= 0) {
      setSyncingVisible(false);

      return;
    }

    const timer = window.setTimeout(() => setSyncingVisible(true), 2000);

    return () => window.clearTimeout(timer);
  }, [syncing]);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);

    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    const unsub = subscribeSyncState((state) => {
      setSyncing(state.queued + state.inflight);
      setFailed(state.failed);
      setSessionExpired(state.sessionExpired);
    });

    const initial = getSyncState();

    setSyncing(initial.queued + initial.inflight);
    setFailed(initial.failed);
    setSessionExpired(initial.sessionExpired);

    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      unsub();
    };
  }, []);

  if (sessionExpired) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-warning/30 bg-warning-soft px-4 py-2 text-xs text-warning-soft-foreground">
        <ExclamationTriangleIcon className="size-4 shrink-0" />
        Session expired — sign in to sync your offline changes.
      </div>
    );
  }

  if (!online) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-separator bg-surface px-4 py-2 text-xs text-muted">
        <WifiIcon className="size-4 shrink-0 opacity-60" />
        Offline — edits queue until you reconnect.
        {syncing > 0 ? ` ${syncing} pending.` : null}
      </div>
    );
  }

  if (failed > 0) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-danger/30 bg-danger-soft px-4 py-2 text-xs text-danger-soft-foreground">
        <ExclamationTriangleIcon className="size-4 shrink-0" />
        Sync failed for {failed} change{failed === 1 ? "" : "s"}. Open the issue
        to resolve it, or reload.
      </div>
    );
  }

  if (syncing > 0 && syncingVisible) {
    return (
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
        <div className="flex items-center gap-2 rounded-full border border-accent/25 bg-background/95 px-3.5 py-1.5 text-xs text-muted shadow-lg backdrop-blur-md">
          <ArrowPathIcon className="size-3.5 shrink-0 animate-spin" />
          Syncing {syncing} change{syncing === 1 ? "" : "s"}…
        </div>
      </div>
    );
  }

  return null;
}
