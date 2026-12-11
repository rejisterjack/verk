"use client";

import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";

import { Button, Spinner, cn } from "@heroui/react";

import { describeError } from "@/lib/api-fetch";

/**
 * The app's loading, failure and empty states, in one place.
 *
 * Each one says what is happening in words, not only in a spinner, and is
 * announced to screen readers: loading and paused blocks are polite status
 * regions, a failure is an alert.
 */

/** Inline "working" state. Pass `rows` for a list-shaped skeleton. */
export function LoadingBlock({
  label = "Loading",
  rows,
  className,
}: {
  label?: string;
  rows?: number;
  className?: string;
}) {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className={cn("flex flex-col gap-2", className)}
      role="status"
    >
      <span className="sr-only">{label}…</span>
      {rows ? (
        Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            aria-hidden
            className="h-9 w-full animate-pulse rounded-md bg-default/50"
          />
        ))
      ) : (
        <p
          aria-hidden
          className="inline-flex items-center gap-2 text-[12px] text-muted"
        >
          <Spinner color="current" size="sm" />
          <span>{label}…</span>
        </p>
      )}
    </div>
  );
}

/** A failure with its reason, and the way forward when there is one. */
export function ErrorBlock({
  error,
  title = "Couldn't load this",
  description,
  onRetry,
  retryLabel = "Try again",
  className,
}: {
  error?: unknown;
  title?: string;
  description?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  const detail =
    description ?? (error === undefined ? undefined : describeError(error));

  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-lg border border-separator bg-surface px-4 py-3",
        className,
      )}
      role="alert"
    >
      <p className="text-sm font-medium text-danger">{title}</p>
      {detail ? (
        <p className="text-[12px] leading-relaxed text-muted">{detail}</p>
      ) : null}
      {onRetry ? (
        <div>
          <Button
            className="h-7 px-2 text-[12px]"
            size="sm"
            variant="ghost"
            onPress={onRetry}
          >
            {retryLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

type QueryViewProps<T> = {
  query: UseQueryResult<T>;
  /** True when a successful response has nothing to show. */
  isEmpty?: (data: T) => boolean;
  /** Shown until the first response arrives. Pass `rows` for a list skeleton. */
  loading?: { label?: string; rows?: number };
  empty?: ReactNode;
  errorTitle?: string;
  children: (data: T) => ReactNode;
};

/**
 * Renders every state of a TanStack query around its content:
 *
 * - paused (offline): says it is waiting for a connection
 * - pending: a loading block
 * - error with no data: a failure block with a retry
 * - error after an earlier success: keeps the old data and says it is stale
 * - empty: the empty state
 * - success: the content
 *
 * Background refreshes don't unmount the content; the app-wide activity bar
 * (`ConnectionStatus`) is what shows a refresh in flight.
 */
export function QueryView<T>({
  query,
  isEmpty,
  loading,
  empty,
  errorTitle,
  children,
}: QueryViewProps<T>) {
  // Offline with nothing loaded yet: say so. Offline with data on screen keeps
  // the data (the app-wide offline banner already explains why it may be stale).
  if (query.isPaused && query.data === undefined) {
    return (
      <div
        className="inline-flex items-center gap-2 text-[12px] text-muted"
        role="status"
      >
        <Spinner aria-hidden color="current" size="sm" />
        <span>
          {loading?.label ?? "Loading"} — you&apos;re offline, so this waits for
          a connection.
        </span>
      </div>
    );
  }

  if (query.isPending) {
    return (
      <LoadingBlock label={loading?.label ?? "Loading"} rows={loading?.rows} />
    );
  }

  if (query.isError) {
    if (query.data !== undefined) {
      return (
        <>
          {children(query.data)}
          <p className="mt-2 text-[12px] text-muted" role="status">
            Couldn&apos;t refresh — showing the previous results.{" "}
            <button
              className="font-medium text-accent underline-offset-2 hover:underline"
              type="button"
              onClick={() => void query.refetch()}
            >
              Try again
            </button>
          </p>
        </>
      );
    }

    return (
      <ErrorBlock
        error={query.error}
        title={errorTitle ?? "Couldn't load this"}
        onRetry={() => void query.refetch()}
      />
    );
  }

  // Only a success reaches this point; the check narrows the data to a value.
  if (!query.isSuccess) return null;

  const data = query.data;

  if (isEmpty?.(data))
    return (
      <>{empty ?? <p className="text-sm text-muted">Nothing here yet.</p>}</>
    );

  return <>{children(data)}</>;
}
