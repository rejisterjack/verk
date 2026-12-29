import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 15, className = "", children, ...rest }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      fill="none"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.6}
      viewBox="0 0 16 16"
      width={size}
      {...rest}
    >
      {children}
    </svg>
  );
}

/* ── Signature Linear-style Status & Priority metadata ───────────────────── */

export type IssueStatus =
  | "BACKLOG"
  | "TODO"
  | "IN_PROGRESS"
  | "DONE"
  | "CANCELLED"
  | "TRIAGE"
  | "DUPLICATE";

export const WORKFLOW_STATUSES = [
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "DONE",
  "CANCELLED",
] as const;

export const PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"] as const;

export function statusLabel(status: string): string {
  switch (status.toUpperCase()) {
    case "BACKLOG":
      return "Backlog";
    case "TODO":
      return "Todo";
    case "IN_PROGRESS":
      return "In Progress";
    case "DONE":
      return "Done";
    case "CANCELLED":
    case "CANCELED":
      return "Cancelled";
    case "TRIAGE":
      return "Triage";
    case "DUPLICATE":
      return "Duplicate";
    default:
      return status
        .replace(/_/g, " ")
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

export function priorityLabel(priority: string): string {
  switch (priority.toUpperCase()) {
    case "URGENT":
      return "Urgent";
    case "HIGH":
      return "High";
    case "MEDIUM":
      return "Medium";
    case "LOW":
      return "Low";
    default:
      return "No priority";
  }
}

export function healthTone(
  health: string,
): "success" | "warning" | "danger" | "neutral" {
  switch (health.toUpperCase()) {
    case "ON_TRACK":
    case "HEALTHY":
    case "COMPLETED":
      return "success";
    case "AT_RISK":
    case "PAUSED":
      return "warning";
    case "OFF_TRACK":
    case "CANCELLED":
    case "CANCELED":
      return "danger";
    default:
      return "neutral";
  }
}

export function healthLabel(health: string): string {
  return health
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Signature status glyph (dashed backlog, hollow todo, partial progress, solid check done, X cancelled). */
export function StatusIcon({
  status,
  size = 14,
  className = "",
}: {
  status: string;
  size?: number;
  className?: string;
}) {
  const s = status.toUpperCase();
  if (s === "DONE" || s === "COMPLETED") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 text-success ${className}`}
        fill="none"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <circle cx="8" cy="8" fill="currentColor" r="6.5" />
        <path
          d="M5.2 8.2L7.1 10.1L10.9 6.1"
          stroke="var(--success-foreground)"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.75"
        />
      </svg>
    );
  }
  if (s === "IN_PROGRESS" || s === "STARTED") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 text-warning ${className}`}
        fill="none"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 3.5A4.5 4.5 0 0 1 12.5 8H8V3.5Z" fill="currentColor" />
        <path d="M8 12.5A4.5 4.5 0 0 1 3.5 8H8v4.5Z" fill="currentColor" opacity="0.25" />
      </svg>
    );
  }
  if (s === "TODO" || s === "UNSTARTED") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 text-foreground/70 ${className}`}
        fill="none"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }
  if (s === "CANCELLED" || s === "CANCELED") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 text-muted ${className}`}
        fill="none"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.4"
        />
      </svg>
    );
  }
  if (s === "TRIAGE") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 text-warning ${className}`}
        fill="none"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeDasharray="2.4 2" strokeWidth="1.5" />
        <circle cx="8" cy="8" fill="currentColor" r="2" />
      </svg>
    );
  }
  // Backlog / default
  return (
    <svg
      aria-hidden="true"
      className={`shrink-0 text-muted ${className}`}
      fill="none"
      height={size}
      viewBox="0 0 16 16"
      width={size}
    >
      <circle
        cx="8"
        cy="8"
        r="5.8"
        stroke="currentColor"
        strokeDasharray="2.2 2.2"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/** Signature priority signal bars (Urgent alert square, High 3 bars, Medium 2, Low 1, None dashes). */
export function PriorityIcon({
  priority,
  size = 14,
  className = "",
}: {
  priority: string;
  size?: number;
  className?: string;
}) {
  const p = priority.toUpperCase();
  if (p === "URGENT") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 text-danger ${className}`}
        fill="none"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <rect fill="currentColor" height="12" rx="2.5" width="12" x="2" y="2" />
        <path
          d="M8 5v3.8"
          stroke="var(--danger-foreground)"
          strokeLinecap="round"
          strokeWidth="1.8"
        />
        <circle cx="8" cy="11.2" fill="var(--danger-foreground)" r="0.95" />
      </svg>
    );
  }
  if (p === "HIGH") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 text-warning ${className}`}
        fill="none"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <rect fill="currentColor" height="4" rx="1" width="2.4" x="2.5" y="9.5" />
        <rect fill="currentColor" height="7" rx="1" width="2.4" x="6.8" y="6.5" />
        <rect fill="currentColor" height="10.5" rx="1" width="2.4" x="11.1" y="3" />
      </svg>
    );
  }
  if (p === "MEDIUM") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 text-foreground/75 ${className}`}
        fill="none"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <rect fill="currentColor" height="4" rx="1" width="2.4" x="2.5" y="9.5" />
        <rect fill="currentColor" height="7" rx="1" width="2.4" x="6.8" y="6.5" />
        <rect fill="currentColor" height="10.5" opacity="0.22" rx="1" width="2.4" x="11.1" y="3" />
      </svg>
    );
  }
  if (p === "LOW") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 text-muted ${className}`}
        fill="none"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <rect fill="currentColor" height="4" rx="1" width="2.4" x="2.5" y="9.5" />
        <rect fill="currentColor" height="7" opacity="0.22" rx="1" width="2.4" x="6.8" y="6.5" />
        <rect fill="currentColor" height="10.5" opacity="0.22" rx="1" width="2.4" x="11.1" y="3" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={`shrink-0 text-muted/70 ${className}`}
      fill="none"
      height={size}
      viewBox="0 0 16 16"
      width={size}
    >
      <rect fill="currentColor" height="1.6" rx="0.8" width="2.8" x="2.2" y="7.2" />
      <rect fill="currentColor" height="1.6" rx="0.8" width="2.8" x="6.6" y="7.2" />
      <rect fill="currentColor" height="1.6" rx="0.8" width="2.8" x="11" y="7.2" />
    </svg>
  );
}

/* ── Navigation & Action Icons ───────────────────────────────────────────── */

export const IconIssues = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5.5" />
    <circle cx="8" cy="8" fill="currentColor" r="1.5" stroke="none" />
  </Svg>
);

export const IconBoard = (p: IconProps) => (
  <Svg {...p}>
    <rect height="10.5" rx="1.5" width="3.2" x="1.8" y="2.75" />
    <rect height="7" rx="1.5" width="3.2" x="6.4" y="2.75" />
    <rect height="8.5" rx="1.5" width="3.2" x="11" y="2.75" />
  </Svg>
);

export const IconTriage = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.2 9.2L4.2 3.2h7.6l2 6v3.6a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1V9.2Z" />
    <path d="M2.2 9.2h3.4l1 1.8h2.8l1-1.8h3.4" />
  </Svg>
);

export const IconInbox = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2.2a3.8 3.8 0 0 1 3.8 3.8v2.6l1.2 2.1H3l1.2-2.1V6A3.8 3.8 0 0 1 8 2.2Z" />
    <path d="M6.6 12.6a1.5 1.5 0 0 0 2.8 0" />
  </Svg>
);

export const IconSearch = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.4 10.4L13.5 13.5" />
  </Svg>
);

export const IconCycles = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13 8a5 5 0 1 1-1.5-3.55" />
    <path d="M13 2.5v2.6h-2.6" />
  </Svg>
);

export const IconProjects = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2l5.2 3v6L8 14l-5.2-3V5L8 2Z" />
    <path d="M8 8l5.2-3M8 8L2.8 5M8 8v6" />
  </Svg>
);

export const IconRoadmap = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 4h5.5M5.5 8h7M4 12h6" />
    <circle cx="10.2" cy="4" r="1" fill="currentColor" stroke="none" />
    <circle cx="2.5" cy="8" r="1" fill="currentColor" stroke="none" />
    <circle cx="12.5" cy="12" r="1" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconInitiatives = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2l1.8 3.8L14 6.5l-3 3 .7 4.2L8 11.7l-3.7 2 .7-4.2-3-3 4.2-.7L8 2Z" />
  </Svg>
);

export const IconReleases = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2.2c2.2 1.2 3.8 3.8 3.8 6.8l-1.8 1.8H6L4.2 9c0-3 1.6-5.6 3.8-6.8Z" />
    <circle cx="8" cy="6.6" r="1.2" />
    <path d="M6.2 12.6L8 14l1.8-1.4" />
  </Svg>
);

export const IconViews = (p: IconProps) => (
  <Svg {...p}>
    <rect height="11" rx="1.8" width="11.5" x="2.25" y="2.5" />
    <path d="M2.25 6h11.5M6.25 6v7.5" />
  </Svg>
);

export const IconDocs = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 2.2h5.2L12.5 5.5v8.3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z" />
    <path d="M9 2.2v3.5h3.5M5.5 8.5h4.5M5.5 11h3.2" />
  </Svg>
);

export const IconCustomers = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6.2" cy="5.5" r="2.2" />
    <path d="M2.2 13c0-2.1 1.8-3.6 4-3.6s4 1.5 4 3.6" />
    <circle cx="11.2" cy="6.2" r="1.7" />
    <path d="M11.2 9.8c1.5 0 2.6 1.1 2.6 2.8" />
  </Svg>
);

export const IconInsights = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 13V9.5M6.2 13V6M9.8 13V7.5M13.5 13V3" strokeWidth="1.9" />
  </Svg>
);

export const IconAgents = (p: IconProps) => (
  <Svg {...p}>
    <rect height="8" rx="2" width="10.5" x="2.75" y="5" />
    <path d="M8 2.2v2.8M6 8.6v1M10 8.6v1M1.5 9h1.2M13.3 9h1.2" />
  </Svg>
);

export const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 4.2h10M6 4.2V2.8a.6.6 0 0 1 .6-.6h2.8a.6.6 0 0 1 .6.6v1.4M4.5 4.2l.6 8.6a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.6" />
  </Svg>
);

export const IconAccount = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="5.5" r="2.6" />
    <path d="M2.8 13.4c.5-2.6 2.6-4.2 5.2-4.2s4.7 1.6 5.2 4.2" />
  </Svg>
);

export const IconSettings = (p: IconProps) => (
  <Svg strokeWidth={1.35} {...p}>
    <path d="M7 1.3h2l.45 1.55 1.17.48 1.41-.77 1.41 1.41-.77 1.41.48 1.17L14.7 7v2l-1.55.45-.48 1.17.77 1.41-1.41 1.41-1.41-.77-1.17.48L9 14.7H7l-.45-1.55-1.17-.48-1.41.77-1.41-1.41.77-1.41-.48-1.17L1.3 9V7l1.55-.45.48-1.17-.77-1.41 1.41-1.41 1.41.77 1.17-.48Z" />
    <circle cx="8" cy="8" r="2.25" />
  </Svg>
);

export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3v10M3 8h10" />
  </Svg>
);

export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.2 8.4L6.4 11.6L12.8 4.8" />
  </Svg>
);

export const IconX = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
);

export const IconChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.2 6.2L8 10l3.8-3.8" />
  </Svg>
);

export const IconChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.2 4.2L10 8l-3.8 3.8" />
  </Svg>
);

export const IconSun = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="2.8" />
    <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
  </Svg>
);

export const IconMoon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12.7 9.8A5.2 5.2 0 1 1 6.2 3.3a4.2 4.2 0 0 0 6.5 6.5Z" />
  </Svg>
);

export const IconMonitor = (p: IconProps) => (
  <Svg {...p}>
    <rect height="8.5" rx="1.5" width="12" x="2" y="2.5" />
    <path d="M5.5 13.5h5M8 11v2.5" />
  </Svg>
);

export const IconSidebar = (p: IconProps) => (
  <Svg {...p}>
    <rect height="11" rx="1.8" width="12" x="2" y="2.5" />
    <path d="M6 2.5v11" />
  </Svg>
);

export const IconCopy = (p: IconProps) => (
  <Svg {...p}>
    <rect height="8.5" rx="1.4" width="7.5" x="5.5" y="5" />
    <path d="M10.5 5V3.9a1.4 1.4 0 0 0-1.4-1.4H4.4A1.4 1.4 0 0 0 3 3.9v6.2a1.4 1.4 0 0 0 1.4 1.4H5.5" />
  </Svg>
);

export const IconArchive = (p: IconProps) => (
  <Svg {...p}>
    <rect height="3" rx="0.8" width="12.5" x="1.75" y="2.5" />
    <path d="M3 5.5v7a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-7M6.2 8.8h3.6" />
  </Svg>
);

export const IconUndo = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.2 6.5h6.5a3.3 3.3 0 0 1 0 6.6H7.2" />
    <path d="M5.5 4L3 6.5L5.5 9" />
  </Svg>
);

export const IconMessage = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8a1.5 1.5 0 0 1 1.5 1.5v5.5A1.5 1.5 0 0 1 12 11H6l-3.5 2.5V4Z" />
  </Svg>
);

export const IconPaperclip = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12.2 7.5L7.4 12.3a2.8 2.8 0 0 1-4-4l5.6-5.6a1.9 1.9 0 0 1 2.7 2.7L6.2 10.9a1 1 0 0 1-1.4-1.4l4.7-4.7" />
  </Svg>
);

export const IconActivity = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 8.5h2.8l1.6-4.2 2.6 7.4 1.8-3.2H14" />
  </Svg>
);

export const IconUpload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 10.5V3M5 5.8L8 2.8l3 3M2.5 11.5v1a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1" />
  </Svg>
);

export const IconDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2.8v7.5M5 7.5L8 10.5l3-3M2.5 11.5v1a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1" />
  </Svg>
);

export const IconKey = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="5.4" cy="8" r="2.8" />
    <path d="M8.2 8H14M11.6 8v2.2M13.4 8v1.6" />
  </Svg>
);

export const IconShield = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2l5 2v4c0 3-2 5.2-5 6.2C5 13.2 3 11 3 8V4l5-2Z" />
    <path d="M5.8 8.1l1.5 1.5 3-3.1" />
  </Svg>
);

export const IconPalette = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2a6 6 0 1 0 0 12c1.1 0 1.8-.6 1.8-1.5 0-.6-.4-1.1-.4-1.6 0-.7.5-1.2 1.3-1.2H12a2 2 0 0 0 2-2A6 6 0 0 0 8 2Z" />
    <circle cx="5.3" cy="7.2" fill="currentColor" r="0.8" stroke="none" />
    <circle cx="8" cy="5.2" fill="currentColor" r="0.8" stroke="none" />
    <circle cx="10.7" cy="6.8" fill="currentColor" r="0.8" stroke="none" />
  </Svg>
);

export const IconLink = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.6 9.4l2.8-2.8M6.2 11.4l-1.1 1.1a2.4 2.4 0 0 1-3.4-3.4l1.9-1.9a2.4 2.4 0 0 1 3.4 0M9.8 4.6l1.1-1.1a2.4 2.4 0 0 1 3.4 3.4l-1.9 1.9a2.4 2.4 0 0 1-3.4 0" />
  </Svg>
);

export const IconExternal = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" />
  </Svg>
);

export const IconLogout = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.2 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2.7M10.5 5l3 3-3 3M6.2 8h7.3" />
  </Svg>
);

export const IconRefresh = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13 8a5 5 0 1 1-1.2-3.3M13 2.5v2.8h-2.8" />
  </Svg>
);

export const IconEye = (p: IconProps) => (
  <Svg {...p}>
    <path d="M1.8 8s2.3-4.2 6.2-4.2S14.2 8 14.2 8s-2.3 4.2-6.2 4.2S1.8 8 1.8 8Z" />
    <circle cx="8" cy="8" r="1.8" />
  </Svg>
);

export const IconEyeOff = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.2 2.2l11.6 11.6M6.5 4a6.4 6.4 0 0 1 1.5-.2c3.9 0 6.2 4.2 6.2 4.2a11.3 11.3 0 0 1-2.1 2.6M4.2 5.4A11 11 0 0 0 1.8 8s2.3 4.2 6.2 4.2c1 0 1.9-.2 2.7-.6" />
  </Svg>
);

export const IconCalendar = (p: IconProps) => (
  <Svg {...p}>
    <rect height="10.5" rx="1.5" width="11.5" x="2.25" y="3.2" />
    <path d="M2.25 6.4h11.5M5.2 1.8v2.4M10.8 1.8v2.4" />
  </Svg>
);

export const IconFilter = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.2 3.2h11.6L9.4 8.3v4.2l-2.8 1.3V8.3L2.2 3.2Z" />
  </Svg>
);

export const IconList = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 4h8M5.5 8h8M5.5 12h8" />
    <circle cx="2.8" cy="4" fill="currentColor" r="0.85" stroke="none" />
    <circle cx="2.8" cy="8" fill="currentColor" r="0.85" stroke="none" />
    <circle cx="2.8" cy="12" fill="currentColor" r="0.85" stroke="none" />
  </Svg>
);

export const IconBolt = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 1.8L3.4 9h4.1L7 14.2 12.6 7H8.5L9 1.8Z" />
  </Svg>
);

export const IconMenu = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 4.2h11M2.5 8h11M2.5 11.8h11" />
  </Svg>
);

export const IconKeyboard = (p: IconProps) => (
  <Svg {...p}>
    <rect height="9" rx="1.6" width="13" x="1.5" y="3.5" />
    <path d="M4.2 6.5h.6M6.8 6.5h.6M9.4 6.5h.6M11.6 6.5h.6M4.8 9.8h6.4" />
  </Svg>
);

export const IconUsers = IconCustomers;
export const IconDatabase = (p: IconProps) => (
  <Svg {...p}>
    <ellipse cx="8" cy="4" rx="5.2" ry="2" />
    <path d="M2.8 4v4c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2V4M2.8 8v4c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2V8" />
  </Svg>
);

export const IconSpinner = (p: IconProps) => (
  <svg
    aria-hidden="true"
    className={`shrink-0 animate-spin ${p.className ?? ""}`}
    fill="none"
    height={p.size ?? 14}
    viewBox="0 0 16 16"
    width={p.size ?? 14}
  >
    <circle cx="8" cy="8" opacity="0.25" r="6" stroke="currentColor" strokeWidth="1.8" />
    <path
      d="M14 8a6 6 0 0 0-6-6"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="1.8"
    />
  </svg>
);

export const IconClock = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5.8" />
    <path d="M8 4.8v3.5l2.4 1.5" />
  </Svg>
);

export const IconArrowRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 8h10M9 4l4 4-4 4" />
  </Svg>
);

export const IconPlay = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 3.2L12.5 8l-8 4.8V3.2Z" />
  </Svg>
);

export const IconPause = (p: IconProps) => (
  <Svg {...p}>
    <rect height="9.5" rx="0.8" width="2.6" x="4" y="3.25" />
    <rect height="9.5" rx="0.8" width="2.6" x="9.4" y="3.25" />
  </Svg>
);

export const IconSplit = (p: IconProps) => (
  <Svg {...p}>
    <rect height="10.5" rx="1.5" width="12" x="2" y="2.75" />
    <path d="M8 2.75v10.5" />
  </Svg>
);
