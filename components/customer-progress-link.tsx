"use client";
import { useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
export function CustomerProgressLink({
  endpoint,
  initialExpiry,
}: {
  endpoint: string;
  initialExpiry: string | null;
}) {
  const [expiry, setExpiry] = useState(initialExpiry);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function change(days: number | null) {
    setBusy(true);
    setMessage("");
    setUrl("");
    try {
      const result = await apiFetch<{
        path: string | null;
        expiresAt: string | null;
      }>(endpoint, { method: "POST", json: { days } });
      setExpiry(result.expiresAt);
      setUrl(
        result.path ? new URL(result.path, window.location.origin).href : "",
      );
      setMessage(
        result.path
          ? "Copy this link now. Anyone with it can read all published updates for this request."
          : "Link revoked.",
      );
    } catch {
      setMessage("Could not change sharing. Refresh and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2 rounded-lg border border-separator p-3 text-xs">
      <p>{expiry ? "Link expiry " + expiry.slice(0, 10) : "No shared link"}</p>
      <div className="flex gap-4">
        <button
          type="button"
          className="text-accent hover:underline"
          disabled={busy}
          onClick={() => change(30)}
        >
          {expiry ? "Replace link" : "Create link"} for 30 days
        </button>
        {expiry && (
          <button
            type="button"
            className="text-danger hover:underline"
            disabled={busy}
            onClick={() => change(null)}
          >
            Revoke link
          </button>
        )}
      </div>
      <p aria-live="polite">{message}</p>
      {url && (
        <input
          className="w-full rounded-md border border-separator bg-background p-2"
          aria-label="Customer progress link"
          value={url}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </section>
  );
}
