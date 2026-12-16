import NextLink from "next/link";

import { OfflineRetry } from "@/components/offline-retry";
import { VerkIcon } from "@/components/verk-logo";

export const metadata = {
  title: "Offline",
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-16 verk-grain">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 verk-grid [mask-image:radial-gradient(ellipse_75%_65%_at_50%_40%,black,transparent)]"
      />
      <div className="relative z-10 w-full max-w-[420px] rounded-xl border border-separator bg-overlay p-6 text-center shadow-xl sm:p-8">
        <div className="mx-auto flex justify-center">
          <VerkIcon glow={false} size={44} />
        </div>
        <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-foreground">
          You&apos;re offline
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          This page isn&apos;t cached yet. Reconnect, or open a board
          you&apos;ve already visited — cached issues stay available offline.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <NextLink
            className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-foreground transition-opacity hover:opacity-95"
            href="/t"
          >
            Go to teams
          </NextLink>
          <OfflineRetry />
        </div>
      </div>
    </main>
  );
}
