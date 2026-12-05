"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";

type SidebarDrawerCtx = {
  open: boolean;
  setOpen: (open: boolean) => void;
};

const Ctx = createContext<SidebarDrawerCtx>({
  open: false,
  setOpen: () => undefined,
});

export function useSidebarDrawer() {
  return useContext(Ctx);
}

/**
 * Mobile navigation state for the team shell. Below the lg breakpoint the
 * sidebar renders as a slide-in drawer; at lg+ it is a static column and this
 * provider is inert. CSS owns the visual state (translate + visibility) so
 * there is no hydration mismatch — the provider only owns open/close behavior.
 */
export function SidebarDrawerProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // Tapping a nav link navigates — dismiss the drawer with it.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Escape closes and returns focus to the hamburger toggle.
  useEffect(() => {
    if (!open) return;

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        document.getElementById("verk-sidebar-toggle")?.focus();
      }
    }

    document.addEventListener("keydown", onKey);

    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <Ctx.Provider value={{ open, setOpen }}>
      {children}
      {/* Scrim behind the mobile drawer. Inert at lg+ where the sidebar is static. */}
      <div
        aria-hidden="true"
        className={`fixed inset-0 z-40 bg-foreground/25 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none lg:hidden ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={() => setOpen(false)}
      />
    </Ctx.Provider>
  );
}
