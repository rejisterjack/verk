import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy",
  description: "How self-hosted Verk handles your data.",
};

export default function PrivacyPage() {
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
            Privacy
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-muted">
            Verk is self-hosted software. You operate the instance, the
            database, and the domain. This page describes what the application
            stores so you can publish it for your users.
          </p>
        </header>

        <div className="mt-12 space-y-8 rounded-xl border border-separator bg-overlay p-6 shadow-xs sm:p-8">
          <section className="space-y-3">
            <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
              What we store
            </h2>
            <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted">
              <li>
                Account email, display name, password hash (if you use password
                sign-in), and OAuth identifiers from providers you enable.
              </li>
              <li>
                Team membership, issues, comments, attachments metadata, and
                activity your team creates inside Verk.
              </li>
              <li>
                Optional audit log entries and notification preferences you
                configure.
              </li>
            </ul>
          </section>

          <section className="space-y-3 border-t border-separator/70 pt-6">
            <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
              What we do not sell
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              Verk has no built-in billing and no advertising network. The
              open-source app does not phone home. If you enable Microsoft
              Clarity on your production host, session analytics go to Microsoft
              under your own project id.
            </p>
          </section>

          <section className="space-y-3 border-t border-separator/70 pt-6">
            <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
              Your responsibilities
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              Back up your Neon database, rotate secrets, and define retention
              for your organization. Account export and erasure are available in{" "}
              <strong className="font-semibold text-foreground">
                Account → Your data
              </strong>{" "}
              for signed-in users.
            </p>
          </section>

          <section className="space-y-3 border-t border-separator/70 pt-6">
            <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
              Contact
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              Questions about a specific Verk deployment should go to the
              operator of that instance, not the Verk authors.
            </p>
          </section>
        </div>
      </article>
    </div>
  );
}
