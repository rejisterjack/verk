/**
 * Loading state for route segments (`loading.tsx`). Detail pages (issue,
 * project, cycle) render server-side; without a boundary a click on a row gives
 * no feedback until that render finishes, which on a cold database is seconds.
 */
export function RouteLoading({ label = "Loading" }: { label?: string }) {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="flex flex-1 flex-col gap-4 p-4 lg:p-6"
      role="status"
    >
      <span className="sr-only">{label}…</span>
      <div
        aria-hidden
        className="h-4 w-24 animate-pulse rounded-md bg-default/60"
      />
      <div
        aria-hidden
        className="h-7 w-2/3 max-w-xl animate-pulse rounded-md bg-default/60"
      />
      <div
        aria-hidden
        className="h-24 w-full max-w-3xl animate-pulse rounded-lg bg-default/40"
      />
      <div
        aria-hidden
        className="h-4 w-1/3 max-w-md animate-pulse rounded-md bg-default/60"
      />
    </div>
  );
}
