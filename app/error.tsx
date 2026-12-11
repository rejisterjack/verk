"use client";

import { RouteError } from "@/components/ui/route-error";

/**
 * Catches what no route-level boundary caught. `retry` re-fetches and
 * re-renders the failed segment; this Next version also passes `reset`, which
 * re-renders without re-fetching and so can just fail the same way again.
 */
export default function ErrorBoundary({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return <RouteError backHref="/t" error={error} retry={retry} />;
}
