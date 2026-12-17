"use client";

import { createContext, useContext } from "react";

import { deriveTeamKey } from "@/lib/team-key";

const TeamKeyContext = createContext<string | null>(null);

/** Supplies the current team's issue key (`ENG`) to every client component under the team layout. */
export function TeamKeyProvider({
  teamKey,
  children,
}: {
  teamKey: string;
  children: React.ReactNode;
}) {
  return (
    <TeamKeyContext.Provider value={teamKey}>
      {children}
    </TeamKeyContext.Provider>
  );
}

/**
 * The key to show in `ENG-12`. Falls back to the key a slug derives for a component rendered
 * outside the team layout, so it never shows an empty prefix.
 */
export function useTeamKey(teamSlug: string): string {
  return useContext(TeamKeyContext) ?? deriveTeamKey(teamSlug);
}
