"use client";

import * as Sentry from "@sentry/nextjs";
import { Button } from "@heroui/react";
import { useEffect } from "react";
import NextLink from "next/link";

/**
 * Fallback for Next's `error.tsx` files. `retry` re-fetches and re-renders the
 * segment that failed; the link is the way out when retrying doesn't help.
 *
 * `inset` fits inside the workspace shell (navigation stays usable); otherwise
 * the fallback is the whole screen. The error itself is never rendered — its
 * text can carry framework internals and file paths — only the digest goes on
 * screen so a user can quote it against the logs; full details go to Sentry.
 */
export function RouteError({
  error,
  retry,
  backHref,
  backLabel = "Go to teams",
  retryLabel = "Try again",
  inset = false,
}: {
  error: unknown;
  retry: () => void;
  backHref: string;
  backLabel?: string;
  retryLabel?: string;
  inset?: boolean;
}) {
  const digest =
    error instanceof Error &&
    "digest" in error &&
    typeof error.digest === "string"
      ? error.digest
      : undefined;

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <div
      className={
        inset
          ? "flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
          : "relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-16"
      }
      role="alert"
    >
      {!inset ? (
        <p className="font-display text-4xl font-bold tracking-tight text-accent">
          Verk
        </p>
      ) : null}
      <div className="mt-2 w-full max-w-md">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">
          {inset ? "This view couldn't load" : "Something went wrong"}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          {inset
            ? "The rest of your workspace still works."
            : "An unexpected error occurred while loading this view."}
          {digest ? (
            <span className="text-foreground"> Error ID: {digest}.</span>
          ) : null}
        </p>
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Button type="button" onPress={() => retry()}>
          {retryLabel}
        </Button>
        <NextLink
          className="rounded-md border border-separator bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-default"
          href={backHref}
        >
          {backLabel}
        </NextLink>
      </div>
    </div>
  );
}
