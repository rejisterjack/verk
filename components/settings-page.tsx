import type { ReactNode } from "react";

import clsx from "clsx";

const WIDTH_CLASS = {
  sm: "max-w-2xl",
  md: "max-w-3xl",
  lg: "max-w-4xl",
} as const;

/** Centered reading container for all `/settings/*` pages. */
export function SettingsPage({
  children,
  width = "md",
  className,
}: {
  children: ReactNode;
  width?: keyof typeof WIDTH_CLASS;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "mx-auto w-full px-5 py-6 md:px-8 md:py-8",
        WIDTH_CLASS[width],
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Editorial header matching the reading column width (replaces misplaced sticky toolbars). */
export function SettingsHeader({
  title,
  description,
  actions,
  badge,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-separator pb-5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[18px] font-semibold tracking-tight text-foreground">
            {title}
          </h1>
          {badge}
        </div>
        {description ? (
          <p className="mt-1 text-[13px] leading-relaxed text-muted">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
