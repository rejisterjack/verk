"use client";

import { onlineManager, useIsFetching } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";

// This TanStack version ships no hook for the online state; read its manager
// through React's own external-store hook instead.
function subscribeOnline(onStoreChange: () => void) {
  return onlineManager.subscribe(() => onStoreChange());
}

/**
 * The two states no single panel owns, shown app-wide: a refresh in flight and
 * being offline. Both live above the page, so they are never scrolled away.
 */
export function ConnectionStatus() {
  const isOnline = useSyncExternalStore(
    subscribeOnline,
    () => onlineManager.isOnline(),
    () => true,
  );
  const fetching = useIsFetching();
  // Most refreshes finish in a blink; only longer ones get the bar.
  const [showBar, setShowBar] = useState(false);

  useEffect(() => {
    if (!fetching) {
      setShowBar(false);

      return;
    }
    const timer = window.setTimeout(() => setShowBar(true), 300);

    return () => window.clearTimeout(timer);
  }, [fetching]);

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-0.5"
      >
        {showBar ? (
          <div className="h-full w-full animate-pulse bg-accent" />
        ) : null}
      </div>
      <div className="sr-only" role="status">
        {showBar ? "Updating" : ""}
      </div>
      {!isOnline ? (
        <div
          className="fixed inset-x-0 top-0 z-[65] border-b border-separator bg-overlay px-4 py-2 text-center text-[12px] text-foreground"
          role="alert"
        >
          <span className="font-semibold text-warning">Offline.</span> Changes
          you save now are kept on this device and sent when you reconnect.
        </div>
      ) : null}
    </>
  );
}
