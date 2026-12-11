"use client";

import { usePathname } from "next/navigation";

import { RouteError } from "@/components/ui/route-error";

/**
 * Catches a failed view inside a team. It sits under the team layout, so the
 * sidebar and the rest of the workspace stay on screen and usable; before this
 * every failure fell through to the root boundary and the whole app went away.
 */
export default function TeamErrorBoundary({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  // The boundary gets no route params; the team is the second path segment.
  const teamSlug = usePathname().split("/")[2];

  return (
    <RouteError
      inset
      backHref={teamSlug ? `/t/${encodeURIComponent(teamSlug)}/inbox` : "/t"}
      backLabel="Go to inbox"
      error={error}
      retry={retry}
    />
  );
}
