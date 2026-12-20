"use client";

import type { ReactNode } from "react";

import {
  AdjustmentsHorizontalIcon,
  CheckIcon,
  QueueListIcon,
  ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import { Button, Popover, PopoverContent, PopoverDialog } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

/** Segmented List / Board switcher shown at the top of the Display popover (Linear style). */
export function DisplayLayoutSwitch({
  current,
}: {
  current: "list" | "board";
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function hrefFor(mode: "list" | "board") {
    const next = new URLSearchParams(searchParams.toString());

    if (mode === "list") {
      next.delete("layout");
      next.delete("group");
      next.delete("boardSort");
    } else {
      next.set("layout", "board");
    }
    const qs = next.toString();

    return `${pathname}${qs ? `?${qs}` : ""}`;
  }

  return (
    <div
      aria-label="View layout"
      className="grid grid-cols-2 gap-1 rounded-lg bg-surface p-0.5"
      role="group"
    >
      <NextLink
        aria-current={current === "list" ? "page" : undefined}
        className={clsx(
          "flex h-9 items-center justify-center gap-1.5 rounded-md border text-[12px] font-medium transition-colors",
          current === "list"
            ? "border-separator bg-overlay text-foreground shadow-sm"
            : "border-transparent text-muted hover:text-foreground",
        )}
        href={hrefFor("list")}
      >
        <QueueListIcon className="size-3.5" />
        <span>List</span>
      </NextLink>
      <NextLink
        aria-current={current === "board" ? "page" : undefined}
        className={clsx(
          "flex h-9 items-center justify-center gap-1.5 rounded-md border text-[12px] font-medium transition-colors",
          current === "board"
            ? "border-separator bg-overlay text-foreground shadow-sm"
            : "border-transparent text-muted hover:text-foreground",
        )}
        href={hrefFor("board")}
      >
        <ViewColumnsIcon className="size-3.5" />
        <span>Board</span>
      </NextLink>
    </div>
  );
}

/**
 * The pieces of the Display popover, shared by the list's menu and the board's so the two panels
 * read the same: one button, one set of section titles, one choice style. Each menu keeps its
 * own options and where the choice is stored.
 */

export function DisplayPopover({
  ariaLabel,
  active,
  open,
  onOpenChange,
  children,
}: {
  ariaLabel: string;
  /** Something differs from the defaults: the button is tinted. */
  active: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Popover isOpen={open} onOpenChange={onOpenChange}>
      <Button
        aria-label={ariaLabel}
        className={clsx(
          "h-7 gap-1.5 rounded-md px-2.5 text-[12px] font-medium",
          active
            ? "border-accent/40 bg-accent-soft text-accent-soft-foreground"
            : "text-muted hover:text-foreground",
        )}
        size="sm"
        variant="outline"
      >
        <AdjustmentsHorizontalIcon className="size-3.5" />
        <span>Display</span>
      </Button>
      <PopoverContent
        className="w-80 max-w-[calc(100vw-2rem)]"
        placement="bottom end"
      >
        <PopoverDialog className="p-0">
          <div className="flex flex-col gap-3 p-3 text-[12px]">{children}</div>
        </PopoverDialog>
      </PopoverContent>
    </Popover>
  );
}

export function DisplaySection({
  title,
  first = false,
  action,
  children,
}: {
  title: string;
  first?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={first ? undefined : "border-t border-separator/60 pt-2.5"}>
      <div className="mb-1.5 flex items-center justify-between">
        <p className="text-[11px] font-medium text-muted">{title}</p>
        {action}
      </div>
      {children}
    </div>
  );
}

export type DisplayOption = { id: string; label: string };

/** One choice out of a few: a two-column grid with a check on the chosen one. */
export function DisplayChoice({
  options,
  value,
  onSelect,
}: {
  options: DisplayOption[];
  value: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-1">
      {options.map((option) => {
        const active = value === option.id;

        return (
          <button
            key={option.id}
            aria-pressed={active}
            className={clsx(
              "flex items-center justify-between rounded-md border px-2 py-1 text-left transition-colors",
              active
                ? "border-accent/50 bg-accent-soft font-medium text-accent-soft-foreground"
                : "border-separator/70 text-foreground hover:bg-default",
            )}
            type="button"
            onClick={() => onSelect(option.id)}
          >
            <span>{option.label}</span>
            {active ? <CheckIcon className="size-3.5" /> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Several on/off choices as chips: the properties a row or a card shows. */
export function DisplayToggles({
  items,
  onToggle,
}: {
  items: { id: string; label: string; on: boolean }[];
  onToggle: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((item) => (
        <button
          key={item.id}
          aria-pressed={item.on}
          className={clsx(
            "rounded-md border px-2 py-1 transition-colors",
            item.on
              ? "border-accent/50 bg-accent-soft font-medium text-accent-soft-foreground"
              : "border-separator/70 text-muted hover:bg-default hover:text-foreground",
          )}
          type="button"
          onClick={() => onToggle(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
