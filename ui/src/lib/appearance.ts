import { useCallback, useEffect, useState } from "react";

export type ThemeMode = "light" | "dark" | "system";
export type AccentName =
  | "teal"
  | "blue"
  | "violet"
  | "rose"
  | "orange"
  | "green"
  | "graphite";
export type DensityMode = "comfortable" | "compact";
export type ContrastMode = "normal" | "high";

export interface AppearancePrefs {
  theme: ThemeMode;
  accent: AccentName;
  density: DensityMode;
  contrast: ContrastMode;
}

const KEYS = {
  theme: "verk.theme",
  accent: "verk.accent",
  density: "verk.density",
  contrast: "verk.contrast",
} as const;

export const ACCENT_OPTIONS: Array<{
  id: AccentName;
  label: string;
  swatchClass: string;
}> = [
  { id: "teal", label: "Teal", swatchClass: "bg-accent" },
  { id: "blue", label: "Blue", swatchClass: "bg-accent" },
  { id: "violet", label: "Violet", swatchClass: "bg-accent" },
  { id: "rose", label: "Rose", swatchClass: "bg-accent" },
  { id: "orange", label: "Orange", swatchClass: "bg-accent" },
  { id: "green", label: "Green", swatchClass: "bg-accent" },
  { id: "graphite", label: "Graphite", swatchClass: "bg-accent" },
];

export function readAppearancePrefs(): AppearancePrefs {
  try {
    const savedTheme = localStorage.getItem(KEYS.theme) as ThemeMode | null;
    const domTheme: ThemeMode = document.documentElement.classList.contains("dark")
      ? "dark"
      : "light";
    return {
      theme: savedTheme || domTheme,
      accent: (localStorage.getItem(KEYS.accent) as AccentName) || "teal",
      density: (localStorage.getItem(KEYS.density) as DensityMode) || "comfortable",
      contrast: (localStorage.getItem(KEYS.contrast) as ContrastMode) || "normal",
    };
  } catch {
    return {
      theme: "light",
      accent: "teal",
      density: "comfortable",
      contrast: "normal",
    };
  }
}

export function resolveIsDark(theme: ThemeMode): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export function applyAppearance(prefs: AppearancePrefs, forceTheme = false): boolean {
  const root = document.documentElement;
  let savedTheme: string | null = null;
  try {
    savedTheme = localStorage.getItem(KEYS.theme);
  } catch {
    savedTheme = null;
  }
  const isDark =
    forceTheme || savedTheme
      ? resolveIsDark(prefs.theme)
      : root.classList.contains("dark") || root.getAttribute("data-theme") === "dark";
  root.classList.toggle("dark", isDark);
  root.setAttribute("data-theme", isDark ? "dark" : "light");

  if (prefs.accent && prefs.accent !== "teal") {
    root.setAttribute("data-accent", prefs.accent);
  } else {
    root.removeAttribute("data-accent");
  }

  if (prefs.density === "compact") {
    root.setAttribute("data-density", "compact");
  } else {
    root.removeAttribute("data-density");
  }

  if (prefs.contrast === "high") {
    root.setAttribute("data-contrast", "high");
  } else {
    root.removeAttribute("data-contrast");
  }

  return isDark;
}

function broadcast(prefs: AppearancePrefs) {
  window.dispatchEvent(new CustomEvent("verk:appearance-change", { detail: prefs }));
}

export function setAppearancePrefs(partial: Partial<AppearancePrefs>): AppearancePrefs {
  const next: AppearancePrefs = { ...readAppearancePrefs(), ...partial };
  try {
    localStorage.setItem(KEYS.theme, next.theme);
    localStorage.setItem(KEYS.accent, next.accent);
    localStorage.setItem(KEYS.density, next.density);
    localStorage.setItem(KEYS.contrast, next.contrast);
  } catch {
    // Ignore storage errors (private mode / quota)
  }
  applyAppearance(next, true);
  broadcast(next);
  return next;
}

export function useAppearance() {
  const [prefs, setPrefs] = useState<AppearancePrefs>(() => readAppearancePrefs());
  const [isDark, setIsDark] = useState<boolean>(() =>
    document.documentElement.classList.contains("dark") || resolveIsDark(readAppearancePrefs().theme),
  );

  useEffect(() => {
    const sync = () => {
      const current = readAppearancePrefs();
      setPrefs(current);
      setIsDark(applyAppearance(current));
    };
    const onCustom = (ev: Event) => {
      const detail = (ev as CustomEvent<AppearancePrefs>).detail;
      if (detail) {
        setPrefs(detail);
        setIsDark(resolveIsDark(detail.theme));
      } else {
        sync();
      }
    };
    window.addEventListener("verk:appearance-change", onCustom);
    window.addEventListener("storage", sync);

    const mq =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const onMedia = () => {
      if (readAppearancePrefs().theme === "system") {
        sync();
      }
    };
    mq?.addEventListener?.("change", onMedia);

    return () => {
      window.removeEventListener("verk:appearance-change", onCustom);
      window.removeEventListener("storage", sync);
      mq?.removeEventListener?.("change", onMedia);
    };
  }, []);

  const update = useCallback((partial: Partial<AppearancePrefs>) => {
    const next = setAppearancePrefs(partial);
    setPrefs(next);
    setIsDark(resolveIsDark(next.theme));
  }, []);

  const toggleTheme = useCallback(() => {
    const currentIsDark = document.documentElement.classList.contains("dark");
    update({ theme: currentIsDark ? "light" : "dark" });
  }, [update]);

  return { prefs, isDark, update, toggleTheme };
}
