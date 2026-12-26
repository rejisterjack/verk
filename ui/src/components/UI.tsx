import { useLocation } from "react-router-dom";
import { userMessage } from "../lib/api";
import { destinations } from "./navigation";
import { type ButtonHTMLAttributes, type ReactNode, useState, useId } from "react";
import { IconCheck, IconCopy, IconSpinner } from "./Icons";

/* ── Button ──────────────────────────────────────────────────────────────── */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";
export type ButtonSize = "xs" | "sm" | "md";

const BTN_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-foreground hover:opacity-92 shadow-card border border-transparent",
  secondary: "bg-overlay text-foreground border border-separator hover:bg-default shadow-card",
  subtle: "bg-surface text-foreground border border-separator/80 hover:bg-default",
  ghost:
    "bg-transparent text-muted border border-transparent hover:bg-default/70 hover:text-foreground",
  danger: "bg-danger-soft text-danger-soft-foreground border border-danger/25 hover:bg-danger/20",
};

const BTN_SIZES: Record<ButtonSize, string> = {
  xs: "h-6 gap-1 px-2 text-[11px] rounded-md",
  sm: "h-7 gap-1.5 px-2.5 text-[12px] rounded-md",
  md: "h-8 gap-1.5 px-3 text-[13px] rounded-md",
};

export function Button({
  variant = "secondary",
  size = "sm",
  loading = false,
  className = "",
  disabled,
  children,
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}) {
  return (
    <button
      className={`inline-flex items-center justify-center font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 ${BTN_VARIANTS[variant]} ${BTN_SIZES[size]} ${className}`}
      disabled={disabled || loading}
      type={type}
      {...rest}
    >
      {loading && <IconSpinner size={size === "xs" ? 11 : 13} />}
      {children}
    </button>
  );
}

/* ── Badge (soft semantic pairs, WCAG AA safe) ──────────────────────────── */

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-default text-muted border-separator/60",
  accent: "bg-accent-soft text-accent-soft-foreground border-accent/20",
  success: "bg-success-soft text-success-soft-foreground border-success/20",
  warning: "bg-warning-soft text-warning-soft-foreground border-warning/20",
  danger: "bg-danger-soft text-danger-soft-foreground border-danger/20",
};

export function Badge({
  tone = "neutral",
  mono = false,
  dot = false,
  className = "",
  children,
}: {
  tone?: BadgeTone;
  mono?: boolean;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const dotColor =
    tone === "accent"
      ? "bg-accent"
      : tone === "success"
        ? "bg-success"
        : tone === "warning"
          ? "bg-warning"
          : tone === "danger"
            ? "bg-danger"
            : "bg-muted";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${mono ? "font-mono" : ""} ${BADGE_TONES[tone]} ${className}`}
    >
      {dot && <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />}
      {children}
    </span>
  );
}

/* ── Avatar monogram ─────────────────────────────────────────────────────── */

const AVATAR_TONES = [
  "bg-accent-soft text-accent-soft-foreground border-accent/25",
  "bg-success-soft text-success-soft-foreground border-success/25",
  "bg-warning-soft text-warning-soft-foreground border-warning/25",
  "bg-danger-soft text-danger-soft-foreground border-danger/25",
  "bg-default text-foreground border-separator",
];

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function Avatar({
  name,
  size = "sm",
  className = "",
}: {
  name: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const safeName = (name || "?").trim();
  const initials = safeName
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  const tone = AVATAR_TONES[hashString(safeName) % AVATAR_TONES.length];
  const sizes = {
    xs: "h-4 w-4 text-[9px]",
    sm: "h-6 w-6 text-[10px]",
    md: "h-7 w-7 text-[11px]",
    lg: "h-10 w-10 text-sm",
  };
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border font-semibold ${sizes[size]} ${tone} ${className}`}
    >
      {initials || "?"}
    </span>
  );
}

/* ── Keyboard hint cap ───────────────────────────────────────────────────── */

export function Kbd({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={`inline-flex min-w-[18px] items-center justify-center rounded-sm border border-separator bg-surface px-1 py-0.5 font-mono text-[11px] font-medium leading-none text-muted ${className}`}
    >
      {children}
    </kbd>
  );
}

/* ── Switch (accessible toggle) ──────────────────────────────────────────── */

export function Switch({
  checked,
  onChange,
  label,
  description,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  id?: string;
}) {
  const generatedId = useId();
  id ??= generatedId;
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label
          className="block cursor-pointer text-[13px] font-medium text-foreground"
          htmlFor={id}
        >
          {label}
        </label>
        {description && <p className="mt-0.5 text-[12px] text-muted">{description}</p>}
      </div>
      <button
        aria-checked={checked}
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked ? "border-accent bg-accent" : "border-separator bg-default"
        }`}
        id={id}
        onClick={() => onChange(!checked)}
        role="switch"
        type="button"
      >
        <span
          aria-hidden="true"
          className={`inline-block h-3.5 w-3.5 rounded-full bg-overlay shadow-card transition-transform ${
            checked ? "translate-x-[18px]" : "translate-x-[2px]"
          }`}
        />
      </button>
    </div>
  );
}

/* ── CopyButton ──────────────────────────────────────────────────────────── */

export function CopyButton({
  value,
  label,
  size = "xs",
  className = "",
}: {
  value: string;
  label?: string;
  size?: ButtonSize;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      setFailed(false);
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setFailed(true);
    }
  };

  return (
    <Button
      aria-label={label ?? "Copy to clipboard"}
      className={className}
      onClick={() => void handleCopy()}
      size={size}
      title={copied ? "Copied" : (label ?? "Copy")}
      variant="ghost"
    >
      {copied ? <IconCheck className="text-success" size={12} /> : <IconCopy size={12} />}
      <span aria-live="polite">{failed ? "Copy failed" : copied ? "Copied" : label}</span>
    </Button>
  );
}

/* ── PageHeader (consistent toolbar height) ──────────────────────────────── */

export function Breadcrumb() {
  const path = useLocation().pathname.split("/").at(-1);
  const current = destinations.find((item) => item.path === path);
  if (!current || current.group === "More") return null;
  return (
    <span aria-hidden="true" className="crumb hidden items-center gap-2 text-[12px] text-muted">
      {current.group} <span className="text-muted">/</span>
    </span>
  );
}

export function LoadError({
  query,
}: {
  query: { error: unknown; refetch: () => Promise<unknown> };
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <h2 className="text-[15px] font-semibold">Couldn’t load this view</h2>
      <p className="max-w-xs text-muted">{userMessage(query.error)}</p>
      <Button onClick={() => void query.refetch()}>Try again</Button>
    </div>
  );
}

export function PageHeader({
  icon,
  title,
  count,
  actions,
}: {
  icon?: ReactNode;
  title: string;
  count?: number;
  actions?: ReactNode;
}) {
  return (
    <header className="section-header sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-separator bg-background">
      <div className="flex min-w-0 items-center gap-2.5">
        <Breadcrumb />
        {icon && <span className="text-muted">{icon}</span>}
        <h1 className="truncate text-[14px] font-semibold tracking-tight text-foreground">
          {title}
        </h1>
        {typeof count === "number" && (
          <span className="tabular-nums text-[11px] font-medium text-muted">{count}</span>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/* ── EmptyState ──────────────────────────────────────────────────────────── */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-view flex flex-col items-center justify-center px-5 py-10 text-center">
      <div className="empty-symbol mb-2">
        <div className="flex size-11 items-center justify-center rounded-lg border border-separator bg-overlay text-accent shadow-card">
          {icon}
        </div>
      </div>
      <h3 className="mt-3 text-[16px] font-semibold text-foreground">{title}</h3>
      <p className="mt-1.5 max-w-xs text-[13px] leading-relaxed text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ── Skeletons ───────────────────────────────────────────────────────────── */

export function SkeletonRows({ count = 5 }: { count?: number }) {
  return (
    <div className="space-y-1.5" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex h-[var(--row-h)] items-center gap-3 rounded-lg border border-separator/50 bg-overlay px-3"
        >
          <div className="verk-skeleton h-3.5 w-3.5 rounded-full" />
          <div className="verk-skeleton h-3 w-14 rounded-sm" />
          <div
            className="verk-skeleton h-3 flex-1 rounded-sm"
            style={{ maxWidth: `${55 + ((i * 17) % 30)}%` }}
          />
          <div className="verk-skeleton h-4 w-16 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/* ── Relative time formatting ────────────────────────────────────────────── */

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return iso.slice(0, 10);
  const diffSec = Math.floor((Date.now() - time) / 1000);
  if (diffSec < 45) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return iso.slice(0, 10);
}
