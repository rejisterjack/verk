"use client";

import { Button, Link } from "@heroui/react";
import { useState } from "react";
import {
  ArrowRightIcon,
  CheckIcon,
  ClipboardDocumentIcon,
  BoltIcon,
  CloudIcon,
  CubeTransparentIcon,
} from "@heroicons/react/24/outline";

import { siteConfig } from "@/config/site";

export function DeployWalkthrough() {
  const [copied, setCopied] = useState(false);
  const sampleConnectionString =
    'DATABASE_URL="postgresql://neondb_owner:npg_x@ep-sparkling-wave.neon.tech/verk?sslmode=require"';

  const handleCopy = () => {
    navigator.clipboard.writeText(sampleConnectionString);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const steps = [
    {
      step: "01",
      badge: "Database",
      icon: CloudIcon,
      title: "Provision Serverless Neon",
      description:
        "Create a Neon database. Copy the pooled connection as DATABASE_URL and the direct connection as DIRECT_URL.",
      callout: (
        <div className="mt-5 flex items-center justify-between gap-2 rounded-md border border-separator bg-surface px-3 py-1.5 text-xs font-mono">
          <span className="truncate text-muted" title={sampleConnectionString}>
            postgres://neon.tech/verk
          </span>
          <Button
            className="h-7 shrink-0 items-center gap-1 px-2.5 text-xs text-accent hover:bg-default"
            size="sm"
            variant="ghost"
            onPress={handleCopy}
          >
            {copied ? (
              <>
                <CheckIcon className="h-3.5 w-3.5 text-success" />
                <span className="text-success">Copied</span>
              </>
            ) : (
              <>
                <ClipboardDocumentIcon className="h-3.5 w-3.5" />
                <span>Copy</span>
              </>
            )}
          </Button>
        </div>
      ),
    },
    {
      step: "02",
      badge: "Hosting",
      icon: BoltIcon,
      title: "1-Click Deploy to Vercel",
      description:
        "Open the Vercel deploy template. Add both database URLs, a generated AUTH_SECRET, and your app’s HTTPS origin as AUTH_URL.",
      callout: (
        <div className="mt-5">
          <Link
            className="inline-flex h-10 items-center gap-2 rounded-md border border-separator bg-surface px-4 text-xs font-semibold text-foreground transition-colors hover:border-foreground/30 hover:bg-default"
            href={siteConfig.links.deploy}
            rel="noopener noreferrer"
            target="_blank"
          >
            <svg className="h-3.5 w-3.5 fill-current" viewBox="0 0 24 24">
              <path d="M12 1L24 22H0L12 1Z" />
            </svg>
            <span>Deploy to Vercel Template</span>
            <ArrowRightIcon className="h-3 w-3" />
          </Link>
        </div>
      ),
    },
    {
      step: "03",
      badge: "Onboarding",
      icon: CubeTransparentIcon,
      title: "Create your first board",
      description:
        "After migrations and deployment complete, register, create a team, and add an issue. The database starts empty. Copy invite links or configure Resend for email.",
      callout: (
        <div className="mt-5 flex h-10 items-center gap-2 rounded-md border border-success/30 bg-success-soft px-3 text-xs font-mono text-success-soft-foreground">
          <CheckIcon className="h-4 w-4 shrink-0" />
          <span>No demo account or seeded data</span>
        </div>
      ),
    },
  ];

  return (
    <section className="border-t border-separator bg-background py-24">
      <div className="mx-auto max-w-6xl px-6">
        {/* Header */}
        <div className="mx-auto max-w-2xl text-center">
          <p className="font-mono text-xs uppercase tracking-widest text-accent font-semibold">
            Zero DevOps Headache
          </p>
          <h2 className="mt-3 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
            From a fresh database to your first board
          </h2>
          <p className="mt-3 text-base leading-relaxed text-muted sm:text-lg">
            The Vercel template needs four settings and no Docker or VPS.
            Hosting eligibility and charges depend on your provider plans.
          </p>
        </div>

        {/* 3 Step Flow */}
        <div className="mt-14 grid gap-6 md:grid-cols-3">
          {steps.map((item) => {
            const Icon = item.icon;

            return (
              <div
                key={item.step}
                className="relative flex min-w-0 flex-col justify-between rounded-lg border border-separator bg-overlay p-7 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-md"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent-soft text-accent-soft-foreground ring-1 ring-accent/25">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="rounded-full border border-separator bg-surface px-2.5 py-0.5 font-mono text-[11px] font-semibold text-muted">
                      {item.badge}
                    </span>
                  </div>

                  <h3 className="mt-5 font-display text-xl font-semibold tracking-[-0.02em] text-foreground">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">
                    {item.description}
                  </p>
                </div>

                {item.callout}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}