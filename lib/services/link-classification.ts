import { linearShape, parseIdentifier } from "@/lib/canonical-urls";
import { prisma } from "@/lib/db";

/**
 * Which links a workspace's content may hold, and what becomes of each (row 7.08). Linear's own
 * domain cannot be redirected by Verk — it is Linear's — so a link to it is placed in one of
 * three classes: the workspace this one was imported from (controlled: resolvable here), a file
 * Linear stores (controlled at import only), or somebody else's (not controlled at all). The
 * classification is pure; the inventory at the bottom reads a workspace's text with it.
 *
 * | Class | Controlled by Verk | Owner | Mitigation |
 * | --- | --- | --- | --- |
 * | `verk` | yes | Verk | Served by the app. A Linear-shaped one is answered by the handlers under `app/[workspaceSlug]` (old keys, source ids, query kept); `/t/…` stays resolvable and redirects once `VERK_CANONICAL_URLS=1`. |
 * | `linear-source` | yes | workspace admin | Rewritten in imported text by `rewriteLinearLinks`; a link that still says `linear.app/{source}/issue/KEY-N` is resolved by the same handlers through `TeamKeyAlias` and the crosswalk. One that does not resolve is a 404 that reveals nothing; the admin re-imports or the author edits the link. |
 * | `linear-asset` | at import only | workspace admin | Only the import may fetch it (API key, Linear's upload host alone); the file is served here through `/api/files/…`. A raw `uploads.linear.app` URL left in text is an attachment this workspace does not have: re-run the import's file step or re-upload. |
 * | `linear-foreign` | no | the author | Left untouched. Rendered as an external link in a new tab with `rel="noopener noreferrer"`, marked as leaving this workspace. Nothing here tries to resolve it; a reader who follows it is on Linear. |
 * | `external` | no | the author | An ordinary external link (GitHub, Figma, Slack…): rendered as external, never rewritten. Its target is the author's to maintain. |
 * | `other` | — | — | Not a link (`javascript:`, `data:`, empty). Not rendered as one. |
 */

/** Hosts Linear owns. Everything under `linear.app` and its subdomains, plus the asset CDNs. */
export const LINEAR_HOSTS = ["linear.app", "linear.cloud"] as const;

export type LinkClass =
  | "verk"
  | "linear-source"
  | "linear-asset"
  | "linear-foreign"
  | "external"
  | "other";

export type LinkPolicy = {
  class: LinkClass;
  /** Verk can make this link land in this workspace. */
  controlled: boolean;
  /** Who decides what happens to it. */
  owner: "verk" | "workspace-admin" | "author";
  /** What Verk does with it, and what to do when it does not work. */
  mitigation: string;
  /** Render in a new tab, with `rel="noopener noreferrer"`. */
  external: boolean;
  /** Safe to render as a link at all. */
  safe: boolean;
};

export type LinkContext = {
  /** This instance's origin, so a same-origin link is recognised as Verk's own. */
  origin?: string | null;
  /** The Linear workspaces this workspace imported from, by their URL slug. */
  sourceWorkspaces?: readonly string[];
  /** The team keys this workspace kept from Linear, current and old. */
  teamKeys?: readonly string[];
};

function isLinearHost(hostname: string): boolean {
  const host = hostname.toLowerCase();

  return LINEAR_HOSTS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

/** A URL as text, or null when it does not parse. */
function parse(href: string): URL | null {
  try {
    return new URL(href);
  } catch {
    return null;
  }
}

const UNSAFE_SCHEMES = new Set(["javascript", "data", "vbscript", "file"]);

export function classifyLink(
  href: string,
  context: LinkContext = {},
): LinkPolicy {
  const raw = href.trim();
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(raw)?.[1]?.toLowerCase();

  if (!raw) return other("Empty.");
  if (scheme && UNSAFE_SCHEMES.has(scheme)) {
    return {
      ...other("An unsafe scheme; not rendered as a link."),
      safe: false,
    };
  }

  if (raw.startsWith("/")) {
    return verk(
      linearShape(raw.split("?")[0] ?? raw)
        ? "Linear-shaped; answered by the redirect handlers."
        : "A page of this app.",
    );
  }
  if (raw.startsWith("#") || raw.startsWith("?")) {
    return verk("A fragment or query of this page.");
  }

  const url = parse(raw);

  if (!url) {
    if (/^(mailto|tel):/i.test(raw)) {
      return {
        class: "other",
        controlled: false,
        owner: "author",
        mitigation: "A mail or phone link; opened by the reader's own handler.",
        external: true,
        safe: true,
      };
    }

    return other("Not a URL.");
  }

  const originHost = context.origin ? parse(context.origin)?.host : null;

  if (originHost && url.host === originHost) {
    return verk(
      linearShape(url.pathname)
        ? "Linear-shaped; answered by the redirect handlers."
        : "A page of this app.",
    );
  }

  if (isLinearHost(url.host)) {
    const host = url.host.toLowerCase();

    if (host === "uploads.linear.app" || host === "cdn.linear.app") {
      return {
        class: "linear-asset",
        controlled: true,
        owner: "workspace-admin",
        mitigation:
          "Fetched only by the import, with the API key, from Linear's upload host alone, and served here through /api/files. A URL still pointing at Linear is an attachment this workspace does not have: re-run the import's file step or re-upload it.",
        external: true,
        safe: true,
      };
    }

    if (namesThisWorkspace(url, context)) {
      return {
        class: "linear-source",
        controlled: true,
        owner: "workspace-admin",
        mitigation:
          "Rewritten in imported text, and resolved by the app's handlers otherwise: an issue by current or old key, a source UUID through the crosswalk, the query kept. One that does not resolve is a 404 that reveals nothing; re-import the record or edit the link.",
        external: false,
        safe: true,
      };
    }

    return {
      class: "linear-foreign",
      controlled: false,
      owner: "author",
      mitigation:
        "Not this workspace's: another Linear workspace, or Linear's own docs and changelog. Left untouched, opened in a new tab with rel=noopener and marked as leaving this workspace; nothing here resolves it.",
      external: true,
      safe: true,
    };
  }

  return {
    class: "external",
    controlled: false,
    owner: "author",
    mitigation:
      "An ordinary external link: rendered as external, never rewritten. The author maintains it.",
    external: true,
    safe: true,
  };
}

function other(mitigation: string): LinkPolicy {
  return {
    class: "other",
    controlled: false,
    owner: "author",
    mitigation,
    external: false,
    safe: true,
  };
}

function verk(mitigation: string): LinkPolicy {
  return {
    class: "verk",
    controlled: true,
    owner: "verk",
    mitigation,
    external: false,
    safe: true,
  };
}

/** Whether a Linear URL names a workspace or a team this workspace came from. */
function namesThisWorkspace(url: URL, context: LinkContext): boolean {
  const [first, kind, third] = url.pathname.split("/").filter(Boolean);
  const slugs = (context.sourceWorkspaces ?? []).map((slug) =>
    slug.toLowerCase(),
  );
  const keys = new Set(
    (context.teamKeys ?? []).map((key) => key.toUpperCase()),
  );

  if (first && slugs.includes(first.toLowerCase())) return true;
  if (kind === "issue" && third) {
    const parsed = parseIdentifier(third);

    return parsed ? keys.has(parsed.key) : false;
  }

  return false;
}

const URL_PATTERN = /https?:\/\/[^\s<>"'()]+/g;

/** Every absolute URL in a piece of text, in order, each once. */
export function extractLinks(text: string | null | undefined): string[] {
  if (!text) return [];

  return [...new Set(text.match(URL_PATTERN) ?? [])];
}

export type LinkInventory = Record<
  LinkClass,
  { count: number; sample: string[] }
>;

/** An empty inventory, so a caller can add to one before anything is read. */
export function emptyInventory(): LinkInventory {
  return {
    verk: { count: 0, sample: [] },
    "linear-source": { count: 0, sample: [] },
    "linear-asset": { count: 0, sample: [] },
    "linear-foreign": { count: 0, sample: [] },
    external: { count: 0, sample: [] },
    other: { count: 0, sample: [] },
  };
}

const SAMPLE_SIZE = 5;

/** The most a workspace inventory reads, so it stays a report rather than a scan of everything. */
export const INVENTORY_ROW_LIMIT = 5000;

/** The Linear workspace a manifest was taken from, by its URL slug (`Organization.urlKey`). */
function sourceUrlKey(manifest: unknown): string | null {
  const value =
    manifest && typeof manifest === "object"
      ? (manifest as { organization?: { urlKey?: unknown } }).organization
      : null;

  return typeof value?.urlKey === "string" ? value.urlKey : null;
}

/**
 * What a workspace imported from Linear, as the classifier needs it: the URL slugs of the
 * Linear workspaces in its manifests, and every team key (current and old) its issues kept.
 */
export async function linkContextForWorkspace(
  workspaceId: string,
  origin?: string | null,
): Promise<LinkContext> {
  const [manifests, teams] = await Promise.all([
    prisma.importManifest.findMany({
      where: { workspaceId, source: { startsWith: "linear" } },
      select: { sourceWorkspaceId: true, manifest: true },
      distinct: ["sourceWorkspaceId"],
    }),
    prisma.team.findMany({
      where: { workspaceId },
      select: { key: true, keyAliases: { select: { key: true } } },
    }),
  ]);
  const sourceWorkspaces = manifests
    .map((row) => sourceUrlKey(row.manifest))
    .filter((slug): slug is string => Boolean(slug));

  return {
    origin,
    sourceWorkspaces,
    teamKeys: teams.flatMap((team) => [
      ...(team.key ? [team.key] : []),
      ...team.keyAliases.map((alias) => alias.key),
    ]),
  };
}

/**
 * Every link in a workspace's text — issue descriptions, comments, documents — counted by
 * class with a few examples each. Bounded by `INVENTORY_ROW_LIMIT` rows a table; `truncated`
 * says whether any table reached the limit.
 */
export async function inventoryWorkspaceLinks(
  workspaceId: string,
  origin?: string | null,
): Promise<LinkInventory & { truncated: boolean }> {
  const context = await linkContextForWorkspace(workspaceId, origin);
  const inventory = emptyInventory();

  const tally = (texts: Array<string | null>) => {
    for (const text of texts) {
      for (const href of extractLinks(text)) {
        const bucket = inventory[classifyLink(href, context).class];

        bucket.count += 1;
        if (bucket.sample.length < SAMPLE_SIZE) bucket.sample.push(href);
      }
    }
  };

  const [descriptions, comments, documents] = await Promise.all([
    prisma.issue.findMany({
      where: { team: { workspaceId } },
      select: { description: true },
      take: INVENTORY_ROW_LIMIT,
    }),
    prisma.comment.findMany({
      where: { issue: { team: { workspaceId } } },
      select: { body: true },
      take: INVENTORY_ROW_LIMIT,
    }),
    prisma.document.findMany({
      where: { team: { workspaceId } },
      select: { body: true },
      take: INVENTORY_ROW_LIMIT,
    }),
  ]);

  tally(descriptions.map((row) => row.description));
  tally(comments.map((row) => row.body));
  tally(documents.map((row) => row.body));

  return {
    ...inventory,
    truncated:
      descriptions.length >= INVENTORY_ROW_LIMIT ||
      comments.length >= INVENTORY_ROW_LIMIT ||
      documents.length >= INVENTORY_ROW_LIMIT,
  };
}
