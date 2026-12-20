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
  ChatBubbleBottomCenterTextIcon,
  ClipboardDocumentListIcon,
  CircleStackIcon,
  CpuChipIcon,
  DocumentDuplicateIcon,
  KeyIcon,
  PaintBrushIcon,
  QueueListIcon,
  ShieldCheckIcon,
  SwatchIcon,
  TagIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import clsx from "clsx";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { useT } from "@/components/locale-provider";
import { SelectField } from "@/components/ui/select-field";

type SettingsLink = {
  key: string;
  path: string;
  matchPaths?: string[];
  label: MessageKey;
  rawLabel?: string;
  icon: ComponentType<{ className?: string }>;
  adminOnly?: boolean;
};

type SettingsGroup = {
  key: string;
  label: MessageKey;
  items: SettingsLink[];
};

const NAV_GROUPS: SettingsGroup[] = [
  {
    key: "preferences",
    label: "settings.group.preferences",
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
    ],
  },
  {
    key: "workspace",
    label: "settings.group.workspace",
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
        key: "ask",
        path: "/ask",
        label: "settings.ask",
        icon: ChatBubbleBottomCenterTextIcon,
        adminOnly: true,
      },
    ],
  },
  {
    key: "team",
    label: "settings.group.team",
    items: [
      {
        key: "views",
        path: "/views",
        label: "settings.views",
        icon: QueueListIcon,
      },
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
        key: "project-statuses",
        path: "/project-statuses",
        label: "settings.workflow",
        rawLabel: "Project statuses",
        icon: SwatchIcon,
        adminOnly: true,
      },
      {
        key: "automations",
        path: "/automations",
        label: "settings.automations",
        icon: BoltIcon,
        adminOnly: true,
      },
    ],
  },
  {
    key: "data",
    label: "settings.group.data",
    items: [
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
    ],
  },
  {
    key: "integrations",
    label: "settings.group.integrations",
    items: [
      {
        key: "api-keys",
        path: "/api-keys",
        matchPaths: ["/api-keys", "/api"],
        label: "settings.apiAndKeys",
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
        icon: ShieldCheckIcon,
        adminOnly: true,
      },
      {
        key: "agents",
        path: "/agents",
        label: "settings.agents",
        icon: CpuChipIcon,
        adminOnly: true,
      },
    ],
  },
  {
    key: "governance",
    label: "settings.group.governance",
    items: [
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
    ],
  },
];

function isRouteActive(pathname: string, base: string, item: SettingsLink) {
  const clean =
    pathname.endsWith("/") && pathname.length > 1
      ? pathname.slice(0, -1)
      : pathname;
  const targets = item.matchPaths ?? [item.path];

  return targets.some((path) => {
    const href = path === "" ? base : `${base}${path}`;

    return clean === href;
  });
}

export function SettingsNav({
  teamSlug,
  canAdmin = false,
}: {
  teamSlug: string;
  canAdmin?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useT();
  const base = `/t/${teamSlug}/settings`;

  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.adminOnly || canAdmin),
  })).filter((group) => group.items.length > 0);

  const flatItems = visibleGroups.flatMap((group) =>
    group.items.map((item) => ({
      ...item,
      groupLabel: t(group.label),
    })),
  );
  const activeItem =
    flatItems.find((item) => isRouteActive(pathname, base, item)) ??
    flatItems[0];

  return (
    <>
      {/* Mobile compact section picker */}
      <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-separator bg-background/95 px-4 py-2.5 backdrop-blur-md md:hidden">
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
              label: `${item.groupLabel} — ${item.rawLabel ?? t(item.label)}`,
            }))}
            size="sm"
            value={activeItem?.key ?? "general"}
            onChange={(key) => {
              const chosen = flatItems.find((item) => item.key === String(key));

              if (chosen) router.push(`${base}${chosen.path}`);
            }}
          />
        </div>
      </div>

      {/* Desktop grouped vertical rail */}
      <nav
        aria-label="Settings sections"
        className="verk-scroll-thin hidden w-52 shrink-0 flex-col gap-4 overflow-y-auto border-r border-separator bg-background/60 px-2.5 py-5 md:flex"
      >
        <div className="px-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            {t("nav.settings")}
          </span>
        </div>

        <div className="flex flex-col gap-4">
          {visibleGroups.map((group) => (
            <div key={group.key} className="space-y-1">
              <div className="px-2 text-[11px] font-medium text-muted">
                {t(group.label)}
              </div>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const href = `${base}${item.path}`;
                  const active = isRouteActive(pathname, base, item);
                  const Icon = item.icon;

                  return (
                    <li key={item.key}>
                      <NextLink
                        aria-current={active ? "page" : undefined}
                        className={clsx(
                          "flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] transition-colors",
                          active
                            ? "bg-default font-medium text-foreground"
                            : "text-muted hover:bg-default hover:text-foreground",
                        )}
                        href={href}
                      >
                        <Icon className="size-3.5 shrink-0" />
                        <span className="truncate">
                          {item.rawLabel ?? t(item.label)}
                        </span>
                      </NextLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>
    </>
  );
}
