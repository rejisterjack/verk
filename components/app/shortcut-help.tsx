"use client";

import { MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button, Input } from "@heroui/react";
import { useId, useState } from "react";

import { SHORTCUTS, type ShortcutDef } from "@/lib/shortcuts/registry";

const kbdClass =
  "inline-flex min-w-5 items-center justify-center rounded border border-separator bg-surface px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground shadow-sm";

function KeyCaps({ keys }: { keys: string }) {
  if (keys.includes(" then ")) {
    const [first, second] = keys.split(" then ");

    return (
      <span className="inline-flex shrink-0 items-center gap-1">
        <kbd className={kbdClass}>{first}</kbd>
        <span className="text-[11px] text-muted">then</span>
        <kbd className={kbdClass}>{second}</kbd>
      </span>
    );
  }

  if (keys.includes(" / ")) {
    const parts = keys.split(" / ");

    return (
      <span className="inline-flex shrink-0 items-center gap-1">
        {parts.map((part, idx) => (
          <span key={part} className="inline-flex items-center gap-1">
            {idx > 0 ? <span className="text-[11px] text-muted">/</span> : null}
            <kbd className={kbdClass}>{part}</kbd>
          </span>
        ))}
      </span>
    );
  }

  return <kbd className={`${kbdClass} shrink-0`}>{keys}</kbd>;
}

function ShortcutGroup({
  title,
  items,
}: {
  title: string;
  items: ShortcutDef[];
}) {
  if (items.length === 0) return null;

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
          {title}
        </h3>
        <span className="text-[11px] tabular-nums text-muted">
          {items.length}
        </span>
      </div>
      <ul className="divide-y divide-separator/70 rounded-lg border border-separator bg-overlay">
        {items.map((shortcut) => (
          <li
            key={shortcut.id}
            className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]"
          >
            <span className="min-w-0 leading-snug text-foreground">
              {shortcut.description}
            </span>
            <KeyCaps keys={shortcut.keys} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ShortcutHelp({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const [query, setQuery] = useState("");

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = q
    ? SHORTCUTS.filter(
        (s) =>
          s.description.toLowerCase().includes(q) ||
          s.keys.toLowerCase().includes(q) ||
          s.group.toLowerCase().includes(q),
      )
    : SHORTCUTS;

  const globalItems = filtered.filter((s) => s.group === "global");
  const navItems = filtered.filter((s) => s.group === "navigation");
  const issueItems = filtered.filter((s) => s.group === "issue");

  function handleClose() {
    setQuery("");
    onClose();
  }

  return (
    <div
      aria-labelledby={titleId}
      aria-modal="true"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-foreground/25 p-4 backdrop-blur-xs"
      role="dialog"
    >
      <Button
        aria-label="Close"
        className="absolute inset-0 h-auto w-full rounded-none bg-transparent hover:bg-transparent"
        variant="ghost"
        onPress={handleClose}
      />

      <div className="relative z-10 flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-separator bg-background shadow-2xl">
        {/* Sticky Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator px-5 py-3.5">
          <div>
            <h2
              className="font-display text-[16px] font-semibold tracking-tight text-foreground"
              id={titleId}
            >
              Keyboard shortcuts
            </h2>
            <p className="text-[12px] text-muted">
              Navigate views, triage issues, and update fields without touching
              the mouse.
            </p>
          </div>

          <div className="flex w-full items-center gap-2 sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:w-48 sm:flex-none">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
              <Input
                aria-label="Filter keyboard shortcuts"
                className="!h-7 !min-h-7 w-full !pl-8 !pr-2.5 !py-0 !text-[12px] leading-none"
                placeholder="Filter shortcuts…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Button
              isIconOnly
              aria-label="Close keyboard shortcuts"
              className="size-7 shrink-0 text-muted hover:text-foreground"
              size="sm"
              variant="ghost"
              onPress={handleClose}
            >
              <XMarkIcon className="size-4" />
            </Button>
          </div>
        </div>

        {/* Scrollable 2-Column Body */}
        <div className="verk-scroll-thin flex-1 overflow-y-auto p-5">
          {filtered.length === 0 ? (
            <p className="py-12 text-center text-[13px] text-muted">
              No shortcuts match &ldquo;{query}&rdquo;.
            </p>
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              <div className="space-y-5">
                <ShortcutGroup items={globalItems} title="Global" />
                <ShortcutGroup items={issueItems} title="Issues & Board" />
              </div>
              <div>
                <ShortcutGroup items={navItems} title="Navigation" />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator bg-surface/50 px-5 py-2.5 text-[11px] text-muted">
          <span>
            Press <kbd className={kbdClass}>?</kbd> anytime to open this guide
          </span>
          <span>
            Press <kbd className={kbdClass}>Esc</kbd> to close
          </span>
        </div>
      </div>
    </div>
  );
}
