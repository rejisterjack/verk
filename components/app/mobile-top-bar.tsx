"use client";

import {
  Bars3Icon,
  MagnifyingGlassIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";

import { useKeyboardShell } from "@/components/app/keyboard-shell";
import { useSidebarDrawer } from "@/components/app/sidebar-drawer";

/**
 * Phone/tablet header for the team shell. Hidden at lg+ where the sidebar is a
 * static column. Actions reuse the keyboard shell so ⌘K/C and the buttons stay
 * in sync.
 */
export function MobileTopBar({
  teamName,
  canCreate,
}: {
  teamName: string;
  canCreate: boolean;
}) {
  const { open, setOpen } = useSidebarDrawer();
  const shell = useKeyboardShell();

  return (
    <header className="flex min-h-12 shrink-0 items-center gap-1 border-b border-separator bg-surface px-2 pt-[env(safe-area-inset-top)] lg:hidden">
      <Button
        isIconOnly
        aria-controls="verk-sidebar"
        aria-expanded={open}
        aria-label="Open navigation"
        className="size-10 shrink-0"
        id="verk-sidebar-toggle"
        variant="ghost"
        onPress={() => setOpen(true)}
      >
        <Bars3Icon className="size-5" />
      </Button>
      <span
        className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-tight text-foreground"
        title={teamName}
      >
        {teamName}
      </span>
      <Button
        isIconOnly
        aria-label="Search"
        className="size-10 shrink-0"
        variant="ghost"
        onPress={() => shell.openCommand()}
      >
        <MagnifyingGlassIcon className="size-5" />
      </Button>
      {canCreate ? (
        <Button
          isIconOnly
          aria-label="New issue"
          className="size-10 shrink-0"
          variant="primary"
          onPress={() => shell.openCreate()}
        >
          <PlusIcon className="size-5" />
        </Button>
      ) : null}
    </header>
  );
}
