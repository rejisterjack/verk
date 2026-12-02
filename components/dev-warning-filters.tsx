"use client";

import { useEffect } from "react";

/**
 * React Aria's PressResponder races with React 19 effect reconnection inside HeroUI's
 * Modal composition (HeroUI ModalRoot → RAC DialogTrigger → PressResponder): when a
 * controlled dialog opens/closes, the responder's mount effect can run before its
 * descendant buttons re-register a press handler, logging
 * "A PressResponder was rendered without a pressable child" even though the dialog
 * has pressable children. Not fixed upstream as of @heroui/react 3.2.8, and the
 * message itself is gated to development builds — so drop exactly that message in dev.
 * Production is untouched (the filter is never installed there).
 */
export function DevWarningFilters() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;

    // eslint-disable-next-line no-console -- capture the original for passthrough/restore
    const originalWarn = console.warn;

    // eslint-disable-next-line no-console -- the whole point of this component
    console.warn = (...args: unknown[]) => {
      const first = args[0];

      if (
        typeof first === "string" &&
        first.includes("PressResponder was rendered without a pressable child")
      ) {
        return;
      }

      originalWarn.apply(console, args);
    };

    return () => {
      // eslint-disable-next-line no-console -- restore the original
      console.warn = originalWarn;
    };
  }, []);

  return null;
}
