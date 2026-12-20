import {
  ACCENTS,
  DEFAULT_APPEARANCE,
  DENSITIES,
  type AccentId,
  type Appearance,
  type DensityId,
} from "@/lib/appearance";
import {
  GROUP_LABELS,
  GROUP_OPTIONS,
  SORT_LABELS,
  SORT_OPTIONS,
  type GroupBy,
  type SortBy,
} from "@/lib/list-display";

/**
 * Workspace-level preferences (row 1.09): how the app looks and how the issue list is laid
 * out. A workspace sets defaults; a member overrides any key; anything neither set is the
 * product default. Pure and client-safe so the same validation runs in the service, the
 * settings forms and the pre-paint script. The personal appearance keys are the ones
 * `lib/appearance.ts` has always kept in the browser — the stored form is where they migrate
 * to, and `adoptBrowserPreferences` in the service does the migrating.
 */

export const ISSUE_LAYOUTS = ["list", "board", "table", "timeline"] as const;

export type IssueLayout = (typeof ISSUE_LAYOUTS)[number];

export type Preferences = Appearance & {
  /** How the issue list opens when a link names no layout. */
  issueLayout: IssueLayout;
  issueGroup: GroupBy;
  issueSort: SortBy;
};

export type PreferencePatch = Partial<Record<keyof Preferences, unknown>>;

/** The values a key may take, each with a label. */
export const PREFERENCE_OPTIONS: {
  key: keyof Preferences;
  label: string;
  hint: string;
  options: ReadonlyArray<{ id: string; label: string }>;
}[] = [
  {
    key: "accent",
    label: "Accent color",
    hint: "Used for links, selection and primary buttons.",
    options: ACCENTS.map((accent) => ({ id: accent.id, label: accent.label })),
  },
  {
    key: "density",
    label: "Density",
    hint: "How tall issue rows and toolbars are.",
    options: DENSITIES.map((density) => ({
      id: density.id,
      label: density.label,
    })),
  },
  {
    key: "highContrast",
    label: "Higher contrast",
    hint: "Darker secondary text and stronger borders.",
    options: [
      { id: "false", label: "Off" },
      { id: "true", label: "On" },
    ],
  },
  {
    key: "issueLayout",
    label: "Default issue layout",
    hint: "How the issue list opens when a link names no layout.",
    options: ISSUE_LAYOUTS.map((layout) => ({
      id: layout,
      label: layout.charAt(0).toUpperCase() + layout.slice(1),
    })),
  },
  {
    key: "issueGroup",
    label: "Default grouping",
    hint: "How the issue list is grouped by default.",
    options: GROUP_OPTIONS.map((group) => ({
      id: group,
      label: GROUP_LABELS[group],
    })),
  },
  {
    key: "issueSort",
    label: "Default order",
    hint: "How the issue list is sorted by default.",
    options: SORT_OPTIONS.map((sort) => ({
      id: sort,
      label: SORT_LABELS[sort],
    })),
  },
];

export const PREFERENCE_KEYS = PREFERENCE_OPTIONS.map(
  (entry) => entry.key,
) as (keyof Preferences)[];

export const DEFAULT_PREFERENCES: Preferences = {
  ...DEFAULT_APPEARANCE,
  issueLayout: "list",
  issueGroup: "none",
  issueSort: "manual",
};

function isAccent(value: unknown): value is AccentId {
  return ACCENTS.some((accent) => accent.id === value);
}

function isDensity(value: unknown): value is DensityId {
  return DENSITIES.some((density) => density.id === value);
}

/** One key's value, or undefined when it is not one this key may take. */
export function parsePreferenceValue(
  key: keyof Preferences,
  value: unknown,
): Preferences[keyof Preferences] | undefined {
  switch (key) {
    case "accent":
      return isAccent(value) ? value : undefined;
    case "density":
      return isDensity(value) ? value : undefined;
    case "highContrast":
      return typeof value === "boolean" ? value : undefined;
    case "issueLayout":
      return ISSUE_LAYOUTS.includes(value as IssueLayout)
        ? (value as IssueLayout)
        : undefined;
    case "issueGroup":
      return GROUP_OPTIONS.includes(value as GroupBy)
        ? (value as GroupBy)
        : undefined;
    case "issueSort":
      return SORT_OPTIONS.includes(value as SortBy)
        ? (value as SortBy)
        : undefined;
    default:
      return undefined;
  }
}

/**
 * Only known keys with valid values survive whatever was stored or sent; a form field may
 * carry `"true"` for a checkbox, so a string is read for the keys that have one.
 */
export function parsePreferences(raw: unknown): Partial<Preferences> {
  if (!raw || typeof raw !== "object") return {};

  const input = raw as Record<string, unknown>;
  const out: Partial<Preferences> = {};

  for (const key of PREFERENCE_KEYS) {
    let value = input[key];

    if (key === "highContrast" && typeof value === "string") {
      if (value !== "true" && value !== "false") continue;
      value = value === "true";
    }
    const parsed = parsePreferenceValue(key, value);

    if (parsed !== undefined) {
      (out as Record<string, unknown>)[key] = parsed;
    }
  }

  return out;
}

/** Workspace defaults under a member's overrides, over the product defaults. */
export function resolvePreferences(
  defaults: unknown,
  overrides: unknown,
): Preferences {
  return {
    ...DEFAULT_PREFERENCES,
    ...parsePreferences(defaults),
    ...parsePreferences(overrides),
  };
}

/** The appearance part of the preferences, as `lib/appearance.ts` applies it. */
export function appearanceOf(prefs: Preferences): Appearance {
  return {
    accent: prefs.accent,
    density: prefs.density,
    highContrast: prefs.highContrast,
  };
}

/** The keys where `overrides` differs from the product default — the ones worth storing. */
export function differencesFromDefault(
  overrides: Partial<Preferences>,
): Partial<Preferences> {
  const out: Partial<Preferences> = {};

  for (const key of PREFERENCE_KEYS) {
    if (
      overrides[key] !== undefined &&
      overrides[key] !== DEFAULT_PREFERENCES[key]
    ) {
      (out as Record<string, unknown>)[key] = overrides[key];
    }
  }

  return out;
}
