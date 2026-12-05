"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

const MIN_GAP_MS = 1500;
const CHANNEL = "verk-live";

type LiveMessage = { type: "change"; teamId: string };

/**
 * Refreshes the page when the team's data changes. Bursts are coalesced (at most one
 * refresh per 1.5 seconds), nothing happens while the tab is hidden (it catches up when
 * it returns), and the stream is only open while the page is visible.
 *
 * Multi-tab coordination: only ONE visible tab per browser holds the SSE connection —
 * whoever wins the `verk-live-leader` Web Lock. The leader relays change notifications
 * over a BroadcastChannel so the other tabs refresh without each paying for their own
 * stream. Every (re)connect also triggers one catch-up refresh: the Last-Event-ID
 * resume covers what the stream saw, but a reconnect is also the moment a tab that slept
 * through events wakes up, and one refresh closes that gap for every view on the page.
 */
export function LiveIssueRefresh({ teamId }: { teamId: string }) {
  const router = useRouter();
  const lastRun = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stale = useRef(false);
  const everConnected = useRef(false);

  useEffect(() => {
    let source: EventSource | null = null;
    let channel: BroadcastChannel | null = null;
    let resolveLeaderHold: (() => void) | null = null;
    let lockAbort: AbortController | null = null;

    function refresh() {
      lastRun.current = Date.now();
      stale.current = false;
      router.refresh();
    }

    function schedule() {
      if (document.visibilityState !== "visible") {
        stale.current = true; // refresh once when the tab comes back

        return;
      }
      if (pending.current) return;
      const wait = Math.max(0, MIN_GAP_MS - (Date.now() - lastRun.current));

      pending.current = setTimeout(() => {
        pending.current = null;
        refresh();
      }, wait);
    }

    function announce() {
      // Tell the other tabs; they coalesce on their own schedule.
      try {
        channel?.postMessage({ type: "change", teamId } satisfies LiveMessage);
      } catch {
        // channel closing during unload — ignore
      }
    }

    function onMessage() {
      schedule();
      announce();
    }

    function openStream() {
      if (source) return;
      source = new EventSource(`/api/teams/${teamId}/events`);
      source.onopen = () => {
        // First connect of this tab, or a reconnect after a network blip / the
        // server's clean 4-minute close: reconcile once either way.
        if (!everConnected.current) {
          everConnected.current = true;
        } else {
          schedule();
        }
      };
      source.onmessage = onMessage;
    }

    function closeStream() {
      source?.close();
      source = null;
    }

    async function open() {
      // Follower tabs just listen to the leader's broadcasts.
      try {
        channel = new BroadcastChannel(CHANNEL);
        channel.onmessage = (event) => {
          if (event.data?.type === "change" && event.data.teamId === teamId) {
            schedule();
          }
        };
      } catch {
        channel = null;
      }

      if (typeof navigator === "undefined" || !navigator.locks?.request) {
        openStream(); // no Web Locks: every visible tab streams (previous behaviour)

        return;
      }
      // Queue for the leader lock. Whoever holds it owns the SSE connection; when the
      // leader hides or closes it releases, and the next queued tab takes over
      // automatically — no election, no heartbeat.
      lockAbort = new AbortController();
      void navigator.locks
        .request(
          "verk-live-leader",
          { signal: lockAbort.signal },
          async (lock) => {
            if (!lock) return;
            openStream();
            await new Promise<void>((resolve) => {
              resolveLeaderHold = resolve;
            });
            resolveLeaderHold = null;
            closeStream();
          },
        )
        .catch(() => {
          // AbortError when this tab hid while queued — visibilitychange re-opens.
        });
    }

    function close() {
      lockAbort?.abort(); // cancels a queued request and releases a held lock
      lockAbort = null;
      resolveLeaderHold?.();
      resolveLeaderHold = null;
      closeStream();
      channel?.close();
      channel = null;
    }

    function onVisibility() {
      if (document.visibilityState === "visible") {
        void open();
        if (stale.current) schedule();
      } else {
        close();
      }
    }

    if (document.visibilityState === "visible") void open();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (pending.current) clearTimeout(pending.current);
      pending.current = null;
      close();
    };
  }, [router, teamId]);

  return null;
}
