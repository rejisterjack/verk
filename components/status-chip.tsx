"use client";

import type { IssueStatus, Priority } from "@/lib/generated/prisma/client";

import { Chip } from "@heroui/react";
import clsx from "clsx";

import { useT } from "@/components/locale-provider";

const statusColor: Record<
  IssueStatus,
  "default" | "accent" | "success" | "warning" | "danger"
> = {
  BACKLOG: "default",
  TODO: "accent",
  IN_PROGRESS: "warning",
  DONE: "success",
  CANCELLED: "danger",
};

const priorityTone: Record<Priority, string> = {
  URGENT: "text-danger",
  HIGH: "text-foreground",
  MEDIUM: "text-warning",
  LOW: "text-muted",
  NONE: "text-muted",
};

/** Linear-style geometric workflow state icons using semantic tokens only. */
export function StatusIcon({
  status,
  className,
}: {
  status: IssueStatus;
  className?: string;
}) {
  const { t } = useT();
  const label = t(`status.${status}`);
  const size = clsx("size-3.5 shrink-0", className);

  if (status === "BACKLOG") {
    return (
      <svg
        aria-label={label}
        className={clsx(size, "text-muted")}
        fill="none"
        role="img"
        viewBox="0 0 16 16"
      >
        <title>{label}</title>
        <circle
          cx="8"
          cy="8"
          r="5.5"
          stroke="currentColor"
          strokeDasharray="2 2.2"
          strokeWidth="1.4"
        />
      </svg>
    );
  }

  if (status === "TODO") {
    return (
      <svg
        aria-label={label}
        className={clsx(size, "text-muted")}
        fill="none"
        role="img"
        viewBox="0 0 16 16"
      >
        <title>{label}</title>
        <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    );
  }

  if (status === "IN_PROGRESS") {
    return (
      <svg
        aria-label={label}
        className={clsx(size, "text-warning")}
        fill="none"
        role="img"
        viewBox="0 0 16 16"
      >
        <title>{label}</title>
        <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
        <path d="M8 4.75a3.25 3.25 0 0 1 0 6.5V4.75Z" fill="currentColor" />
      </svg>
    );
  }

  if (status === "DONE") {
    return (
      <svg
        aria-label={label}
        className={clsx(size, "text-accent")}
        fill="none"
        role="img"
        viewBox="0 0 16 16"
      >
        <title>{label}</title>
        <circle cx="8" cy="8" fill="currentColor" r="6" />
        <path
          d="M5.5 8.1 7.2 9.8 10.6 6.4"
          stroke="var(--background)"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
        />
      </svg>
    );
  }

  return (
    <svg
      aria-label={label}
      className={clsx(size, "text-muted")}
      fill="none"
      role="img"
      viewBox="0 0 16 16"
    >
      <title>{label}</title>
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M5.75 5.75 10.25 10.25M10.25 5.75 5.75 10.25"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.4"
      />
    </svg>
  );
}

export function StatusChip({
  status,
  quiet = false,
}: {
  status: IssueStatus;
  quiet?: boolean;
}) {
  const { t } = useT();
  const label = t(`status.${status}`);

  if (quiet) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
        <StatusIcon status={status} />
        <span className="truncate">{label}</span>
      </span>
    );
  }

  return (
    <Chip color={statusColor[status]} size="sm" variant="soft">
      {label}
    </Chip>
  );
}

export function PriorityChip({
  priority,
  quiet = false,
}: {
  priority: Priority;
  quiet?: boolean;
}) {
  const { t } = useT();
  const label = t(`priority.${priority}`);

  if (priority === "NONE") {
    return <span className="text-[12px] text-muted">—</span>;
  }

  if (quiet) {
    return (
      <span
        className={clsx(
          "w-14 shrink-0 truncate text-[12px] font-medium",
          priorityTone[priority],
        )}
      >
        {label}
      </span>
    );
  }

  const color =
    priority === "URGENT" || priority === "HIGH"
      ? "danger"
      : priority === "MEDIUM"
        ? "warning"
        : "default";

  return (
    <Chip color={color} size="sm" variant="soft">
      {label}
    </Chip>
  );
}

/** Linear-style signal bars: quiet, scannable priority that does not compete with titles. */
export function PriorityIcon({
  priority,
  className,
}: {
  priority: Priority;
  className?: string;
}) {
  const { t } = useT();
  const label = t(`priority.${priority}`);

  if (priority === "NONE") {
    return (
      <span
        aria-label={label}
        className={clsx(
          "inline-block text-[11px] leading-none text-muted",
          className,
        )}
        role="img"
        title={label}
      >
        —
      </span>
    );
  }

  if (priority === "URGENT") {
    return (
      <span
        aria-label={label}
        className={clsx(
          "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] bg-danger",
          className,
        )}
        role="img"
        title={label}
      >
        <span aria-hidden className="flex items-end gap-[2px]">
          {[3, 5, 7].map((h) => (
            <span
              key={h}
              className="w-[2px] rounded-[1px] bg-danger-foreground"
              style={{ height: h }}
            />
          ))}
        </span>
      </span>
    );
  }

  const filled = priority === "HIGH" ? 3 : priority === "MEDIUM" ? 2 : 1;

  return (
    <span
      aria-label={label}
      className={clsx(
        "inline-flex shrink-0 items-end gap-[2px]",
        priorityTone[priority],
        className,
      )}
      role="img"
      title={label}
    >
      {[5, 8, 11].map((h, i) => (
        <span
          key={h}
          className={clsx(
            "w-[3px] rounded-[1.5px] bg-current",
            i < filled ? "" : "opacity-25",
          )}
          style={{ height: h }}
        />
      ))}
    </span>
  );
}
