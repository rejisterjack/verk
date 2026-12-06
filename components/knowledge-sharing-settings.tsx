"use client";

import { useEffect, useState } from "react";

/** Admin card for workspace sharing: on/off plus the maximum link lifetime. */
export function KnowledgeSharingSettings({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const base = `/api/workspaces/${workspaceId}/knowledge/settings`;
  const [enabled, setEnabled] = useState(false);
  const [maxDays, setMaxDays] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    void (async () => {
      const res = await fetch(base);
      const json = (await res.json().catch(() => ({}))) as {
        sharesEnabled?: boolean;
        maxShareDays?: number | null;
        canManage?: boolean;
      };

      setEnabled(json.sharesEnabled ?? false);
      setMaxDays(json.maxShareDays == null ? "" : String(json.maxShareDays));
      setCanManage(json.canManage ?? false);
    })();
  }, [base]);

  async function save(next: {
    sharesEnabled?: boolean;
    maxShareDays?: number | null;
  }) {
    setMessage("");
    const res = await fetch(base, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(next),
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      sharesEnabled?: boolean;
      maxShareDays?: number | null;
    };

    if (!res.ok) {
      setMessage(json.error ?? "Could not update settings");

      return;
    }
    setEnabled(json.sharesEnabled ?? enabled);
    setMaxDays(json.maxShareDays == null ? "" : String(json.maxShareDays));
  }

  if (!canManage) return null;

  return (
    <section className="space-y-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
      <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
        Public sharing
      </h2>
      <label className="flex items-center gap-2 text-[12px] text-foreground">
        <input
          checked={enabled}
          className="accent-accent"
          type="checkbox"
          onChange={(event) =>
            void save({ sharesEnabled: event.target.checked })
          }
        />
        Allow external share links
      </label>
      <div className="flex items-center gap-2 text-[12px]">
        <label className="text-muted" htmlFor="max-share-days">
          Links expire within (days)
        </label>
        <input
          aria-label="Maximum share link lifetime in days"
          className="h-8 w-20 rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
          id="max-share-days"
          min="1"
          placeholder="Unlimited"
          type="number"
          value={maxDays}
          onBlur={() =>
            void save({
              maxShareDays: maxDays ? Number(maxDays) : null,
            })
          }
          onChange={(event) => setMaxDays(event.target.value)}
        />
      </div>
      {message ? (
        <p className="text-[12px] text-danger" role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}
