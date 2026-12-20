"use client";

import type { ComponentType } from "react";
import type { MessageKey } from "@/lib/i18n";

import {
  AdjustmentsHorizontalIcon,
  ArrowDownTrayIcon,
  ArrowsRightLeftIcon,
  ArrowUpTrayIcon,
  BellIcon,
  BoltIcon,
  BuildingOffice2Icon,
  ChatBubbleBottomCenterTextIcon,
  ChevronLeftIcon,
  CircleStackIcon,
  ClipboardDocumentListIcon,
  CpuChipIcon,
  DocumentDuplicateIcon,
  KeyIcon,
  MagnifyingGlassIcon,
  PaintBrushIcon,
  PlusIcon,
  QueueListIcon,
  ShieldCheckIcon,
  SwatchIcon,
  TagIcon,
  UserCircleIcon,
  UsersIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { useT } from "@/components/locale-provider";
import { SelectField } from "@/components/ui/select-field";

type TeamOption = { slug: string; name: string };

type SettingsLink = {
  key: string;
  /** Relative path under `/t/{teamSlug}/settings`, or absolute when `hrefFor` is set. */
  path?: string;
  hrefFor?: (teamSlug: string, workspaceSlug?: string | null) => string | null;
  matchPaths?: string[];
  label: MessageKey;
  rawLabel?: string;
  icon: ComponentType<{ className?: string }>;
  adminOnly?: boolean;
};

type SettingsGroup = {
  key: string;
  labelKey?: MessageKey;
  rawLabel: string;
  items: SettingsLink[];
};

/**
 * Linear-parity settings architecture:
 *   Preferences    → Appearance, Notifications, Account
 *   Issues         → Labels, Templates, Workflow, Views
 *   Projects       → Statuses
 *   Features       → Automations, Agents, Asks
 *   Administration → General, Members, API, Webhooks, Applications,
 *                    Audit log, System, Import, Export, Workspace
 */
const NAV_GROUPS: SettingsGroup[] = [
  {
    key: "preferences",
    labelKey: "settings.group.preferences",
    rawLabel: "Preferences",
    items: [
      {
        key: "appearance",
        path: "/appearance",
        label: "settings.appearance",
        icon: PaintBrushIcon,
      },
      {
        key: "notifications",
        path: "/notifications",
        label: "settings.notifications",
        icon: BellIcon,
      },
      {
        key: "account",
        hrefFor: (teamSlug) => `/account?team=${encodeURIComponent(teamSlug)}`,
        label: "settings.general",
        rawLabel: "Account",
        icon: UserCircleIcon,
      },
    ],
  },
  {
    key: "issues",
    rawLabel: "Issues",
    items: [
      {
        key: "labels",
        path: "/labels",
        label: "settings.labels",
        icon: TagIcon,
      },
      {
        key: "templates",
        path: "/templates",
        label: "settings.templates",
        icon: DocumentDuplicateIcon,
      },
      {
        key: "workflow",
        path: "/workflow",
        label: "settings.workflow",
        icon: SwatchIcon,
        adminOnly: true,
      },
      {
        key: "views",
        path: "/views",
        label: "settings.views",
        icon: QueueListIcon,
      },
    ],
  },
  {
    key: "projects",
    rawLabel: "Projects",
    items: [
      {
        key: "project-statuses",
        path: "/project-statuses",
        label: "settings.workflow",
        rawLabel: "Statuses",
        icon: SwatchIcon,
        adminOnly: true,
      },
    ],
  },
  {
    key: "features",
    rawLabel: "Features",
    items: [
      {
        key: "automations",
        path: "/automations",
        label: "settings.automations",
        icon: BoltIcon,
        adminOnly: true,
      },
      {
        key: "agents",
        path: "/agents",
        label: "settings.agents",
        icon: CpuChipIcon,
        adminOnly: true,
      },
      {
        key: "ask",
        path: "/ask",
        label: "settings.ask",
        rawLabel: "Asks",
        icon: ChatBubbleBottomCenterTextIcon,
        adminOnly: true,
      },
    ],
  },
  {
    key: "administration",
    rawLabel: "Administration",
    items: [
      {
        key: "general",
        path: "",
        label: "settings.general",
        icon: AdjustmentsHorizontalIcon,
      },
      {
        key: "members",
        path: "/members",
        label: "settings.members",
        icon: UsersIcon,
      },
      {
        key: "api-keys",
        path: "/api-keys",
        matchPaths: ["/api-keys", "/api"],
        label: "settings.apiAndKeys",
        rawLabel: "API",
        icon: KeyIcon,
      },
      {
        key: "webhooks",
        path: "/webhooks",
        label: "settings.webhooks",
        icon: ArrowsRightLeftIcon,
        adminOnly: true,
      },
      {
        key: "oauth",
        path: "/oauth",
        label: "settings.oauth",
        rawLabel: "Applications",
        icon: ShieldCheckIcon,
        adminOnly: true,
      },
      {
        key: "audit",
        path: "/audit",
        label: "settings.audit",
        icon: ClipboardDocumentListIcon,
        adminOnly: true,
      },
      {
        key: "system",
        path: "/system",
        label: "settings.system",
        icon: CircleStackIcon,
        adminOnly: true,
      },
      {
        key: "import",
        path: "/import",
        matchPaths: ["/import", "/import/csv"],
        label: "settings.import",
        icon: ArrowDownTrayIcon,
      },
      {
        key: "export",
        path: "/export",
        label: "settings.export",
        icon: ArrowUpTrayIcon,
      },
      {
        key: "workspace",
        hrefFor: (teamSlug, workspaceSlug) =>
          workspaceSlug
            ? `/w/${workspaceSlug}?team=${encodeURIComponent(teamSlug)}`
            : null,
        label: "settings.general",
        rawLabel: "Workspace",
        icon: BuildingOffice2Icon,
      },
    ],
  },
];

function resolveHref(
  item: SettingsLink,
  teamSlug: string,
  workspaceSlug?: string | null,
): string | null {
  if (item.hrefFor) return item.hrefFor(teamSlug, workspaceSlug);
  const base = `/t/${teamSlug}/settings`;

  return item.path === "" ? base : `${base}${item.path ?? ""}`;
}

function isRouteActive(pathname: string, base: string, item: SettingsLink) {
  if (item.hrefFor) return false;
  const clean =
    pathname.endsWith("/") && pathname.length > 1
      ? pathname.slice(0, -1)
      : pathname;
  const targets = item.matchPaths ?? [item.path ?? ""];

  return targets.some((path) => {
    const href = path === "" ? base : `${base}${path}`;

    return clean === href;
  });
}

function useVisibleGroups(
  teamSlug: string,
  canAdmin: boolean,
  workspaceSlug?: string | null,
) {
  const { t } = useT();

  return useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      key: group.key,
      label: group.labelKey ? t(group.labelKey) : group.rawLabel,
      items: group.items
        .filter((item) => !item.adminOnly || canAdmin)
        .map((item) => {
          const href = resolveHref(item, teamSlug, workspaceSlug);

          return href
            ? {
                ...item,
                href,
                text: item.rawLabel ?? t(item.label),
              }
            : null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null),
    })).filter((group) => group.items.length > 0);
  }, [canAdmin, t, teamSlug, workspaceSlug]);
}

/**
 * Full-height Linear-style Settings sidebar. Replaces the main `AppSidebar`
 * whenever the user is inside `/t/{teamSlug}/settings/*` so there is never
 * a cramped double sidebar.
 */
export function SettingsSidebar({
  teamSlug,
  teams = [],
  canAdmin = false,
  workspaceSlug,
  drawerOpen = false,
  onCloseDrawer,
}: {
  teamSlug: string;
  teams?: TeamOption[];
  canAdmin?: boolean;
  workspaceSlug?: string | null;
  drawerOpen?: boolean;
  onCloseDrawer?: () => void;
}) {
  const pathname = usePathname();
  const [query, setQuery] = useState("");
  const base = `/t/${teamSlug}/settings`;
  const visibleGroups = useVisibleGroups(teamSlug, canAdmin, workspaceSlug);

  const normalized = query.trim().toLowerCase();
  const filteredGroups = normalized
    ? visibleGroups
        .map((group) => ({
          ...group,
          items: group.items.filter(
            (item) =>
              item.text.toLowerCase().includes(normalized) ||
              group.label.toLowerCase().includes(normalized),
          ),
        }))
        .filter((group) => group.items.length > 0)
    : visibleGroups;

  const filteredTeams = normalized
    ? teams.filter((team) => team.name.toLowerCase().includes(normalized))
    : teams;

  return (
    <aside
      aria-label="Settings sidebar"
      className={clsx(
        "fixed inset-y-0 left-0 z-50 flex h-full min-h-0 w-[17.5rem] max-w-[85vw] flex-col gap-2 overflow-hidden border-r border-separator bg-surface px-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] pt-2.5 duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        drawerOpen
          ? "visible translate-x-0 transition-transform"
          : "invisible -translate-x-full transition-[transform,visibility] [transition-delay:0ms,200ms]",
        "lg:visible lg:static lg:z-auto lg:w-[var(--sidebar-w)] lg:max-w-none lg:shrink-0 lg:translate-x-0 lg:border-r-0 lg:pb-2.5 lg:transition-none",
      )}
      id="verk-sidebar"
    >
      {/* Top row: Back to app + mobile close */}
      <div className="flex items-center gap-1">
        <NextLink
          className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-[13px] font-medium text-foreground transition-colors hover:bg-default"
          href={`/t/${teamSlug}/issues`}
          onClick={() => onCloseDrawer?.()}
        >
          <ChevronLeftIcon className="size-3.5 shrink-0 text-muted" />
          <span className="truncate">Back to app</span>
        </NextLink>
        <Button
          isIconOnly
          aria-label="Close navigation"
          className="size-7 shrink-0 lg:hidden"
          id="verk-sidebar-close"
          size="sm"
          variant="ghost"
          onPress={() => onCloseDrawer?.()}
        >
          <XMarkIcon className="size-4" />
        </Button>
      </div>

      {/* Live filter search (Linear style) */}
      <div className="relative px-0.5">
        <MagnifyingGlassIcon
          aria-hidden
          className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted"
        />
        <input
          aria-label="Search settings"
          autoComplete="off"
          className="h-7 w-full rounded-md border border-separator bg-background/80 pl-7 pr-6 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
          name="settings-search"
          placeholder="Search…"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setQuery("");
          }}
        />
        {query ? (
          <button
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-foreground"
            type="button"
            onClick={() => setQuery("")}
          >
            <XMarkIcon className="size-3" />
          </button>
        ) : null}
      </div>

      {/* Grouped settings links */}
      <nav
        aria-label="Settings sections"
        className="verk-scroll-thin flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-0.5 py-1"
      >
        {filteredGroups.map((group) => (
          <div key={group.key} className="space-y-0.5">
            <div className="px-2 pb-0.5 text-[11px] font-medium text-muted">
              {group.label}
            </div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isRouteActive(pathname, base, item);
                const Icon = item.icon;

                return (
                  <li key={item.key}>
                    <NextLink
                      aria-current={active ? "page" : undefined}
                      className={clsx(
                        "flex h-7 items-center gap-2 rounded-md px-2 text-[13px] transition-colors",
                        active
                          ? "bg-default font-medium text-foreground"
                          : "text-muted hover:bg-default/70 hover:text-foreground",
                      )}
                      href={item.href}
                      onClick={() => onCloseDrawer?.()}
                    >
                      <Icon className="size-3.5 shrink-0" />
                      <span className="truncate">{item.text}</span>
                    </NextLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}

        {/* Your teams section (Linear style) */}
        {filteredTeams.length > 0 || !normalized ? (
          <div className="space-y-0.5 border-t border-separator/60 pt-3">
            <div className="px-2 pb-0.5 text-[11px] font-medium text-muted">
              Your teams
            </div>
            <ul className="space-y-0.5">
              {filteredTeams.map((team) => {
                const activeTeam =
                  team.slug === teamSlug &&
                  (pathname === base || pathname === `${base}/`);
                const initial =
                  team.name.trim().charAt(0).toUpperCase() || "T";

                return (
                  <li key={team.slug}>
                    <NextLink
                      className={clsx(
                        "flex h-7 items-center gap-2 rounded-md px-2 text-[13px] transition-colors",
                        activeTeam
                          ? "bg-default font-medium text-foreground"
                          : "text-muted hover:bg-default/70 hover:text-foreground",
                      )}
                      href={`/t/${team.slug}/settings`}
                      onClick={() => onCloseDrawer?.()}
                    >
                      <span
                        aria-hidden
                        className="flex size-4 shrink-0 items-center justify-center rounded bg-accent text-[11px] font-semibold text-accent-foreground"
                      >
                        {initial}
                      </span>
                      <span className="truncate">{team.name}</span>
                    </NextLink>
                  </li>
                );
              })}
              {!normalized ? (
                <li>
                  <NextLink
                    className="flex h-7 items-center gap-2 rounded-md px-2 text-[13px] text-muted transition-colors hover:bg-default/70 hover:text-foreground"
                    href="/onboarding"
                    onClick={() => onCloseDrawer?.()}
                  >
                    <PlusIcon className="size-3.5 shrink-0" />
                    <span className="truncate">Create a team</span>
                  </NextLink>
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}

        {filteredGroups.length === 0 && filteredTeams.length === 0 ? (
          <p className="px-2 py-4 text-[12px] text-muted">
            No settings match “{query}”.
          </p>
        ) : null}
      </nav>
    </aside>
  );
}

/**
 * Compact top section picker shown ONLY below `lg` viewports.
 * On desktop (`lg:`), `AppSidebar` transforms into `SettingsSidebar` so there
 * is never a duplicate rail inside the settings panel.
 */
export function SettingsNav({
  teamSlug,
  canAdmin = false,
  workspaceSlug,
}: {
  teamSlug: string;
  canAdmin?: boolean;
  workspaceSlug?: string | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useT();
  const base = `/t/${teamSlug}/settings`;

  const visibleGroups = useVisibleGroups(teamSlug, canAdmin, workspaceSlug);
  const flatItems = visibleGroups.flatMap((group) =>
    group.items.map((item) => ({
      ...item,
      groupLabel: group.label,
    })),
  );
  const activeItem =
    flatItems.find((item) => isRouteActive(pathname, base, item)) ??
    flatItems[0];

  return (
    <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-separator bg-background/95 px-4 py-2.5 backdrop-blur-md lg:hidden">
      <NextLink
        aria-label="Back to app"
        className="flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] font-medium text-muted hover:bg-default hover:text-foreground"
        href={`/t/${teamSlug}/issues`}
      >
        <ChevronLeftIcon className="size-3.5" />
        <span className="hidden sm:inline">App</span>
      </NextLink>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
        {t("nav.settings")}
      </span>
      <div className="min-w-0 flex-1">
        <SelectField
          hideLabel
          aria-label="Settings section"
          label="Settings section"
          name="settings-section"
          options={flatItems.map((item) => ({
            id: item.key,
            label: `${item.groupLabel} — ${item.text}`,
          }))}
          size="sm"
          value={activeItem?.key ?? "general"}
          onChange={(key) => {
            const chosen = flatItems.find((item) => item.key === String(key));

            if (chosen) router.push(chosen.href);
          }}
        />
      </div>
    </div>
  );
}
