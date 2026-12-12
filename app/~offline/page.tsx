import NextLink from "next/link";

export const metadata = {
  title: "Offline",
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return (
    <main className="verk-grain verk-grid relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-16">
      <div className="relative z-10 max-w-md text-center">
        <p className="font-display text-4xl font-bold tracking-tight text-accent">
          Verk
        </p>
        <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-foreground">
          You&apos;re offline
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          This page isn&apos;t cached yet. Reconnect, or open a board
          you&apos;ve already visited — cached issues stay available offline.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <NextLink
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground"
            href="/t"
          >
            Go to teams
          </NextLink>
          <NextLink
            className="rounded-md border border-separator bg-background px-4 py-2 text-sm"
            href="/t"
          >
            Retry
          </NextLink>
        </div>
      </div>
    </main>
  );
}
