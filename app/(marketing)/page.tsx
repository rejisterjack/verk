import { ArrowRightIcon, StarIcon } from "@heroicons/react/24/outline";
import NextLink from "next/link";

import { siteConfig } from "@/config/site";
import { VerkIcon } from "@/components/verk-logo";
import { HeroShowcase } from "@/components/landing/hero-showcase";
import { ComparisonMatrix } from "@/components/landing/comparison-matrix";
import { DeployWalkthrough } from "@/components/landing/deploy-walkthrough";
import { McpShowcase } from "@/components/landing/mcp-showcase";
import { FeatureTabs } from "@/components/landing/feature-tabs";
import { TradeoffsCard } from "@/components/landing/tradeoffs-card";

export default function HomePage() {
  return (
    <div className="relative overflow-hidden">
      {/* 1. HERO SECTION */}
      <section className="relative overflow-hidden pt-14 pb-20 verk-grain">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 verk-grid [mask-image:radial-gradient(ellipse_80%_70%_at_50%_20%,black,transparent)]"
        />
        <div className="relative z-20 mx-auto max-w-6xl px-6 text-center">
          {/* Eyebrow Badge */}
          <div className="animate-verk-rise inline-flex max-w-full flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-full border border-separator bg-overlay/90 px-3.5 py-1 text-xs font-medium text-foreground backdrop-blur-md shadow-xs">
            <VerkIcon glow={false} size={15} />
            <span>Next.js 16 + Neon Serverless Postgres</span>
            <span className="hidden text-muted sm:inline">|</span>
            <a
              className="hidden min-h-6 items-center gap-1 font-mono text-[11px] text-accent hover:underline sm:inline-flex"
              href={siteConfig.links.github}
              rel="noopener noreferrer"
              target="_blank"
            >
              <StarIcon className="h-3 w-3" />
              <span>Open Source on GitHub</span>
            </a>
          </div>

          {/* Primary Headline */}
          <h1 className="animate-verk-rise-delay-1 mx-auto mt-6 max-w-4xl font-display text-4xl font-semibold tracking-[-0.035em] text-foreground sm:text-6xl md:text-[4.25rem] md:leading-[1.08]">
            Linear UX. Vercel deploy.
            <br />
            Neon database. <span className="text-accent">Free forever.</span>
          </h1>

          {/* Subheading */}
          <p className="animate-verk-rise-delay-2 mx-auto mt-6 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
            A minimal, keyboard-driven project management tracker you can ship
            in under five minutes. No Docker, no VPS maintenance, and native
            Model Context Protocol (MCP) built in for AI coding agents.
          </p>

          {/* Action CTAs */}
          <div className="animate-verk-rise-delay-3 mt-8 flex flex-wrap items-center justify-center gap-3.5">
            <a
              className="inline-flex h-11 items-center gap-2 rounded-md bg-accent px-6 text-sm font-semibold text-accent-foreground shadow-md transition-all hover:opacity-95 hover:shadow-lg"
              href={siteConfig.links.deploy}
              rel="noopener noreferrer"
              target="_blank"
            >
              <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                <path d="M12 1L24 22H0L12 1Z" />
              </svg>
              Deploy to Vercel
              <ArrowRightIcon className="h-4 w-4" />
            </a>

            <NextLink
              className="inline-flex h-11 items-center gap-2 rounded-md border border-separator bg-overlay/90 px-5 text-sm font-medium text-foreground shadow-xs transition-colors hover:border-foreground/30 hover:bg-overlay"
              href="/docs"
            >
              Self-Host Docs
            </NextLink>
          </div>

          {/* High-Fidelity Product Window Showcase */}
          <HeroShowcase />
        </div>
      </section>

      {/* 2. THE THIRD PATH / COMPARISON MATRIX */}
      <ComparisonMatrix />

      {/* 3. ZERO-DEVOPS DEPLOY STORY */}
      <DeployWalkthrough />

      {/* 4. THE AGENTIC MCP DIFFERENTIATOR */}
      <McpShowcase />

      {/* 5. THE 80% LINEAR CORE EXPERIENCE */}
      <FeatureTabs />

      {/* 6. ARCHITECTURAL GUARANTEES & TRADEOFFS */}
      <TradeoffsCard />

      {/* 7. HIGH-CONVERTING CLOSING CTA */}
      <section className="relative overflow-hidden border-t border-separator bg-background py-24">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-[radial-gradient(ellipse_65%_75%_at_50%_100%,var(--canvas-glow),transparent_72%)]"
        />

        <div className="relative mx-auto max-w-4xl px-6 text-center">
          <div className="mx-auto mb-5 inline-flex items-center justify-center">
            <VerkIcon size={36} />
          </div>
          <p className="font-mono text-xs font-semibold uppercase tracking-widest text-accent">
            Ready in 300 Seconds
          </p>
          <h2 className="mt-4 font-display text-3xl font-semibold tracking-[-0.035em] text-foreground sm:text-5xl md:leading-[1.1]">
            Ship your private tracker tonight
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
            Open source under MIT. Runs free on Vercel Hobby and Neon serverless
            tiers. Built for the modern stack you already love.
          </p>

          <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
            <a
              className="inline-flex h-12 items-center gap-2 rounded-md bg-accent px-7 text-sm font-semibold text-accent-foreground shadow-md transition-all hover:opacity-95 hover:shadow-lg"
              href={siteConfig.links.deploy}
              rel="noopener noreferrer"
              target="_blank"
            >
              <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                <path d="M12 1L24 22H0L12 1Z" />
              </svg>
              Deploy to Vercel Free
              <ArrowRightIcon className="h-4 w-4" />
            </a>

            <a
              className="inline-flex h-12 items-center gap-2 rounded-md border border-separator bg-overlay/90 px-7 text-sm font-medium text-foreground shadow-xs transition-colors hover:border-foreground/30 hover:bg-overlay"
              href={siteConfig.links.github}
              rel="noopener noreferrer"
              target="_blank"
            >
              View on GitHub
            </a>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs font-mono text-muted">
            <span className="whitespace-nowrap">✓ No credit card required</span>
            <span className="whitespace-nowrap">✓ Serverless Postgres</span>
            <span className="whitespace-nowrap">
              ✓ MCP for Claude &amp; Cursor
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
