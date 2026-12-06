"use client";

import { Button } from "@heroui/react";
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import NextLink from "next/link";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
    // eslint-disable-next-line no-console
    console.error("Application error:", error);
  }, [error]);

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-16">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-background"
      />
      <div className="relative z-10 max-w-md text-center">
        <p className="font-display text-4xl font-bold tracking-tight text-accent">
          Verk
        </p>
        <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-foreground">
          Something went wrong
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          An unexpected error occurred while loading this view.
          {error.digest ? (
            <span className="mt-1 block text-xs opacity-70">
              Error ID: {error.digest}
            </span>
          ) : null}
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Button type="button" onPress={() => reset()}>
            Try again
          </Button>
          <NextLink
            className="rounded-md border border-separator bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-default"
            href="/t"
          >
            Go to teams
          </NextLink>
        </div>
      </div>
    </main>
  );
}
