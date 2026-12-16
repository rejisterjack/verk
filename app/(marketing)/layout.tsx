import { MarketingNavbar } from "@/components/marketing-navbar";
import { VerkLogo } from "@/components/verk-logo";
import { siteConfig } from "@/config/site";
import { isPrivateHost } from "@/lib/auth-allowlist";

export default function MarketingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative flex min-h-screen flex-col">
      <MarketingNavbar privateHost={isPrivateHost()} />
      <main className="flex-grow">{children}</main>
      <footer className="border-t border-separator bg-surface/60 dark:bg-surface/40">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 px-6 py-10 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <VerkLogo size={24} />
            <p className="mt-2 max-w-sm text-sm text-muted">
              Linear UX. Vercel deploy. Neon database. Free forever.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-muted">
            <a
              className="inline-flex min-h-7 items-center hover:text-foreground transition-colors"
              href={siteConfig.links.github}
              rel="noopener noreferrer"
              target="_blank"
            >
              GitHub
            </a>
            <a
              className="inline-flex min-h-7 items-center hover:text-foreground transition-colors"
              href="/about"
            >
              About
            </a>
            <a
              className="inline-flex min-h-7 items-center hover:text-foreground transition-colors"
              href="/docs"
            >
              Docs
            </a>
            <a
              className="inline-flex min-h-7 items-center hover:text-foreground transition-colors"
              href="/privacy"
            >
              Privacy
            </a>
            <a
              className="inline-flex min-h-7 items-center hover:text-foreground transition-colors"
              href="/terms"
            >
              Terms
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
