"use client";

import { Button } from "@heroui/react";
import clsx from "clsx";
import { useTheme } from "next-themes";
import { useEffect, useState, useTransition } from "react";

import { useT } from "@/components/locale-provider";
import {
  clearMyPreferencesAction,
  saveMyPreferencesAction,
} from "@/lib/actions/preferences";
import { ACCENTS, loadAppearance, rememberAppearance } from "@/lib/appearance";
import { LOCALES } from "@/lib/i18n";
import {
  appearanceOf,
  differencesFromDefault,
  parsePreferences,
  PREFERENCE_OPTIONS,
  resolvePreferences,
  type PreferencePatch,
  type Preferences,
} from "@/lib/preferences";

const THEMES = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "system", label: "Match system" },
] as const;

const optionClass = (active: boolean) =>
  clsx(
    "rounded-md border px-3 py-1.5 text-[13px] transition-colors",
    active
      ? "border-accent bg-accent-soft font-medium text-accent-soft-foreground"
      : "border-separator text-muted hover:text-foreground",
  );

function labelFor(key: keyof Preferences, value: unknown): string {
  const entry = PREFERENCE_OPTIONS.find((option) => option.key === key);

  if (!entry) return String(value);
  if (value === undefined) return "Product default";

  return (
    entry.options.find((option) => option.id === String(value))?.label ??
    String(value)
  );
}

/**
 * Personal appearance and list defaults (row 1.09): the workspace's defaults, with this
 * member's own overrides on top. Every choice is stored on the account, so it follows the
 * person across devices; a browser's own settings can be adopted once. Theme and language
 * stay per device, as next-themes and the locale cookie keep them.
 */
export function AppearanceSettings({
  workspaceId,
  defaults,
  overrides: initialOverrides,
}: {
  workspaceId: string;
  defaults: Partial<Preferences>;
  overrides: Partial<Preferences>;
}) {
  const { theme, setTheme } = useTheme();
  const { locale, setLocale, t } = useT();
  const [mounted, setMounted] = useState(false);
  const [overrides, setOverrides] = useState(initialOverrides);
  const [pending, startTransition] = useTransition();
  const [browserHasOwn, setBrowserHasOwn] = useState(false);

  useEffect(() => {
    setMounted(true);
    setBrowserHasOwn(
      Object.keys(differencesFromDefault(loadAppearance())).length > 0,
    );
  }, []);

  const effective = resolvePreferences(defaults, overrides);

  function save(patch: PreferencePatch, clear: string[] = []) {
    const next: Partial<Preferences> = {
      ...overrides,
      ...parsePreferences(patch),
    };

    for (const key of clear) delete next[key as keyof Preferences];
    setOverrides(next);

    // Applied at once, so the page never waits on the round trip to look right.
    rememberAppearance(appearanceOf(resolvePreferences(defaults, next)));

    const formData = new FormData();

    for (const [key, value] of Object.entries(patch)) {
      formData.set(key, String(value));
    }
    if (clear.length) formData.set("__clear", clear.join(","));

    startTransition(async () => {
      await saveMyPreferencesAction(workspaceId, formData);
    });
  }

  function reset() {
    setOverrides({});
    rememberAppearance(appearanceOf(resolvePreferences(defaults, {})));

    startTransition(async () => {
      await clearMyPreferencesAction(workspaceId);
    });
  }

  // Avoid a hydration mismatch: the stored values only exist in the browser.
  if (!mounted) return <div aria-hidden className="h-64" />;

  return (
    <div className="space-y-6 text-sm">
      <div className="divide-y divide-separator/70 rounded-lg border border-separator bg-surface/40">
        <section className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-[13px] font-medium text-foreground">
              {t("settings.language")}
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">
              {t("settings.languageHint")}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            {LOCALES.map((option) => (
              <Button
                key={option.id}
                aria-pressed={locale === option.id}
                className={optionClass(locale === option.id)}
                size="sm"
                variant="ghost"
                onPress={() => setLocale(option.id)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-[13px] font-medium text-foreground">Theme</h2>
            <p className="mt-0.5 text-[12px] text-muted">
              Light, dark, or follow your device.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            {THEMES.map((option) => (
              <Button
                key={option.id}
                aria-pressed={theme === option.id}
                className={optionClass(theme === option.id)}
                size="sm"
                variant="ghost"
                onPress={() => setTheme(option.id)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </section>
      </div>

      <div className="space-y-2">
        <h2 className="px-0.5 text-[12px] font-medium text-muted">
          Display & defaults
        </h2>
        <div className="divide-y divide-separator/70 rounded-lg border border-separator bg-surface/40">
          {PREFERENCE_OPTIONS.map((entry) => {
            const overridden = overrides[entry.key] !== undefined;
            const value = effective[entry.key];

            return (
              <section key={entry.key} className="space-y-2.5 px-4 py-3.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-medium text-foreground">
                      {entry.label}
                    </h3>
                    <p className="mt-0.5 text-[12px] text-muted">
                      {entry.hint}
                    </p>
                  </div>
                  <span className="text-[11px] text-muted">
                    {defaults[entry.key] !== undefined
                      ? `Default: ${labelFor(entry.key, defaults[entry.key])}`
                      : "Product default"}
                  </span>
                </div>
                <div
                  aria-label={`${entry.label} — your choice`}
                  className="flex flex-wrap gap-1.5"
                  role="group"
                >
                  <Button
                    aria-pressed={!overridden}
                    className={clsx(optionClass(!overridden), "border-dashed")}
                    isDisabled={pending}
                    size="sm"
                    variant="ghost"
                    onPress={() => save({}, [entry.key])}
                  >
                    Workspace default
                  </Button>
                  {entry.options.map((option) => (
                    <Button
                      key={option.id}
                      aria-pressed={overridden && String(value) === option.id}
                      className={clsx(
                        optionClass(overridden && String(value) === option.id),
                        entry.key === "accent" && "flex items-center gap-2",
                      )}
                      isDisabled={pending}
                      size="sm"
                      variant="ghost"
                      onPress={() =>
                        save({ [entry.key]: option.id } as PreferencePatch)
                      }
                    >
                      {entry.key === "accent" ? (
                        <span
                          aria-hidden
                          className="h-3 w-3 rounded-full"
                          style={{
                            background: ACCENTS.find(
                              (accent) => accent.id === option.id,
                            )?.swatch,
                          }}
                        />
                      ) : null}
                      {option.label}
                    </Button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-md text-[12px] text-muted">
          These choices are saved to your account and follow you across devices.{" "}
          {browserHasOwn
            ? "This browser still has its own appearance from before; you can adopt it once."
            : null}
        </p>
        <div className="flex flex-wrap gap-2">
          {browserHasOwn ? (
            <Button
              className="h-8 px-3 text-[12px]"
              isDisabled={pending}
              size="sm"
              variant="outline"
              onPress={() => {
                const fromBrowser = loadAppearance();

                setBrowserHasOwn(false);
                save(differencesFromDefault(fromBrowser));
              }}
            >
              Use this browser’s settings
            </Button>
          ) : null}
          <Button
            className="h-8 px-3 text-[12px]"
            isDisabled={pending || !Object.keys(overrides).length}
            size="sm"
            variant="outline"
            onPress={reset}
          >
            Reset my overrides
          </Button>
        </div>
      </div>
    </div>
  );
}
