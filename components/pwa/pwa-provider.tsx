"use client";

import { useEffect } from "react";

import { OfflineBanner } from "@/components/pwa/offline-banner";
import { isOfflineEnabled } from "@/lib/offline/feature";
import { startSyncEngine, flushOutbox } from "@/lib/offline/sync-engine";

/**
 * Dev builds never register the service worker, but a registration left behind by a
 * previous local production build persists in the browser forever — and its precache
 * then serves stale JS/CSS chunks into dev, making code changes silently not apply.
 * Heal that on mount: unregister any worker and drop its caches in development.
 */
function purgeStaleServiceWorkerInDev() {
  if (process.env.NODE_ENV !== "development") return;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
    return;

  void (async () => {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();

      await Promise.all(
        registrations.map((registration) => registration.unregister()),
      );

      if ("caches" in window) {
        const keys = await caches.keys();

        await Promise.all(keys.map((key) => caches.delete(key)));
      }
    } catch {
      // Best effort only
    }
  })();
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    purgeStaleServiceWorkerInDev();
    if (!isOfflineEnabled()) return;

    startSyncEngine();

    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "verk-sync-outbox") {
        void flushOutbox();
      }
      // The worker detected a session change (sign-out, or another user signing
      // in on this browser): drop the offline cache so no previous user's issues
      // or documents stay readable while offline.
      if (event.data?.type === "verk-purge-offline") {
        void import("@/lib/offline/db")
          .then(({ purgeOfflineDb }) => purgeOfflineDb())
          .catch(() => {});
      }
    };

    navigator.serviceWorker?.addEventListener("message", onMessage);

    return () => {
      navigator.serviceWorker?.removeEventListener("message", onMessage);
    };
  }, []);

  return (
    <>
      <OfflineBanner />
      {children}
    </>
  );
}
