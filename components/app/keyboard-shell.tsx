"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { CommandPalette } from "@/components/app/command-palette";
import { ShortcutHelp } from "@/components/app/shortcut-help";
import { chord, isTypingTarget } from "@/lib/shortcuts/registry";

type ShellCtx = {
  openCreate: () => void;
  openCommand: () => void;
  openHelp: () => void;
};

const Ctx = createContext<ShellCtx>({
  openCreate: () => undefined,
  openCommand: () => undefined,
  openHelp: () => undefined,
});

export function useKeyboardShell() {
  return useContext(Ctx);
}

export function KeyboardShell({
  teamSlug,
  teamId,
  estimateScale,
  children,
  onRequestCreate,
}: {
  teamSlug: string;
  teamId: string;
  estimateScale?: string | null;
  children: React.ReactNode;
  onRequestCreate?: () => void;
}) {
  const router = useRouter();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const base = `/t/${teamSlug}`;
  // The chord lives in the shared flag, set synchronously on the key press. Reading it
  // from React state instead dropped a fast roll of `G` `S`: the second key arrived
  // before React had re-attached this listener with the new state.
  const disarmTimer = useRef<number | null>(null);

  const setGoArmed = useCallback((value: boolean) => {
    chord.goArmed = value;
    if (disarmTimer.current != null) window.clearTimeout(disarmTimer.current);
    disarmTimer.current = null;
  }, []);

  const openCreate = useCallback(() => {
    onRequestCreate?.();
    window.dispatchEvent(new CustomEvent("verk:create-issue"));
  }, [onRequestCreate]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (isTypingTarget(e.target) && !(e.metaKey || e.ctrlKey)) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);

        return;
      }

      if (e.key === "Escape") {
        setCmdOpen(false);
        setHelpOpen(false);
        setGoArmed(false);

        return;
      }

      if (e.key === "?" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setHelpOpen(true);

        return;
      }

      if (chord.goArmed) {
        e.preventDefault();
        const map: Record<string, string> = {
          i: `${base}/inbox`,
          e: `${base}/issues`,
          b: `${base}/issues?layout=board`,
          c: `${base}/cycles`,
          p: `${base}/projects`,
          n: `${base}/initiatives`,
          r: `${base}/releases`,
          d: `${base}/docs`,
          h: `${base}/insights`,
          l: `${base}/timeline`,
          u: `${base}/customers`,
          s: `${base}/settings`,
          m: `${base}/issues?assignee=me`,
          t: `${base}/triage`,
        };
        const path = map[e.key.toLowerCase()];

        setGoArmed(false);
        if (path) router.push(path);

        return;
      }

      if (e.key.toLowerCase() === "g" && !e.metaKey && !e.ctrlKey) {
        chord.goArmed = true;
        disarmTimer.current = window.setTimeout(() => {
          chord.goArmed = false;
          disarmTimer.current = null;
        }, 1500);

        return;
      }

      if (
        e.key.toLowerCase() === "f" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const search = document.querySelector<HTMLInputElement>(
          "[data-issue-filters] input[name='search']",
        );

        if (search) {
          e.preventDefault();
          search.focus();
          search.select();
        }

        return;
      }

      if (e.key.toLowerCase() === "c" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        openCreate();
      }
    }

    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      chord.goArmed = false;
      if (disarmTimer.current != null) window.clearTimeout(disarmTimer.current);
    };
  }, [base, openCreate, router, setGoArmed]);

  return (
    <Ctx.Provider
      value={{
        openCreate,
        openCommand: () => setCmdOpen(true),
        openHelp: () => setHelpOpen(true),
      }}
    >
      {children}
      <CommandPalette
        estimateScale={estimateScale}
        open={cmdOpen}
        teamId={teamId}
        teamSlug={teamSlug}
        onCreateIssue={openCreate}
        onOpenChange={setCmdOpen}
      />
      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </Ctx.Provider>
  );
}
