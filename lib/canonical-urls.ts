/**
 * The shared URL vocabulary (D12): how a query travels with a path, the Linear-shaped URLs the
 * app hands out once they are canonical, which legacy `/t/…` routes have a canonical twin, and
 * the shape of a path written the way Linear writes it. Pure and client-safe. The mapping from
 * a Linear shape onto a `/t/…` page is `lib/linear-urls.ts`; the database side — who may follow
 * a link, and through which crosswalk — is `lib/services/canonical-urls.ts`.
 *
 * Fragments never appear here on purpose: a browser carries the request's fragment across a
 * redirect whose Location has none (RFC 9110 §15.4), so a handler that keeps path and query
 * keeps the `#comment-…` anchor too. The query is the part a server redirect drops unless it
 * is carried explicitly, which is what `withQuery` is for.
 */

import { decodeSegment } from "@/lib/linear-urls";

export {
  cyclePath,
  decodeSegment,
  documentPath,
  idCandidates,
  inboxPath,
  isAccountSettings,
  issuePath,
  MY_TABS,
  myIssuesPath,
  parseIdentifier,
  personalTab,
  projectPath,
  projectsPath,
  savedViewPath,
  settingsPath,
  initiativesPath,
  TEAM_VIEW_NAMES,
  teamViewPath,
  trailingId,
} from "@/lib/linear-urls";

/** What a page or route handler receives as `searchParams`, or any plain query form. */
export type QueryInput =
  | Record<string, string | string[] | undefined>
  | URLSearchParams
  | string
  | null
  | undefined;

/** The query of `searchParams` without the `?`, empty when there is none. Order and repeats stay. */
export function queryString(query: QueryInput): string {
  if (!query) return "";

  if (typeof query === "string") return query.replace(/^\?/, "");

  if (query instanceof URLSearchParams) return query.toString();

  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value))
      for (const item of value) params.append(key, item);
    else params.set(key, value);
  }

  return params.toString();
}

/** A path split into its base and its query (without `?`); the query is null when there is none. */
export function splitQuery(path: string): {
  base: string;
  query: string | null;
} {
  const at = path.indexOf("?");

  return at < 0
    ? { base: path, query: null }
    : { base: path.slice(0, at), query: path.slice(at + 1) };
}

/**
 * `path` with `query` appended. A parameter the path already names wins over the incoming one,
 * so a team view's `?tab=backlog` survives a link that carried `?tab=active`, and every other
 * incoming parameter — a filter, a layout, a return path — travels on.
 */
export function withQuery(path: string, query?: QueryInput): string {
  const incoming = queryString(query);

  if (!incoming) return path;

  const { base, query: own } = splitQuery(path);
  const params = new URLSearchParams(own ?? "");

  for (const [key, value] of new URLSearchParams(incoming)) {
    if (!params.has(key)) params.append(key, value);
  }

  const merged = params.toString();

  return merged ? `${base}?${merged}` : base;
}

/** A name as Linear writes it in a URL: lower case words joined by dashes, cut short. */
export function slugify(name: string | null | undefined): string {
  return (name ?? "")
    .normalize("NFKD")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60)
    .replace(/-+$/g, "");
}

/** Linear's `name-slug-<id>` segment: a Verk id is kept whole so the page can read it back. */
export function linearSlugId(
  name: string | null | undefined,
  id: string,
): string {
  const slug = slugify(name);

  return slug ? `${slug}-${id}` : id;
}

const segment = (value: string) => encodeURIComponent(value);

/** `/{workspace}/issue/KEY-123[/slug]` — Linear's issue URL. */
export function linearIssueUrl(
  workspaceSlug: string,
  identifier: string,
  slug?: string | null,
): string {
  return `/${segment(workspaceSlug)}/issue/${segment(identifier)}${slug ? `/${segment(slugify(slug) || slug)}` : ""}`;
}

/** `/{workspace}/team/KEY[/view]` — Linear's team URLs. */
export function linearTeamUrl(
  workspaceSlug: string,
  teamKey: string,
  view?: string,
): string {
  return `/${segment(workspaceSlug)}/team/${segment(teamKey)}${view ? `/${segment(view)}` : ""}`;
}

export function linearInboxUrl(workspaceSlug: string): string {
  return `/${segment(workspaceSlug)}/inbox`;
}

export function linearMyIssuesUrl(
  workspaceSlug: string,
  tab?: string | null,
): string {
  return `/${segment(workspaceSlug)}/my-issues${tab ? `/${segment(tab)}` : ""}`;
}

export function linearProjectUrl(
  workspaceSlug: string,
  project: { id: string; name?: string | null },
  tab?: string | null,
): string {
  return `/${segment(workspaceSlug)}/project/${linearSlugId(project.name, project.id)}${tab ? `/${segment(tab)}` : ""}`;
}

export function linearCycleUrl(
  workspaceSlug: string,
  cycle: { id: string; name?: string | null },
): string {
  return `/${segment(workspaceSlug)}/cycle/${linearSlugId(cycle.name, cycle.id)}`;
}

export function linearDocumentUrl(
  workspaceSlug: string,
  document: { id: string; title?: string | null },
): string {
  return `/${segment(workspaceSlug)}/document/${linearSlugId(document.title, document.id)}`;
}

export function linearViewUrl(
  workspaceSlug: string,
  view: { id: string; name?: string | null },
): string {
  return `/${segment(workspaceSlug)}/view/${linearSlugId(view.name, view.id)}`;
}

export function linearSettingsUrl(
  workspaceSlug: string,
  rest: readonly string[] = [],
): string {
  return `/${segment(workspaceSlug)}/settings${rest.length ? `/${rest.map(segment).join("/")}` : ""}`;
}

/** `/{workspace}` — the workspace's own page. */
export function workspacePath(workspaceSlug: string): string {
  return `/w/${segment(workspaceSlug)}`;
}

/** `/t/{teamSlug}` — the legacy team root. */
export function teamPath(teamSlug: string): string {
  return `/t/${segment(teamSlug)}`;
}

export type LinearShape =
  | { kind: "issue"; workspaceSlug: string; identifier: string; slug?: string }
  | {
      kind: "team";
      workspaceSlug: string;
      teamKey: string;
      view?: string;
      rest?: string[];
    }
  | { kind: "inbox"; workspaceSlug: string }
  | { kind: "my-issues"; workspaceSlug: string; tab?: string }
  | { kind: "project"; workspaceSlug: string; segment: string; tab?: string }
  | { kind: "cycle"; workspaceSlug: string; segment: string }
  | { kind: "view"; workspaceSlug: string; segment: string; tab?: string }
  | { kind: "document"; workspaceSlug: string; segment: string; tab?: string }
  | { kind: "settings"; workspaceSlug: string; rest: string[] }
  | { kind: "projects"; workspaceSlug: string }
  | { kind: "initiatives"; workspaceSlug: string }
  | { kind: "initiative"; workspaceSlug: string; rest: string[] };

/**
 * The Linear shape a path is written in, or null when it is none. The first segment is the
 * workspace slug and the second names the kind, exactly as the routes under `app/[workspaceSlug]`
 * are laid out; anything with a different second segment (`t`, `w`, `api`, `login`, …) is not
 * one of ours and is left alone.
 */
export function linearShape(pathname: string): LinearShape | null {
  const parts = pathname.split("/").filter(Boolean).map(decodeSegment);

  if (parts.length < 2) return null;

  const [workspaceSlug, kind] = parts as [string, string];
  const rest = parts.slice(2);

  switch (kind) {
    case "issue":
      if (!rest[0]) return null;

      return { kind, workspaceSlug, identifier: rest[0], slug: rest[1] };
    case "team":
      if (!rest[0]) return null;

      return {
        kind,
        workspaceSlug,
        teamKey: rest[0],
        view: rest[1],
        rest: rest.slice(2),
      };
    case "inbox":
      return { kind, workspaceSlug };
    case "my-issues":
      return { kind, workspaceSlug, tab: rest[0] };
    case "settings":
      return { kind, workspaceSlug, rest };
    case "initiatives":
    case "projects":
      return { kind, workspaceSlug };
    case "initiative":
      return { kind, workspaceSlug, rest };
    case "cycle":
      return rest[0] ? { kind, workspaceSlug, segment: rest[0] } : null;
    case "project":
    case "view":
    case "document":
      return rest[0]
        ? { kind, workspaceSlug, segment: rest[0], tab: rest[1] }
        : null;
    default:
      return null;
  }
}

/** The path a shape is written as — what `linearShape` reads, round-tripped for a return URL. */
export function shapePath(shape: LinearShape): string {
  const ws = `/${segment(shape.workspaceSlug)}`;
  const tail = (parts: readonly string[]) =>
    parts.length ? `/${parts.map(segment).join("/")}` : "";

  switch (shape.kind) {
    case "issue":
      return `${ws}/issue/${segment(shape.identifier)}${tail(shape.slug ? [shape.slug] : [])}`;
    case "team":
      return (
        linearTeamUrl(shape.workspaceSlug, shape.teamKey, shape.view) +
        tail(shape.rest ?? [])
      );
    case "inbox":
      return linearInboxUrl(shape.workspaceSlug);
    case "my-issues":
      return linearMyIssuesUrl(shape.workspaceSlug, shape.tab);
    case "project":
      return `/${segment(shape.workspaceSlug)}/project/${segment(shape.segment)}${tail(shape.tab ? [shape.tab] : [])}`;
    case "cycle":
      return `/${segment(shape.workspaceSlug)}/cycle/${segment(shape.segment)}`;
    case "view":
      return `/${segment(shape.workspaceSlug)}/view/${segment(shape.segment)}${tail(shape.tab ? [shape.tab] : [])}`;
    case "document":
      return `/${segment(shape.workspaceSlug)}/document/${segment(shape.segment)}${tail(shape.tab ? [shape.tab] : [])}`;
    case "settings":
      return linearSettingsUrl(shape.workspaceSlug, shape.rest);
    case "initiatives":
      return `${ws}/initiatives`;
    case "projects":
      return `${ws}/projects`;
    case "initiative":
      return `${ws}/initiative${tail(shape.rest)}`;
  }
}

/** A legacy `/t/…` route that has a canonical Linear-shaped twin: the deep links people share. */
export type LegacyRoute =
  | { kind: "issue"; teamSlug: string; number: number }
  | { kind: "project"; teamSlug: string; id: string }
  | { kind: "cycle"; teamSlug: string; id: string }
  | { kind: "document"; teamSlug: string; id: string }
  | { kind: "view"; teamSlug: string; id: string };

/**
 * Which legacy route a `/t/…` path is, when it is one a canonical redirect may answer. The
 * issue list, inbox, my-issues and settings are left out on purpose: they are where people
 * navigate, not what they share, and a redirect there would turn every sidebar click into a
 * second request.
 */
export function legacyRoute(
  pathname: string,
  search?: QueryInput,
): LegacyRoute | null {
  // A page below the row (`/docs/{id}/history`) is not the row's own link.
  const deep = /^\/t\/([^/]+)\/(issues|projects|cycles|docs)\/([^/]+)$/.exec(
    pathname,
  );

  if (deep) {
    const [, teamSlug, section, last] = deep as unknown as [
      string,
      string,
      string,
      string,
    ];

    if (section === "issues") {
      return /^\d+$/.test(last)
        ? { kind: "issue", teamSlug, number: Number(last) }
        : null;
    }
    if (section === "projects") return { kind: "project", teamSlug, id: last };
    if (section === "cycles") return { kind: "cycle", teamSlug, id: last };
    if (section === "docs") return { kind: "document", teamSlug, id: last };

    return null;
  }

  if (!/^\/t\/([^/]+)\/issues$/.test(pathname)) return null;

  const teamSlug = pathname.split("/")[2]!;
  const view = new URLSearchParams(queryString(search)).get("view");

  return view ? { kind: "view", teamSlug, id: view } : null;
}

/**
 * The shapes the proxy may render under their canonical address once canonical redirects are
 * on: exactly the ones whose legacy `/t/…` twin it redirects, so a deep link never loops.
 */
export const CANONICAL_RENDER_KINDS: ReadonlySet<LinearShape["kind"]> = new Set(
  ["issue", "project", "cycle", "view", "document"],
);

/** The shape a request is written in, when it is one the proxy renders under its own address. */
export function renderableShape(pathname: string): LinearShape | null {
  const shape = linearShape(pathname);

  return shape && CANONICAL_RENDER_KINDS.has(shape.kind) ? shape : null;
}

/**
 * Where a legacy route goes once Linear-shaped URLs are canonical, given what the resolver
 * found: the workspace slug and the row's key or name. `null` for a row that carries no name
 * to write — the redirect is then skipped and the legacy page answers as before.
 */
export function canonicalUrlFor(
  route: LegacyRoute,
  found:
    | { kind: "issue"; workspaceSlug: string; teamKey: string }
    | { kind: "row"; workspaceSlug: string; name: string | null },
): string | null {
  if (found.kind === "issue") {
    return route.kind === "issue"
      ? linearIssueUrl(found.workspaceSlug, `${found.teamKey}-${route.number}`)
      : null;
  }

  switch (route.kind) {
    case "project":
      return linearProjectUrl(found.workspaceSlug, {
        id: route.id,
        name: found.name,
      });
    case "cycle":
      return linearCycleUrl(found.workspaceSlug, {
        id: route.id,
        name: found.name,
      });
    case "document":
      return linearDocumentUrl(found.workspaceSlug, {
        id: route.id,
        title: found.name,
      });
    case "view":
      return linearViewUrl(found.workspaceSlug, {
        id: route.id,
        name: found.name,
      });
    default:
      return null;
  }
}
