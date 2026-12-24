"use client";

import { Switch } from "@heroui/react";
import { useEffect, useState, useTransition } from "react";
import { browserAlertKey, browserAlertChanged } from "@/lib/browser-alert-preference";

import { saveNotificationPrefsAction } from "@/lib/actions/notifications";
import {
  NOTIFICATION_TYPES,
  type NotificationTypeId,
} from "@/lib/notification-prefs";

/** Linear-style notification preference rows: label + hint left, switch right. */
export function NotificationSettings({
  teamSlug,
  initialMuted,
  userId,
}: {
  teamSlug: string;
  initialMuted: Record<"inbox" | "email" | "browser", NotificationTypeId[]>;
  userId: string;
}) {
  const [channels, setChannels] = useState(initialMuted);
  const [channel, setChannel] = useState<keyof typeof initialMuted>("inbox");
  const [enabled, setEnabled] = useState(false);
  const [supported, setSupported] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    const available = "Notification" in window;
    setSupported(available);
    setEnabled(available && Notification.permission === "granted"
      && localStorage.getItem(browserAlertKey(userId)) === "on");
  }, [userId]);

  async function toggleDevice() {
    try {
      if (!enabled && await Notification.requestPermission() !== "granted") {
        setMessage("Allow notifications for Verk in your browser settings.");
        return;
      }
      localStorage.setItem(browserAlertKey(userId), enabled ? "off" : "on");
      setEnabled(!enabled);
      window.dispatchEvent(new Event(browserAlertChanged));
    } catch {
      setMessage("Desktop alerts are unavailable on this device.");
    }
  }

  function toggle(id: NotificationTypeId, on: boolean) {
    const next = new Set(channels[channel]);

    if (on) next.delete(id);
    else next.add(id);
    const previous = channels;

    setChannels({ ...channels, [channel]: [...next] });
    setMessage(null);
    startTransition(async () => {
      const result = await saveNotificationPrefsAction(teamSlug, [...next], channel);

      if ("error" in result) {
        setChannels(previous);
        setMessage(result.error ?? "Could not save");
      } else {
        setMessage("Saved");
      }
    });
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label>
          Channel{" "}
          <select className="rounded-md border border-separator bg-background px-2 py-1"
            value={channel} onChange={e => setChannel(e.target.value as keyof typeof initialMuted)}>
            <option value="inbox">Inbox</option>
            <option value="email">Email</option>
            <option value="browser">Desktop alerts</option>
          </select>
        </label>
        {channel === "browser" && supported && (
          <button className="rounded-md border border-separator px-2 py-1" type="button"
            onClick={() => void toggleDevice()}>
            {enabled ? "Turn off on this device" : "Enable on this device"}
          </button>
        )}
      </div>
      {channel === "browser" && <p className="text-xs text-muted">Desktop alerts arrive while Verk is open.</p>}
      <div className="divide-y divide-separator/70 rounded-lg border border-separator bg-surface/40">
        {NOTIFICATION_TYPES.map((type) => {
          const on = !channels[channel].includes(type.id);

          return (
            <div
              key={type.id}
              className="flex items-center justify-between gap-4 px-4 py-3.5"
            >
              <div className="min-w-0">
                <span className="block text-[13px] font-medium text-foreground">
                  {type.label}
                </span>
                <span className="mt-0.5 block text-[12px] text-muted">
                  {type.hint}
                </span>
              </div>
              <Switch
                aria-label={type.label}
                className="shrink-0"
                isDisabled={pending}
                isSelected={on}
                onChange={(checked) => toggle(type.id, checked)}
              >
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
              </Switch>
            </div>
          );
        })}
      </div>
      <p aria-live="polite" className="h-4 pt-1 text-[12px] text-muted">
        {pending ? "Saving…" : message}
      </p>
    </div>
  );
}
