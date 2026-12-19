"use client";

import type { MessageKey } from "@/lib/i18n";

import {
  ArrowPathIcon,
  ArrowRightStartOnRectangleIcon,
  BookOpenIcon,
  BuildingOffice2Icon,
  ChartBarSquareIcon,
  ChevronDownIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  EllipsisHorizontalIcon,
  FlagIcon,
  FolderIcon,
  FunnelIcon,
  InboxIcon,
  MagnifyingGlassIcon,
  MapIcon,
  PlusIcon,
  PresentationChartLineIcon,
  QuestionMarkCircleIcon,
  QueueListIcon,
  RocketLaunchIcon,
  Squares2X2Icon,
  UserCircleIcon,
  UserGroupIcon,
  UserIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { useKeyboardShell } from "@/components/app/keyboard-shell";
import { useSidebarDrawer } from "@/components/app/sidebar-drawer";
import { useT } from "@/components/locale-provider";
import { logoutAction } from "@/lib/actions/auth";
import {
  moveFavoriteToFolderAction,
  reorderFavoritesAction,
} from "@/lib/actions/favorites";

type TeamOption = { slug: string; name: string };
type ViewOption = { id: string; name: string };

function TeamSwitcher({
  teams,
  teamSlug,
  workspaceSlug,
  canManage,
}: {
  teams: TeamOption[];
  teamSlug: string;
  workspaceSlug?: string | null;
  canManage: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const current = teams.find((t) => t.slug === teamSlug) ?? teams[0];
  const initial =
    (current?.name ?? "Team").trim().charAt(0).toUpperCase() || "T";

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative min-w-0">
      <Button
        aria-controls={listId}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="h-8 w-full min-w-0 justify-start gap-2 rounded-md px-1.5 text-left font-normal hover:bg-default"
        variant="ghost"
        onPress={() => setOpen((value) => !value)}
      >
        <span
          aria-hidden
          className="flex size-5 shrink-0 items-center justify-center rounded-md bg-accent text-[10px] font-bold text-accent-foreground"
        >
          {initial}
        </span>
        <span className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold tracking-tight text-foreground">
          {current?.name ?? "Team"}
        </span>
        <ChevronDownIcon
          className={clsx(
            "size-3.5 shrink-0 text-muted transition-transform",
            open && "rotate-180",
          )}
        />
      </Button>
      {open ? (
        <ul
          aria-label="Teams"
          className="absolute inset-x-0 top-[calc(100%+4px)] z-50 overflow-hidden rounded-lg border border-separator bg-background py-1 shadow-lg"
          id={listId}
          role="listbox"
        >
          {teams.map((team) => {
            const selected = team.slug === teamSlug;
            const letter = team.name.trim().charAt(0).toUpperCase() || "T";

            return (
              <li key={team.slug} aria-selected={selected} role="option">
                <Button
                  className={clsx(
                    "h-auto w-full min-w-0 justify-start gap-2 rounded-none px-2.5 py-1.5 text-left text-[13px] font-normal",
                    selected
                      ? "bg-accent-soft text-accent-soft-foreground"
                      : "text-foreground hover:bg-default",
                  )}
                  variant="ghost"
                  onPress={() => {
                    setOpen(false);
                    if (team.slug !== teamSlug) {
                      router.push(`/t/${team.slug}/issues`);
                    }
                  }}
                >
                  <span
                    aria-hidden
                    className="flex size-5 shrink-0 items-center justify-center rounded-md bg-default text-[10px] font-semibold"
                  >
                    {letter}
                  </span>
                  <span
                    className="min-w-0 flex-1 truncate text-left font-medium"
                    title={team.name}
                  >
                    {team.name}
                  </span>
                  {selected ? (
                    <span className="text-[11px] font-medium text-accent">
                      Current
                    </span>
                  ) : null}
                </Button>
              </li>
            );
          })}
          <li className="mt-1 border-t border-separator pt-1" role="none">
            <Button
              className="h-auto w-full justify-start gap-2 rounded-none px-2.5 py-1.5 text-left text-[12px] font-medium text-muted hover:bg-default hover:text-foreground"
              variant="ghost"
              onPress={() => {
                setOpen(false);
                router.push("/onboarding");
              }}
            >
              <PlusIcon className="size-3.5 shrink-0" />
              <span>New team</span>
            </Button>
          </li>
          <li className="mt-1 border-t border-separator pt-1" role="none">
            {workspaceSlug ? (
              <NextLink
                className="flex items-center gap-2 px-2.5 py-1.5 text-[12px] text-foreground hover:bg-default"
                href={`/w/${workspaceSlug}?team=${teamSlug}`}
                onClick={() => setOpen(false)}
              >
                <BuildingOffice2Icon className="size-3.5 shrink-0 text-muted" />
                <span>Workspace settings</span>
              </NextLink>
            ) : null}
            {canManage ? (
              <NextLink
                className="flex items-center gap-2 px-2.5 py-1.5 text-[12px] text-foreground hover:bg-default"
                href={`/t/${teamSlug}/settings/members`}
                onClick={() => setOpen(false)}
              >
                <UserGroupIcon className="size-3.5 shrink-0 text-muted" />
                <span>Invite and manage members</span>
              </NextLink>
            ) : null}
            <NextLink
              className="flex items-center gap-2 px-2.5 py-1.5 text-[12px] text-foreground hover:bg-default"
              href={`/account?team=${teamSlug}`}
              onClick={() => setOpen(false)}
            >
              <UserCircleIcon className="size-3.5 shrink-0 text-muted" />
              <span>Account</span>
            </NextLink>
          </li>
        </ul>
      ) : null}
    </div>
  );
}

const NAV_LABEL_KEYS: Record<string, MessageKey> = {
  Inbox: "nav.inbox",
  "My issues": "nav.myIssues",
  Issues: "nav.issues",
  Cycles: "nav.cycles",
  Projects: "nav.projects",
  Triage: "nav.triage",
  Drafts: "nav.drafts",
  Initiatives: "nav.initiatives",
  Roadmap: "nav.roadmap",
  Timeline: "nav.timeline",
  Calendar: "nav.calendar",
  Dashboards: "nav.dashboards",
  Insights: "nav.insights",
  Releases: "nav.releases",
  Settings: "nav.settings",
};

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  match?: () => boolean;
};

function NavLink({
  item,
  indent = false,
  nested = false,
}: {
  item: NavItem;
  indent?: boolean;
  nested?: boolean;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const { t } = useT();
  const Icon = item.icon;
  const labelKey = NAV_LABEL_KEYS[item.label];
  const label = labelKey ? t(labelKey) : item.label;
  const active = item.match
    ? item.match()
    : pathname.startsWith(item.href.split("?")[0]!);

  void search;

  // Keep the active route visible in the nav: with every section expanded the
  // list overflows, and a freshly navigated item could sit clipped at the edge.
  const ref = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active, pathname]);

  return (
    <NextLink
      ref={ref}
      aria-current={active ? "page" : undefined}
      className={clsx(
        "flex items-center gap-2 rounded-md py-1.5 transition-colors",
        nested
          ? "px-2 pl-8 text-[12px]"
          : indent
            ? "px-2 pl-4 text-[13px]"
            : "px-2 text-[13px]",
        active
          ? "bg-accent-soft font-medium text-accent-soft-foreground"
          : "text-muted hover:bg-default hover:text-foreground",
      )}
      href={item.href}
    >
      {!nested ? <Icon className="size-3.5 shrink-0" /> : null}
      <span className="flex-1 truncate">{label}</span>
      {item.badge ? (
        <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold leading-none tabular-nums text-accent-soft-foreground">
          {item.badge}
        </span>
      ) : null}
    </NextLink>
  );
}

function Section({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-0.5 pt-1">
      <Button
        aria-expanded={open}
        className="h-auto w-full justify-start gap-1 rounded-md px-1.5 py-1 text-left text-[11px] font-semibold uppercase tracking-wider text-muted hover:text-foreground"
        size="sm"
        variant="ghost"
        onPress={onToggle}
      >
        <ChevronDownIcon
          className={clsx(
            "size-3 shrink-0 transition-transform",
            !open && "-rotate-90",
          )}
        />
        <span className="truncate">{title}</span>
      </Button>
      {open ? <div className="space-y-0.5">{children}</div> : null}
    </div>
  );
}

export type FavoriteLink = {
  id: string;
  kind: string;
  label: string;
  href: string;
  folder: string | null;
};

const FAVORITE_KIND_LABEL: Record<string, string> = {
  issue: "Issue",
  project: "Project",
  cycle: "Cycle",
  doc: "Doc",
  view: "View",
  initiative: "Initiative",
};

function moveId(ids: string[], from: number, to: number): string[] {
  if (from < 0 || to < 0 || from >= ids.length || to >= ids.length) return ids;
  const next = [...ids];
  const [item] = next.splice(from, 1);

  next.splice(to, 0, item!);

  return next;
}

function FavoriteRow({
  link,
  index,
  total,
  onMove,
  onFolder,
}: {
  link: FavoriteLink;
  index: number;
  total: number;
  onMove: (from: number, to: number) => void;
  onFolder: (id: string, folder: string | null) => void;
}) {
  const [menu, setMenu] = useState(false);

  return (
    <div className="group relative flex items-center">
      <NextLink
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 pl-4 text-[13px] text-muted transition-colors hover:bg-default hover:text-foreground"
        href={link.href}
        title={`${FAVORITE_KIND_LABEL[link.kind] ?? link.kind}: ${link.label}`}
      >
        <span className="truncate">{link.label}</span>
      </NextLink>
      <Button
        isIconOnly
        aria-expanded={menu}
        aria-label={`Options for ${link.label}`}
        className="absolute right-1 hidden size-5 rounded p-0 text-muted hover:text-foreground group-hover:flex focus:flex"
        size="sm"
        variant="ghost"
        onPress={() => setMenu((open) => !open)}
      >
        <EllipsisHorizontalIcon className="size-3.5" />
      </Button>
      {menu ? (
        <div
          className="absolute right-1 top-full z-30 w-40 rounded-md border border-separator bg-background p-1 text-[12px] shadow-lg"
          role="menu"
        >
          <Button
            className="block h-auto w-full justify-start rounded px-2 py-1 text-left text-[12px] font-normal"
            isDisabled={index === 0}
            size="sm"
            variant="ghost"
            onPress={() => {
              onMove(index, index - 1);
              setMenu(false);
            }}
          >
            Move up
          </Button>
          <Button
            className="block h-auto w-full justify-start rounded px-2 py-1 text-left text-[12px] font-normal"
            isDisabled={index === total - 1}
            size="sm"
            variant="ghost"
            onPress={() => {
              onMove(index, index + 1);
              setMenu(false);
            }}
          >
            Move down
          </Button>
          <Button
            className="block h-auto w-full justify-start rounded px-2 py-1 text-left text-[12px] font-normal"
            size="sm"
            variant="ghost"
            onPress={() => {
              const name = window.prompt(
                "Folder name (leave empty for none)",
                link.folder ?? "",
              );

              if (name !== null) onFolder(link.id, name.trim() || null);
              setMenu(false);
            }}
          >
            {link.folder ? "Change folder…" : "Move to folder…"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function FavoritesSection({
  teamSlug,
  favorites,
}: {
  teamSlug: string;
  favorites: FavoriteLink[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const [order, setOrder] = useState<string[] | null>(null);

  const byId = new Map(favorites.map((link) => [link.id, link]));
  const ids = (order ?? favorites.map((link) => link.id)).filter((id) =>
    byId.has(id),
  );
  const ordered = ids.map((id) => byId.get(id)!);
  const folders = [
    ...new Set(ordered.flatMap((link) => (link.folder ? [link.folder] : []))),
  ];
  const loose = ordered.filter((link) => !link.folder);

  async function move(from: number, to: number) {
    const next = moveId(ids, from, to);

    setOrder(next);
    await reorderFavoritesAction(teamSlug, next);
    setOrder(null);
    router.refresh();
  }

  async function setFolder(id: string, folder: string | null) {
    await moveFavoriteToFolderAction(teamSlug, id, folder);
    router.refresh();
  }

  if (!favorites.length) return null;

  return (
    <Section open={open} title="Favorites" onToggle={() => setOpen((v) => !v)}>
      {loose.map((link) => (
        <FavoriteRow
          key={link.id}
          index={ids.indexOf(link.id)}
          link={link}
          total={ids.length}
          onFolder={setFolder}
          onMove={move}
        />
      ))}
      {folders.map((folder) => {
        const items = ordered.filter((link) => link.folder === folder);
        const isClosed = closed.has(folder);

        return (
          <div key={folder} className="space-y-0.5">
            <Button
              aria-expanded={!isClosed}
              className="h-auto w-full justify-start gap-1 rounded-md px-2 py-1 pl-3 text-left text-[12px] font-medium text-muted hover:text-foreground"
              size="sm"
              variant="ghost"
              onPress={() =>
                setClosed((prev) => {
                  const next = new Set(prev);

                  if (next.has(folder)) next.delete(folder);
                  else next.add(folder);

                  return next;
                })
              }
            >
              <ChevronDownIcon
                className={clsx("size-3 shrink-0", isClosed && "-rotate-90")}
              />
              <span className="truncate">{folder}</span>
              <span className="ml-auto text-[11px] tabular-nums">
                {items.length}
              </span>
            </Button>
            {isClosed
              ? null
              : items.map((link) => (
                  <FavoriteRow
                    key={link.id}
                    index={ids.indexOf(link.id)}
                    link={link}
                    total={ids.length}
                    onFolder={setFolder}
                    onMove={move}
                  />
                ))}
          </div>
        );
      })}
    </Section>
  );
}

export function AppSidebar({
  triageEnabled = true,
  teamSlug,
  teams,
  role,
  views = [],
  favorites,
  inboxCount = 0,
  workspaceSlug,
  teamName,
}: {
  triageEnabled?: boolean;
  teamSlug: string;
  teams: TeamOption[];
  role: string;
  views?: ViewOption[];
  favorites?: FavoriteLink[];
  inboxCount?: number;
  workspaceSlug?: string | null;
  teamName?: string;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const shell = useKeyboardShell();
  const drawer = useSidebarDrawer();
  const { t } = useT();
  const base = `/t/${teamSlug}`;
  const isGuest = role === "GUEST";

  // Move focus into the drawer when it opens. Desktop never opens it — the
  // sidebar is a static column there and the toggle button is hidden.
  useEffect(() => {
    if (!drawer.open) return;

    const frame = requestAnimationFrame(() => {
      document.getElementById("verk-sidebar-close")?.focus();
    });

    return () => cancelAnimationFrame(frame);
  }, [drawer.open]);

  const planningActive =
    pathname.startsWith(`${base}/initiatives`) ||
    pathname.startsWith(`${base}/roadmap`) ||
    pathname.startsWith(`${base}/timeline`) ||
    pathname.startsWith(`${base}/dashboards`) ||
    pathname.startsWith(`${base}/insights`) ||
    pathname.startsWith(`${base}/releases`);

  const toolsActive =
    pathname.startsWith(`${base}/docs`) ||
    pathname.startsWith(`${base}/customers`);

  const [teamOpen, setTeamOpen] = useState(true);
  // Linear's sidebar shows the workspace-level section open; collapsing it is remembered
  // for the session only.
  const [planningManualOpen, setPlanningManualOpen] = useState(true);
  const [toolsManualOpen, setToolsManualOpen] = useState(false);
  const [favOpen, setFavOpen] = useState(true);

  const planningOpen = planningActive || planningManualOpen;
  const toolsOpen = toolsActive || toolsManualOpen;
  const useFavorites = favorites !== undefined;

  const topLinks: NavItem[] = [
    ...(!isGuest
      ? [
          {
            href: `${base}/inbox`,
            label: "Inbox",
            icon: InboxIcon,
            badge: inboxCount || undefined,
          } satisfies NavItem,
        ]
      : []),
    {
      href: `${base}/my-issues/assigned`,
      label: "My issues",
      icon: UserIcon,
      match: () =>
        pathname.startsWith(`${base}/my-issues/`) ||
        (pathname.startsWith(`${base}/issues`) &&
          search.get("assignee") === "me"),
    },
  ];

  const teamLinks: NavItem[] = [
    {
      href: `${base}/issues`,
      label: "Issues",
      icon: QueueListIcon,
      match: () =>
        pathname.startsWith(`${base}/issues`) &&
        search.get("assignee") !== "me",
    },
    ...(!isGuest
      ? ([
          {
            href: `${base}/cycles`,
            label: "Cycles",
            icon: ArrowPathIcon,
            match: () =>
              pathname.startsWith(`${base}/cycles`) && !search.get("scope"),
          },
          {
            href: `${base}/cycles?scope=current`,
            label: "Current",
            icon: ArrowPathIcon,
            match: () =>
              pathname.startsWith(`${base}/cycles`) &&
              search.get("scope") === "current",
          },
          {
            href: `${base}/cycles?scope=upcoming`,
            label: "Upcoming",
            icon: ArrowPathIcon,
            match: () =>
              pathname.startsWith(`${base}/cycles`) &&
              search.get("scope") === "upcoming",
          },
          {
            href: `${base}/projects`,
            label: "Projects",
            icon: FolderIcon,
          },
          ...(triageEnabled
            ? [{ href: `${base}/triage`, label: "Triage", icon: FunnelIcon }]
            : []),
          {
            href: `${base}/drafts`,
            label: "Drafts",
            icon: DocumentTextIcon,
          },
        ] satisfies NavItem[])
      : []),
  ];

  const planningLinks: NavItem[] = [
    ...(!isGuest
      ? ([
          {
            href: `${base}/settings/views`,
            label: "Views",
            icon: FunnelIcon,
            match: () => pathname.startsWith(`${base}/settings/views`),
          },
        ] satisfies NavItem[])
      : []),
    {
      href: `${base}/initiatives`,
      label: "Initiatives",
      icon: FlagIcon,
    },
    {
      href: `${base}/roadmap`,
      label: "Roadmap",
      icon: MapIcon,
    },
    {
      href: `${base}/timeline`,
      label: "Timeline",
      icon: ChartBarSquareIcon,
    },
    {
      href: `${base}/dashboards`,
      label: "Dashboards",
      icon: Squares2X2Icon,
    },
    {
      href: `${base}/insights`,
      label: "Insights",
      icon: PresentationChartLineIcon,
    },
    {
      href: `${base}/releases`,
      label: "Releases",
      icon: RocketLaunchIcon,
    },
  ];

  // Calendar and Intake are no longer in the sidebar (ADR 0017): Linear has neither. Their
  // pages still answer at /calendar and /intake.
  const toolLinks: NavItem[] = [
    {
      href: `${base}/docs`,
      label: "Docs",
      icon: BookOpenIcon,
    },
    ...(!isGuest
      ? ([
          {
            href: `${base}/customers`,
            label: "Customers",
            icon: UserGroupIcon,
          },
        ] satisfies NavItem[])
      : []),
  ];

  const settingsItem: NavItem = {
    href: `${base}/settings`,
    label: "Settings",
    icon: Cog6ToothIcon,
    match: () => pathname.startsWith(`${base}/settings`),
  };

  return (
    <aside
      aria-label="Sidebar"
      className={clsx(
        "fixed inset-y-0 left-0 z-50 flex h-full min-h-0 w-[17.5rem] max-w-[85vw] flex-col gap-2 overflow-hidden border-r border-separator bg-surface px-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] pt-2.5 duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        drawer.open
          ? "visible translate-x-0 transition-transform"
          : "invisible -translate-x-full transition-[transform,visibility] [transition-delay:0ms,200ms]",
        "lg:visible lg:static lg:z-auto lg:w-[var(--sidebar-w)] lg:max-w-none lg:shrink-0 lg:translate-x-0 lg:pb-2.5 lg:transition-none",
      )}
      id="verk-sidebar"
    >
      {/* Team switcher + mobile drawer close */}
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <TeamSwitcher
            canManage={role === "ADMIN" || role === "OWNER"}
            teamSlug={teamSlug}
            teams={teams}
            workspaceSlug={workspaceSlug}
          />
        </div>
        <Button
          isIconOnly
          aria-label="Close navigation"
          className="size-7 shrink-0 lg:hidden"
          id="verk-sidebar-close"
          size="sm"
          variant="ghost"
          onPress={() => drawer.setOpen(false)}
        >
          <XMarkIcon className="size-4" />
        </Button>
      </div>

      {/* Search + Quick create */}
      <div className="flex items-center gap-1.5">
        <Button
          className="h-7 min-w-0 flex-1 justify-start rounded-md border border-separator bg-background px-2 text-[12px] text-muted shadow-sm hover:text-foreground"
          size="sm"
          variant="secondary"
          onPress={() => shell.openCommand()}
        >
          <MagnifyingGlassIcon className="mr-1.5 size-3.5 shrink-0" />
          <span className="truncate">Search</span>
          <kbd className="ml-auto hidden rounded border border-separator bg-surface px-1 font-sans text-[11px] text-muted sm:inline">
            ⌘K
          </kbd>
        </Button>
        {!isGuest ? (
          <Button
            isIconOnly
            aria-label="New issue"
            className="size-7 shrink-0"
            size="sm"
            variant="primary"
            onPress={() => shell.openCreate()}
          >
            <PlusIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>

      {/* Main scrollable navigation */}
      <div className="verk-scroll-thin flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
        <nav aria-label="Primary" className="flex flex-col gap-0.5">
          {topLinks.map((item) => (
            <NavLink key={item.label + item.href} item={item} />
          ))}
        </nav>

        {useFavorites ? (
          <FavoritesSection favorites={favorites} teamSlug={teamSlug} />
        ) : null}

        {!useFavorites && views.length ? (
          <Section
            open={favOpen}
            title="Favorites"
            onToggle={() => setFavOpen((v) => !v)}
          >
            {views.map((v) => (
              <NextLink
                key={v.id}
                className="flex items-center gap-2 rounded-md px-2 py-1 pl-4 text-[13px] text-muted transition-colors hover:bg-default hover:text-foreground"
                href={`${base}/issues?view=${v.id}`}
              >
                <span className="truncate">{v.name}</span>
              </NextLink>
            ))}
          </Section>
        ) : null}

        <Section
          open={teamOpen}
          title={teamName ?? "Team"}
          onToggle={() => setTeamOpen((v) => !v)}
        >
          {teamLinks.map((item) => (
            <NavLink
              key={item.label + item.href}
              indent
              item={item}
              nested={item.label === "Current" || item.label === "Upcoming"}
            />
          ))}
        </Section>

        <Section
          open={planningOpen}
          title="Workspace"
          onToggle={() => setPlanningManualOpen((v) => !v)}
        >
          {planningLinks.map((item) => (
            <NavLink key={item.label + item.href} indent item={item} />
          ))}
        </Section>

        <Section
          open={toolsOpen}
          title="More"
          onToggle={() => setToolsManualOpen((v) => !v)}
        >
          {toolLinks.map((item) => (
            <NavLink key={item.label + item.href} indent item={item} />
          ))}
        </Section>
      </div>

      {/* Utility & Account Footer */}
      <div className="shrink-0 space-y-1 border-t border-separator pt-2">
        {!isGuest ? <NavLink item={settingsItem} /> : null}

        <div className="flex items-center gap-1">
          {workspaceSlug ? (
            <NextLink
              prefetch
              className={clsx(
                "flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-[12px] transition-colors",
                pathname.startsWith(`/w/${workspaceSlug}`)
                  ? "bg-accent-soft font-medium text-accent-soft-foreground"
                  : "text-muted hover:bg-default hover:text-foreground",
              )}
              href={`/w/${workspaceSlug}?team=${teamSlug}`}
            >
              <BuildingOffice2Icon className="size-3.5 shrink-0" />
              <span className="truncate">Workspace</span>
            </NextLink>
          ) : null}

          <NextLink
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-muted transition-colors hover:bg-default hover:text-foreground"
            href={`/account?team=${teamSlug}`}
          >
            <UserCircleIcon className="size-3.5 shrink-0" />
            <span className="truncate">Account</span>
          </NextLink>
        </div>

        <div className="flex items-center justify-between gap-1 pt-0.5">
          <Button
            aria-label={t("shortcuts.title")}
            className="h-7 justify-start gap-1.5 rounded-md px-2 text-[11px] font-normal text-muted hover:text-foreground"
            size="sm"
            variant="ghost"
            onPress={() => shell.openHelp()}
          >
            <QuestionMarkCircleIcon className="size-3.5 shrink-0" />
            <span>Shortcuts</span>
          </Button>

          <form action={logoutAction}>
            <Button
              className="h-7 gap-1.5 rounded-md px-2 text-[11px] font-normal text-muted hover:text-foreground"
              size="sm"
              type="submit"
              variant="ghost"
            >
              <ArrowRightStartOnRectangleIcon className="size-3.5 shrink-0" />
              <span>Sign out</span>
            </Button>
          </form>
        </div>
      </div>
    </aside>
  );
}
