"use client";

import { Switch } from "@heroui/react";
import { useState, useTransition } from "react";

import { saveNotificationPrefsAction } from "@/lib/actions/notifications";
import {
  NOTIFICATION_TYPES,
  type NotificationTypeId,
} from "@/lib/notification-prefs";

/** Linear-style notification preference rows: label + hint left, switch right. */
export function NotificationSettings({
  teamSlug,
  initialMuted,
}: {
  teamSlug: string;
  initialMuted: NotificationTypeId[];
}) {
  const [muted, setMuted] = useState<Set<string>>(new Set(initialMuted));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle(id: string, on: boolean) {
    const next = new Set(muted);

    if (on) next.delete(id);
    else next.add(id);
    const previous = muted;

    setMuted(next);
    setMessage(null);
    startTransition(async () => {
      const result = await saveNotificationPrefsAction(teamSlug, [...next]);

      if ("error" in result) {
        setMuted(previous);
        setMessage(result.error ?? "Could not save");
      } else {
        setMessage("Saved");
      }
    });
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="divide-y divide-separator/70 rounded-lg border border-separator bg-surface/40">
        {NOTIFICATION_TYPES.map((type) => {
          const on = !muted.has(type.id);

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
