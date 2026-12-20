import type { ReactNode } from "react";

import clsx from "clsx";

const WIDTH_CLASS = {
  sm: "max-w-[680px]",
  md: "max-w-3xl",
  lg: "max-w-4xl",
} as const;

/** Centered reading container for all `/settings/*` pages (Linear style). */
export function SettingsPage({
  children,
  width = "sm",
  className,
}: {
  children: ReactNode;
  width?: keyof typeof WIDTH_CLASS;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "mx-auto w-full px-6 py-8 md:px-10 md:py-10",
        WIDTH_CLASS[width],
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Clean Linear-style settings page title & subtitle. */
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
    <header className="mb-7 flex flex-wrap items-start justify-between gap-4 border-b border-separator/50 pb-5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[22px] font-semibold leading-tight tracking-tight text-foreground">
            {title}
          </h1>
          {badge}
        </div>
        {description ? (
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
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
