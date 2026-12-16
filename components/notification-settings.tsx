"use client";

import { Checkbox, Label } from "@heroui/react";
import { useState, useTransition } from "react";

import { saveNotificationPrefsAction } from "@/lib/actions/notifications";
import {
  NOTIFICATION_TYPES,
  type NotificationTypeId,
} from "@/lib/notification-prefs";

/** One switch per notification type; turning one off mutes it for you on every team. */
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
      <div className="divide-y divide-separator rounded-xl border border-separator bg-overlay shadow-sm">
        {NOTIFICATION_TYPES.map((type) => {
          const on = !muted.has(type.id);

          return (
            <div key={type.id} className="px-4 py-3">
              <Checkbox
                isDisabled={pending}
                isSelected={on}
                onChange={(checked) => toggle(type.id, checked)}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <Label>
                    <span className="font-medium text-foreground">
                      {type.label}
                    </span>
                    <span className="block text-[12px] text-muted">
                      {type.hint}
                    </span>
                  </Label>
                </Checkbox.Content>
              </Checkbox>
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
