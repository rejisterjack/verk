"use client";

import type { ErrorInfo } from "next/error";

import { catchError } from "next/error";
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

import { ErrorBlock } from "@/components/ui/states";

type SectionProps = {
  /** Name of the section, used in the failure message ("Activity couldn't be shown"). */
  title: string;
  children?: React.ReactNode;
};

function SectionFallback({ title }: SectionProps, { error, retry }: ErrorInfo) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <ErrorBlock
      error={error}
      title={`${title} couldn't be shown`}
      onRetry={retry}
    />
  );
}

/**
 * Keeps one section's failure from taking its whole page down. This is Next's
 * own boundary (`catchError`), so `retry` re-fetches the section and redirects
 * and not-founds pass through instead of being mistaken for failures.
 */
export const SectionBoundary = catchError(SectionFallback);
