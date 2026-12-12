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

const statusDot: Record<IssueStatus, string> = {
  BACKLOG: "bg-muted/50",
  TODO: "bg-accent",
  IN_PROGRESS: "bg-warning",
  DONE: "bg-success",
  CANCELLED: "bg-danger",
};

const priorityTone: Record<Priority, string> = {
  URGENT: "text-danger",
  HIGH: "text-danger/80",
  MEDIUM: "text-warning",
  LOW: "text-muted",
  NONE: "text-muted",
};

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
        <span
          aria-hidden
          className={clsx("size-1.5 shrink-0 rounded-full", statusDot[status])}
        />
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
