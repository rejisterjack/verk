"use client";

import { Button, Checkbox, Label } from "@heroui/react";
import clsx from "clsx";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

import { useT } from "@/components/locale-provider";
import { LOCALES } from "@/lib/i18n";
import {
  ACCENTS,
  type Appearance,
  DEFAULT_APPEARANCE,
  DENSITIES,
  loadAppearance,
  saveAppearance,
} from "@/lib/appearance";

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

/**
 * Personal appearance: theme, accent color, density and contrast. Stored in this browser only
 * (localStorage), so it applies on every team without a server round trip.
 */
export function AppearanceSettings() {
  const { theme, setTheme } = useTheme();
  const { locale, setLocale, t } = useT();
  const [mounted, setMounted] = useState(false);
  const [appearance, setAppearance] = useState<Appearance>(DEFAULT_APPEARANCE);

  useEffect(() => {
    setAppearance(loadAppearance());
    setMounted(true);
  }, []);

  function update(patch: Partial<Appearance>) {
    const next = { ...appearance, ...patch };

    setAppearance(next);
    saveAppearance(next);
  }

  // Avoid a hydration mismatch: the stored values only exist in the browser.
  if (!mounted) return <div aria-hidden className="h-64" />;

  return (
    <div className="space-y-5 text-sm">
      <div className="divide-y divide-separator rounded-xl border border-separator bg-overlay shadow-sm">
        <section className="p-5">
          <h2 className="font-medium text-foreground">
            {t("settings.language")}
          </h2>
          <p className="mt-0.5 text-[12px] text-muted">
            {t("settings.languageHint")}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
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

        <section className="p-5">
          <h2 className="font-medium text-foreground">Theme</h2>
          <p className="mt-0.5 text-[12px] text-muted">
            Light, dark, or follow your device.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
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

        <section className="p-5">
          <h2 className="font-medium text-foreground">Accent color</h2>
          <p className="mt-0.5 text-[12px] text-muted">
            Used for links, selection and primary buttons.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {ACCENTS.map((accent) => (
              <Button
                key={accent.id}
                aria-pressed={appearance.accent === accent.id}
                className={clsx(
                  optionClass(appearance.accent === accent.id),
                  "flex items-center gap-2",
                )}
                size="sm"
                variant="ghost"
                onPress={() => update({ accent: accent.id })}
              >
                <span
                  aria-hidden
                  className="h-3 w-3 rounded-full"
                  style={{ background: accent.swatch }}
                />
                {accent.label}
              </Button>
            ))}
          </div>
        </section>

        <section className="p-5">
          <h2 className="font-medium text-foreground">Density</h2>
          <p className="mt-0.5 text-[12px] text-muted">
            How tall issue rows and toolbars are.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {DENSITIES.map((density) => (
              <Button
                key={density.id}
                aria-pressed={appearance.density === density.id}
                className={optionClass(appearance.density === density.id)}
                size="sm"
                variant="ghost"
                onPress={() => update({ density: density.id })}
              >
                {density.label}
                <span className="ml-2 text-[11px] font-normal text-muted">
                  {density.hint}
                </span>
              </Button>
            ))}
          </div>
        </section>

        <section className="p-5">
          <Checkbox
            isSelected={appearance.highContrast}
            onChange={(checked) => update({ highContrast: checked })}
          >
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label>
                <span className="font-medium text-foreground">
                  Higher contrast
                </span>
                <span className="block text-[12px] text-muted">
                  Darker secondary text and stronger borders.
                </span>
              </Label>
            </Checkbox.Content>
          </Checkbox>
        </section>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] text-muted">
          These choices are saved in this browser, not on your account.
        </p>
        <Button
          className="h-8 px-3 text-[12px]"
          size="sm"
          variant="outline"
          onPress={() => {
            setTheme("light");
            update({ ...DEFAULT_APPEARANCE });
          }}
        >
          Reset to defaults
        </Button>
      </div>
    </div>
  );
}
