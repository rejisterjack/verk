import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useNavigate } from "react-router-dom";
import { apiFetch, invokeTauri, type Team, type User } from "../lib/api";
import { useReportError } from "./Toast";
import { Button } from "./UI";

type Entry = { id: string; issueId: string | null; at: number };
type Feed = { now: number; userId: string; slug: string; notifications: Entry[] };
type AlertState = { since: number; seen: string[]; tickets: Record<string, string> };
const signal = "verk-alert-settings";
const native = () => "__TAURI_INTERNALS__" in window;
const keyFor = (uid: string, team: string) =>
  (native() ? "verk.alerts." : "verk.browser-alerts.") + uid + "." + team;
const token = (item: Entry) => item.id + "/" + item.at;
const fetchFeed = (team: string) =>
  apiFetch<Feed>("/api/teams/" + encodeURIComponent(team) + "/notifications/desktop", {
    cache: "no-store",
  });
function readState(key: string): AlertState | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as AlertState | null;
  } catch {
    return null;
  }
}
function locked(key: string, fn: () => Promise<void>) {
  return navigator.locks ? navigator.locks.request(key, fn) : fn();
}

export function AlertButton({ team, user }: { team: Team; user: User }) {
  const key = keyFor(user.id, team.id);
  const [enabled, setEnabled] = useState(() => !!readState(key));
  const [busy, setBusy] = useState(false);
  const report = useReportError();
  useEffect(() => {
    function sync() {
      setEnabled(!!readState(key));
    }
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  if (!native() && !("Notification" in window)) return null;
  async function toggle() {
    setBusy(true);
    try {
      await locked(key, async () => {
        if (enabled) {
          localStorage.removeItem(key);
        } else {
          const permission = native()
            ? await invokeTauri<boolean>("enable_inbox_alerts")
            : (await Notification.requestPermission()) === "granted";
          if (!permission) throw new Error("Allow notifications for Verk to enable alerts.");
          const feed = await fetchFeed(team.id);
          if (feed.userId !== user.id) throw new Error("Sign in again to enable alerts.");
          localStorage.setItem(
            key,
            JSON.stringify({ since: feed.now, seen: feed.notifications.map(token), tickets: {} }),
          );
        }
      });
      setEnabled(!!readState(key));
      window.dispatchEvent(new Event(signal));
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void toggle()}>
      {enabled ? "Disable desktop alerts" : "Enable desktop alerts"}
    </Button>
  );
}

export function useInboxAlerts(user: User | undefined, teams: Team[] | undefined) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!user || !teams || (!native() && !("Notification" in window))) return;
    let stopped = false;
    async function poll(team: Team) {
      const key = keyFor(user!.id, team.id);
      if (!readState(key)) return;
      await locked(key, async () => {
        if (stopped || !readState(key)) return;
        const feed = await fetchFeed(team.id);
        const state = readState(key);
        if (stopped || feed.userId !== user!.id || !state) return;
        const current = new Set(feed.notifications.map(token));
        const fresh = feed.notifications.filter(
          (item) => item.at >= state.since && !state.seen.includes(token(item)),
        );
        state.seen = Array.from(new Set([...current, ...state.seen])).slice(0, 400);
        state.since = Math.max(state.since, feed.now - 60000);
        state.tickets = Object.fromEntries(
          Object.entries(state.tickets).filter(([, id]) => current.has(id)),
        );
        const latest = fresh.sort((a, b) => b.at - a.at)[0];
        if (latest) {
          const ticket = crypto.randomUUID();
          state.tickets[ticket] = token(latest);
          localStorage.setItem(key, JSON.stringify(state));
          if (native()) await invokeTauri("notify_inbox", { ticket });
          else if (Notification.permission === "granted") {
            const alert = new Notification("Verk", { body: "New activity in your inbox", tag: ticket });
            alert.onclick = () => {
              alert.close();
              window.focus();
              window.dispatchEvent(new CustomEvent("verk:inbox-alert", { detail: ticket }));
            };
          }
        } else if (JSON.stringify(state) !== localStorage.getItem(key)) {
          localStorage.setItem(key, JSON.stringify(state));
        }
      });
    }
    const sync = () => {
      for (const team of teams)
        void poll(team).catch(() => {
          /* An offline or revoked session must not surface cached alerts. */
        });
    };
    const timer = window.setInterval(sync, 30000);
    window.addEventListener(signal, sync);
    sync();
    const activate = (ticket: string) => {
      if (stopped) return;
      for (const team of teams) {
        const key = keyFor(user.id, team.id);
        if (!readState(key)?.tickets?.[ticket]) continue;
        void locked(key, async () => {
          const state = readState(key);
          const id = state?.tickets[ticket];
          if (!state || !id || stopped) return;
          delete state.tickets[ticket];
          localStorage.setItem(key, JSON.stringify(state));
          const feed = await fetchFeed(team.id);
          const item = feed.notifications.find((n) => token(n) === id);
          if (!item || stopped || feed.userId !== user.id || !readState(key)) return;
          const route = "/t/" + encodeURIComponent(feed.slug);
          navigate(route + (item.issueId ? "/issues?issue=" + encodeURIComponent(item.issueId) : "/inbox"));
        }).catch(() => {});
        break;
      }
    };
    const browserClick = (event: Event) => activate((event as CustomEvent<string>).detail);
    const unlisten = native() ? listen<string>("verk://inbox-alert", (e) => activate(e.payload)) : null;
    if (!native()) window.addEventListener("verk:inbox-alert", browserClick);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener(signal, sync);
      window.removeEventListener("verk:inbox-alert", browserClick);
      void unlisten?.then((remove) => remove());
    };
  }, [navigate, user, teams]);
}
