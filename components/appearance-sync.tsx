"use client";

import { useEffect } from "react";

import {
  type Appearance,
  loadAppearance,
  rememberAppearance,
  rememberedAppearance,
  sameAppearance,
} from "@/lib/appearance";
import { adoptBrowserPreferencesAction } from "@/lib/actions/preferences";
import { differencesFromDefault } from "@/lib/preferences";

const MIGRATED_FLAG = "verk:appearance-migrated";

/**
 * Keeps the document on the appearance the server resolved for this member — the workspace's
 * defaults under their own overrides — and remembers it in the cookie the pre-paint script
 * reads, so the next page opens without a flash and without a request. On the first visit
 * from before preferences were stored, a browser's own appearance is adopted as the member's
 * overrides: once per browser, and never over a choice made on the server.
 */
export function AppearanceSync({
  appearance,
  workspaceId,
}: {
  appearance: Appearance;
  workspaceId: string;
}) {
  useEffect(() => {
    const remembered = rememberedAppearance();

    if (!remembered || !sameAppearance(remembered, appearance)) {
      rememberAppearance(appearance);
    }
    if (remembered) return;
    if (window.localStorage.getItem(MIGRATED_FLAG)) return;

    window.localStorage.setItem(MIGRATED_FLAG, new Date().toISOString());

    const fromBrowser = loadAppearance();

    if (Object.keys(differencesFromDefault(fromBrowser)).length) {
      void adoptBrowserPreferencesAction(workspaceId, fromBrowser);
    }
  }, [appearance, workspaceId]);

  return null;
}
