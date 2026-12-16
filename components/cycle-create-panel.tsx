"use client";

import { PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useState } from "react";

import { CreateCycleForm } from "@/components/cycle-forms";

export function CycleScopeHeader({
  teamSlug,
  scope,
  counts,
  showCreateToggle,
  defaultOpen = false,
  createLabel = "New cycle",
  createAction,
}: {
  teamSlug: string;
  scope: "all" | "current" | "upcoming";
  counts: { all: number; current: number; upcoming: number };
  showCreateToggle: boolean;
  defaultOpen?: boolean;
  createLabel?: string;
  createAction: (formData: FormData) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(defaultOpen);

  const tabs: {
    key: "all" | "current" | "upcoming";
    label: string;
    href: string;
    count: number;
  }[] = [
    {
      key: "all",
      label: "All cycles",
      href: `/t/${teamSlug}/cycles`,
      count: counts.all,
    },
    {
      key: "current",
      label: "Current",
      href: `/t/${teamSlug}/cycles?scope=current`,
      count: counts.current,
    },
    {
      key: "upcoming",
      label: "Upcoming",
      href: `/t/${teamSlug}/cycles?scope=upcoming`,
      count: counts.upcoming,
    },
  ];

  return (
    <div className="shrink-0 border-b border-separator bg-background/95 backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <nav
          aria-label="Cycle views"
          className="flex flex-wrap items-center gap-1"
        >
          {tabs.map((tab) => {
            const active = scope === tab.key;

            return (
              <NextLink
                key={tab.key}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors",
                  active
                    ? "bg-accent-soft text-accent-soft-foreground"
                    : "text-muted hover:bg-default hover:text-foreground",
                )}
                href={tab.href}
              >
                <span>{tab.label}</span>
                <span
                  className={clsx(
                    "rounded-full px-1.5 py-px text-[11px] tabular-nums",
                    active
                      ? "bg-accent-soft text-accent-soft-foreground"
                      : "bg-surface text-muted",
                  )}
                >
                  {tab.count}
                </span>
              </NextLink>
            );
          })}
        </nav>

        {showCreateToggle ? (
          <Button
            className="h-7 text-[12px]"
            size="sm"
            variant={open ? "secondary" : "primary"}
            onPress={() => setOpen((v) => !v)}
          >
            {open ? (
              <>
                <XMarkIcon className="mr-1 size-3.5" />
                <span>Hide form</span>
              </>
            ) : (
              <>
                <PlusIcon className="mr-1 size-3.5" />
                <span>{createLabel}</span>
              </>
            )}
          </Button>
        ) : null}
      </div>

      {open && showCreateToggle ? (
        <div className="border-t border-separator/70 bg-surface/40 px-4 py-3.5">
          <div className="mx-auto max-w-6xl rounded-xl border border-separator bg-overlay p-4 shadow-sm">
            <h2 className="mb-2.5 text-[13px] font-semibold text-foreground">
              {createLabel}
            </h2>
            <CreateCycleForm action={createAction} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
