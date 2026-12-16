"use client";

/** The offline fallback is a server component; retrying means reloading it. */
export function OfflineRetry() {
  return (
    <button
      className="rounded-md border border-separator bg-background px-4 py-2 text-sm text-foreground transition-colors hover:bg-default"
      onClick={() => window.location.reload()}
      type="button"
    >
      Retry
    </button>
  );
}