/**
 * Linear-shaped URLs (`/acme/issue/ENG-123/fix-login`, `/acme/team/ENG/board`) mapped onto the
 * pages Verk already has under `/t/{teamSlug}/...` (ADR 0017). The canonical routes do not move:
 * these only redirect, so links people paste from Linear or from a Linear-shaped integration
 * land on the right screen. Pure and shared by the redirect pages and the tests.
 */

const IDENTIFIER = /^([A-Za-z][A-Za-z0-9]{0,6})-(\d{1,9})$/;

/** `ENG-123` split into its key (upper-cased) and number, or `null` if it is not one. */
export function parseIdentifier(
  input: string,
): { key: string; number: number } | null {
  const match = IDENTIFIER.exec(decodeURIComponent(input).trim());

  if (!match) return null;
  const number = Number(match[2]);

  return number > 0 ? { key: match[1]!.toUpperCase(), number } : null;
}

/**
 * Where Linear's team views live in Verk. `active` has no exact twin (Verk's list has no
 * saved "active" filter yet), so it opens the whole list.
 */
const TEAM_VIEWS: Record<string, string> = {
  all: "issues",
  active: "issues",
  backlog: "issues?status=BACKLOG",
  board: "issues?layout=board",
  triage: "triage",
  cycles: "cycles",
  projects: "projects",
  views: "settings/views",
};

/** `/t/{teamSlug}/...` for a Linear team view name; an unknown or empty view opens the issues. */
export function teamViewPath(
  teamSlug: string,
  view: string | undefined,
): string {
  const target = TEAM_VIEWS[(view ?? "").toLowerCase()] ?? "issues";

  return `/t/${teamSlug}/${target}`;
}

/** `/t/{teamSlug}/issues/{number}`. */
export function issuePath(teamSlug: string, number: number): string {
  return `/t/${teamSlug}/issues/${number}`;
}

export const TEAM_VIEW_NAMES = Object.keys(TEAM_VIEWS);

/** An id from a Linear-style `name-slug-<id>` segment: the whole segment, or its last dash part. */
export function trailingId(segment: string): string | null {
  const text = decodeURIComponent(segment).trim();
  const last = text.split("-").pop() ?? "";

  for (const candidate of [text, last]) {
    if (/^c[a-z0-9]{20,30}$/.test(candidate)) return candidate;
  }

  return null;
}

/** Linear's `my-issues` tabs onto the issue list. Verk has no created/subscribed/activity view yet. */
export function myIssuesPath(
  teamSlug: string,
  tab: string | undefined,
): string {
  void tab;

  return `/t/${teamSlug}/issues?assignee=me`;
}

export function projectPath(teamSlug: string, projectId: string): string {
  return `/t/${teamSlug}/projects/${projectId}`;
}

export function cyclePath(teamSlug: string, cycleId: string): string {
  return `/t/${teamSlug}/cycles/${cycleId}`;
}

export function inboxPath(teamSlug: string): string {
  return `/t/${teamSlug}/inbox`;
}

/** Linear's settings pages onto Verk's team settings; anything unmapped opens the settings home. */
const SETTINGS_PAGES: Record<string, string> = {
  api: "api",
  members: "members",
  labels: "labels",
  templates: "templates",
  workflow: "workflow",
  import: "import",
  export: "export",
  audit: "audit",
  webhooks: "webhooks",
  notifications: "notifications",
  appearance: "appearance",
  automations: "automations",
  views: "views",
};

/** `/t/{teamSlug}/settings[/page]` for a Linear `settings/...` path (the first segment decides). */
export function settingsPath(
  teamSlug: string,
  segments: string[] | undefined,
): string {
  const page = SETTINGS_PAGES[(segments?.[0] ?? "").toLowerCase()];

  return page ? `/t/${teamSlug}/settings/${page}` : `/t/${teamSlug}/settings`;
}

/** Linear's `settings/account` and `settings/profile` live under the account page. */
export function isAccountSettings(segments: string[] | undefined): boolean {
  return ["account", "profile", "security", "preferences"].includes(
    (segments?.[0] ?? "").toLowerCase(),
  );
}

export function initiativesPath(teamSlug: string): string {
  return `/t/${teamSlug}/initiatives`;
}

export function projectsPath(teamSlug: string): string {
  return `/t/${teamSlug}/projects`;
}

export function documentPath(teamSlug: string, docId: string): string {
  return `/t/${teamSlug}/docs/${docId}`;
}

export function savedViewPath(teamSlug: string, viewId: string): string {
  return `/t/${teamSlug}/issues?view=${viewId}`;
}
