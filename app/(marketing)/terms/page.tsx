import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms",
  description: "Terms of use for self-hosted Verk.",
};

export default function TermsPage() {
  return (
    <div className="relative flex-1 overflow-hidden verk-grain">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[360px] verk-grid [mask-image:radial-gradient(ellipse_75%_85%_at_50%_0%,black,transparent)]"
      />
      <article className="relative z-10 mx-auto max-w-3xl px-6 py-20">
        <header className="text-center">
          <p className="font-mono text-xs font-semibold uppercase tracking-widest text-accent">
            Legal
          </p>
          <h1 className="mt-3 font-display text-4xl font-semibold tracking-[-0.035em] text-foreground sm:text-5xl">
            Terms of use
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-muted">
            Verk is open-source project management software (MIT license). When
            you run your own instance, these terms apply between you and your
            users.
          </p>
        </header>

        <div className="mt-12 space-y-8 rounded-xl border border-separator bg-overlay p-6 shadow-xs sm:p-8">
          <section className="space-y-3">
            <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
              Self-hosted service
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              You provide the hosting, database, authentication providers, and
              support. Verk is provided as-is without warranty. You are
              responsible for complying with laws that apply to your team and
              your data.
            </p>
          </section>

          <section className="space-y-3 border-t border-separator/70 pt-6">
            <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
              Acceptable use
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              Users must not attempt to bypass access controls, scrape other
              people&apos;s private issues, or upload malware. Rate limits and
              role checks enforce team boundaries in the application.
            </p>
          </section>

          <section className="space-y-3 border-t border-separator/70 pt-6">
            <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
              Availability
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              Uptime and backups are your responsibility. Free Neon and Vercel
              tiers may sleep or impose usage limits documented by those
              vendors.
            </p>
          </section>

          <section className="space-y-3 border-t border-separator/70 pt-6">
            <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
              Changes
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              You may update these terms on your instance at any time. The Verk
              project may change the software in new releases; review release
              notes before upgrading.
            </p>
          </section>
        </div>
      </article>
    </div>
  );
}
