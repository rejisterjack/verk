"use client";

import { RouteError } from "@/components/ui/route-error";

/** For errors in the root layout itself, so it brings its own html and body. */
export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col items-center justify-center bg-background p-6 font-sans text-foreground">
        <RouteError
          backHref="/"
          backLabel="Go to home"
          error={error}
          retry={retry}
          retryLabel="Reload application"
        />
      </body>
    </html>
  );
}
