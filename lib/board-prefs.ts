"use client";

import { useEffect, useState } from "react";

export type BoardCardFields = {
  labels: boolean;
  assignee: boolean;
  priority: boolean;
  estimate: boolean;
  dueDate: boolean;
  counts: boolean;
  project: boolean;
  sla: boolean;
};

export type BoardPrefs = {
  showEmptyColumns: boolean;
  collapsedColumns: string[];
  fields: BoardCardFields;
};

export const DEFAULT_BOARD_PREFS: BoardPrefs = {
  showEmptyColumns: true,
  collapsedColumns: [],
  fields: {
    labels: true,
    assignee: true,
    priority: true,
    estimate: true,
    dueDate: true,
    counts: true,
    project: true,
    sla: true,
  },
};

const STORAGE_EVENT = "verk:board-prefs";

function storageKey(teamId: string) {
  return `verk:board-prefs:${teamId}`;
}

export function readBoardPrefs(teamId: string): BoardPrefs {
  if (typeof window === "undefined") return DEFAULT_BOARD_PREFS;
  try {
    const raw = window.localStorage.getItem(storageKey(teamId));

    if (!raw) return DEFAULT_BOARD_PREFS;
    const parsed = JSON.parse(raw) as Partial<BoardPrefs>;

    return {
      showEmptyColumns:
        typeof parsed.showEmptyColumns === "boolean"
          ? parsed.showEmptyColumns
          : DEFAULT_BOARD_PREFS.showEmptyColumns,
      collapsedColumns: Array.isArray(parsed.collapsedColumns)
        ? parsed.collapsedColumns.filter(
            (v): v is string => typeof v === "string",
          )
        : [],
      fields: {
        ...DEFAULT_BOARD_PREFS.fields,
        ...(parsed.fields ?? {}),
      },
    };
  } catch {
    return DEFAULT_BOARD_PREFS;
  }
}

export function writeBoardPrefs(teamId: string, next: BoardPrefs) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(teamId), JSON.stringify(next));
    window.dispatchEvent(
      new CustomEvent(STORAGE_EVENT, { detail: { teamId, prefs: next } }),
    );
  } catch {
    // ignore quota errors
  }
}

/** Shared client preferences for Board card density/fields and collapsed columns. */
export function useBoardPrefs(teamId: string) {
  const [prefs, setPrefs] = useState<BoardPrefs>(DEFAULT_BOARD_PREFS);

  useEffect(() => {
    setPrefs(readBoardPrefs(teamId));

    function onSync(event: Event) {
      const detail = (
        event as CustomEvent<{ teamId: string; prefs: BoardPrefs }>
      ).detail;

      if (detail?.teamId === teamId) setPrefs(detail.prefs);
    }

    function onStorage(event: StorageEvent) {
      if (event.key === storageKey(teamId)) setPrefs(readBoardPrefs(teamId));
    }

    window.addEventListener(STORAGE_EVENT, onSync);
    window.addEventListener("storage", onStorage);

    return () => {
      window.removeEventListener(STORAGE_EVENT, onSync);
      window.removeEventListener("storage", onStorage);
    };
  }, [teamId]);

  function update(updater: (curr: BoardPrefs) => BoardPrefs) {
    const next = updater(readBoardPrefs(teamId));

    setPrefs(next);
    writeBoardPrefs(teamId, next);
  }

  return { prefs, update };
}
