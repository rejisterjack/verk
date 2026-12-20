/**
 * Personal appearance settings, kept per device in localStorage and applied as data attributes
 * on <html> (`data-accent`, `data-density`, `data-contrast`). Light / dark / system is handled
 * by next-themes separately. Pure, so the same validation runs in the pre-paint script, the
 * settings screen and tests.
 */

export const APPEARANCE_KEY = "verk:appearance";

export const ACCENTS = [
  { id: "teal", label: "Teal", swatch: "oklch(0.62 0.12 175)" },
  { id: "blue", label: "Blue", swatch: "oklch(0.6 0.16 255)" },
  { id: "violet", label: "Violet", swatch: "oklch(0.6 0.18 295)" },
  { id: "rose", label: "Rose", swatch: "oklch(0.62 0.19 10)" },
  { id: "orange", label: "Orange", swatch: "oklch(0.7 0.16 55)" },
  { id: "green", label: "Green", swatch: "oklch(0.62 0.14 150)" },
  { id: "graphite", label: "Graphite", swatch: "oklch(0.5 0.02 250)" },
] as const;

export const DENSITIES = [
  { id: "comfortable", label: "Comfortable", hint: "Roomy rows" },
  { id: "compact", label: "Compact", hint: "More issues on screen" },
] as const;

export type AccentId = (typeof ACCENTS)[number]["id"];
export type DensityId = (typeof DENSITIES)[number]["id"];

export type Appearance = {
  accent: AccentId;
  density: DensityId;
  /** Stronger text and borders for low-vision users. */
  highContrast: boolean;
};

export const DEFAULT_APPEARANCE: Appearance = {
  accent: "teal",
  density: "comfortable",
  highContrast: false,
};

/** Read whatever is stored, falling back to the default for anything unknown or malformed. */
export function parseAppearance(raw: unknown): Appearance {
  let value: unknown = raw;

  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { ...DEFAULT_APPEARANCE };
    }
  }
  if (!value || typeof value !== "object") return { ...DEFAULT_APPEARANCE };
  const input = value as Record<string, unknown>;
  const accent = ACCENTS.find((a) => a.id === input.accent)?.id;
  const density = DENSITIES.find((d) => d.id === input.density)?.id;

  return {
    accent: accent ?? DEFAULT_APPEARANCE.accent,
    density: density ?? DEFAULT_APPEARANCE.density,
    highContrast: input.highContrast === true,
  };
}

/** The data attributes for an appearance. The default value of each is left off entirely. */
export function appearanceAttributes(
  appearance: Appearance,
): Record<"data-accent" | "data-density" | "data-contrast", string | null> {
  return {
    "data-accent": appearance.accent === "teal" ? null : appearance.accent,
    "data-density": appearance.density === "compact" ? "compact" : null,
    "data-contrast": appearance.highContrast ? "high" : null,
  };
}

/** Apply to a document element (browser only). */
export function applyAppearance(
  appearance: Appearance,
  el: HTMLElement = document.documentElement,
) {
  for (const [name, value] of Object.entries(
    appearanceAttributes(appearance),
  )) {
    if (value === null) el.removeAttribute(name);
    else el.setAttribute(name, value);
  }
}

export function saveAppearance(appearance: Appearance) {
  try {
    window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance));
  } catch {
    // Private mode or storage full: the choice still applies for this page view.
  }
  applyAppearance(appearance);
}

export function loadAppearance(): Appearance {
  try {
    return parseAppearance(window.localStorage.getItem(APPEARANCE_KEY));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

/**
 * The appearance the server resolved for this person (workspace defaults under their
 * overrides, `lib/services/preferences.ts`) travels in a cookie, so the pre-paint script below
 * applies it on every page of this host with no flash and no request. The browser copy in
 * localStorage predates it and is only the fallback — and the source the settings page
 * migrates from.
 */
export const APPEARANCE_COOKIE = "verk-appearance";

const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** The `Set-Cookie` text that remembers an appearance for this host. */
export function appearanceCookie(appearance: Appearance): string {
  return `${APPEARANCE_COOKIE}=${encodeURIComponent(JSON.stringify(appearance))}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

/** The appearance a request's cookie carries, or null when it carries none that parses. */
export function readAppearanceCookie(
  cookie: string | null | undefined,
): Appearance | null {
  if (!cookie) return null;

  try {
    const value = JSON.parse(decodeURIComponent(cookie));

    return value && typeof value === "object" ? parseAppearance(value) : null;
  } catch {
    return null;
  }
}

/** The appearance this browser's cookie remembers, or null when it has none. */
export function rememberedAppearance(): Appearance | null {
  if (typeof document === "undefined") return null;

  const match = document.cookie.match(/(?:^|; )verk-appearance=([^;]*)/);

  return readAppearanceCookie(match ? match[1] : null);
}

/** Whether two appearances render the same, i.e. produce the same data attributes. */
export function sameAppearance(a: Appearance, b: Appearance): boolean {
  const left = appearanceAttributes(a);
  const right = appearanceAttributes(b);

  return (
    left["data-accent"] === right["data-accent"] &&
    left["data-density"] === right["data-density"] &&
    left["data-contrast"] === right["data-contrast"]
  );
}

/**
 * Applies the appearance the server resolved and remembers it for the next page. A flash is
 * avoided because the pre-paint script already read the cookie; the first page after a change
 * made elsewhere is the one that catches up here.
 */
export function rememberAppearance(appearance: Appearance): void {
  document.cookie = appearanceCookie(appearance);
  applyAppearance(appearance);
}

/**
 * Inline script that runs before first paint so the chosen accent and density never flash: the
 * cookie first, then the browser's own copy, then nothing. It repeats the allow-lists above, so
 * a tampered value in either place can't inject anything.
 */
export const APPEARANCE_SCRIPT = `(function(){try{var m=document.cookie.match(/(?:^|; )${APPEARANCE_COOKIE}=([^;]*)/),a=JSON.parse(m?decodeURIComponent(m[1]):localStorage.getItem(${JSON.stringify(
  APPEARANCE_KEY,
)})||"{}"),d=document.documentElement,A=${JSON.stringify(
  ACCENTS.map((x) => x.id),
)};if(A.indexOf(a.accent)>0)d.setAttribute("data-accent",a.accent);if(a.density==="compact")d.setAttribute("data-density","compact");if(a.highContrast===true)d.setAttribute("data-contrast","high")}catch(e){}})();`;
