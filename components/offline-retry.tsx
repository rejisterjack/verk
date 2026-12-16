"use client";

/** The offline fallback is a server component; retrying means reloading it. */
export function OfflineRetry() {
  return (
    <button
      className="inline-flex h-10 items-center rounded-md border border-separator bg-surface px-4 text-sm font-medium text-foreground transition-colors hover:bg-default"
      type="button"
      onClick={() => window.location.reload()}
    >
      Retry
    </button>
  );
}
