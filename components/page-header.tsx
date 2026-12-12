import type { ReactNode } from "react";

import clsx from "clsx";

/** Linear-style compact sticky view chrome. Prefer this over large page titles. */
export function ViewToolbar({
  title,
  description,
  actions,
  filters,
  titleAdornment,
  className,
  sticky = true,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  filters?: ReactNode;
  /** Small status element (a cycle pill, a count) rendered right beside the title. */
  titleAdornment?: ReactNode;
  className?: string;
  sticky?: boolean;
}) {
  return (
    <div
      className={clsx(
        "shrink-0 border-b border-separator bg-background/95 backdrop-blur-md",
        sticky && "sticky top-0 z-20",
        className,
      )}
    >
      <div className="flex min-h-[var(--toolbar-h)] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-1.5">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1
              className="truncate text-[16px] font-semibold tracking-tight text-foreground"
              title={title}
            >
              {title}
            </h1>
            {titleAdornment}
          </div>
          {description ? (
            <p className="truncate text-[12px] text-muted">{description}</p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex w-full min-w-0 flex-wrap items-center justify-start gap-1.5 lg:w-auto lg:shrink-0 lg:justify-end">
            {actions}
          </div>
        ) : null}
      </div>
      {filters ? (
        <div
          data-view-filters
          className="flex flex-wrap items-center gap-1.5 border-t border-separator/70 px-4 py-1.5"
        >
          {filters}
        </div>
      ) : null}
    </div>
  );
}

/** @deprecated Prefer ViewToolbar — kept for gradual migration. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <ViewToolbar
      actions={actions}
      className="mb-0"
      description={description}
      sticky={false}
      title={title}
    />
  );
}
