"use client";

import { useEffect } from "react";
import { browserAlertChanged, browserAlertKey } from "@/lib/browser-alert-preference";

type Cursor = { at: string; id: string };

export function BrowserInboxAlerts({ teamId, teamSlug, workspaceId, userId }: {
  teamId: string; teamSlug: string; workspaceId: string; userId: string;
}) {
  useEffect(() => {
    if (!("Notification" in window)) return;
    const controller = new AbortController();
    const key = browserAlertKey(userId);
    const cursorKey = key + ":" + workspaceId;
    const lock = cursorKey + ":poll";
    let running = false;

    async function poll() {
      if (Notification.permission !== "granted" || localStorage.getItem(key) !== "on") {
        localStorage.removeItem(cursorKey);
        return;
      }
      const stored = localStorage.getItem(cursorKey);
      const last = stored ? JSON.parse(stored) as Cursor : undefined;
      const query = last ? "?" + new URLSearchParams(last).toString() : "";
      const response = await fetch("/api/teams/" + teamId + "/notifications/desktop" + query, {
        cache: "no-store", signal: controller.signal,
      });
      if (!response.ok || controller.signal.aborted) return;
      const data = await response.json() as { count: number; next: Cursor; userId: string };
      if (data.userId !== userId || localStorage.getItem(key) !== "on") return;
      if (localStorage.getItem(cursorKey) !== stored) return;
      localStorage.setItem(cursorKey, JSON.stringify(data.next));
      if (!data.count || document.visibilityState === "visible") return;
      const options = { body: "Open your inbox to see what's new.", tag: lock,
        data: { url: "/t/" + teamSlug + "/inbox" } };
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration?.active) {
        await registration.showNotification("Verk inbox", options);
      } else {
        const alert = new Notification("Verk inbox", options);
        alert.onclick = () => {
          window.focus();
          window.location.assign(options.data.url);
          alert.close();
        };
      }
    }

    async function tick() {
      if (running) return;
      running = true;
      try {
        if (navigator.locks)
          await navigator.locks.request(lock, { ifAvailable: true }, acquired => acquired ? poll() : Promise.resolve());
        else await poll();
      } catch {
        // A background tab or a lost network can pause delivery. Resume at its cursor.
      } finally {
        running = false;
      }
    }
    const timer = window.setInterval(() => void tick(), 60_000);
    const refresh = () => void tick();
    window.addEventListener(browserAlertChanged, refresh);
    window.addEventListener("online", refresh);
    refresh();
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener(browserAlertChanged, refresh);
      window.removeEventListener("online", refresh);
    };
  }, [teamId, teamSlug, userId, workspaceId]);
  return null;
}
