import { Prisma, Role } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import {
  guestIssueScope,
  onTeam,
  readableIssueScope,
} from "@/lib/services/guest-scope";
import {
  isEmptyQuery,
  parseQuery,
  recencyBonus,
  type Scored,
  scoreMatch,
  SEARCH_KINDS,
  type SearchKind,
  snippet,
  toTsQuery,
} from "@/lib/search";
import { resolveTeamKeys } from "@/lib/services/team-keys";

export type SearchHit = {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle?: string;
  snippet?: string;
  href: string;
  /** Extra fields the palette shows for an issue. */
  number?: number;
  status?: string;
  priority?: string;
};

export type SearchResult = {
  query: string;
  hits: Scored<SearchHit>[];
  /** Operators that were understood, so the UI can echo them back. */
  applied: string[];
  /** Keyset cursor for the next page of the same query; null on the last page. */
  nextCursor: string | null;
};

const PER_KIND = 8;

function like(term: string): Prisma.StringFilter {
  return { contains: term, mode: "insensitive" };
}

/** Every term must appear in at least one of the fields. */
function allTermsIn(
  terms: string[],
  fields: string[],
): Record<string, unknown>[] {
  return terms.map((term) => ({
    OR: fields.map((field) => ({ [field]: like(term) })),
  }));
}

/** Names, emails, ids -> a user id. `me` means the caller. */
async function resolveUser(
  teamId: string,
  value: string,
  callerId?: string | null,
): Promise<string | null | undefined> {
  if (value.toLowerCase() === "me") return callerId ?? undefined;
  if (["none", "unassigned", "nobody"].includes(value.toLowerCase()))
    return null;
  const member = await prisma.membership.findFirst({
    where: {
      teamId,
      user: {
        OR: [
          { email: { equals: value, mode: "insensitive" } },
          { name: { contains: value, mode: "insensitive" } },
          { email: { startsWith: value, mode: "insensitive" } },
        ],
      },
    },
    select: { userId: true },
  });

  return member?.userId;
}

const STATUS_ALIASES: Record<string, string> = {
  backlog: "BACKLOG",
  todo: "TODO",
  open: "TODO",
  started: "IN_PROGRESS",
  "in-progress": "IN_PROGRESS",
  in_progress: "IN_PROGRESS",
  progress: "IN_PROGRESS",
  done: "DONE",
  completed: "DONE",
  cancelled: "CANCELLED",
  canceled: "CANCELLED",
};
const PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"];

/**
 * Search the team's issues, projects, initiatives, docs, customers, cycles and people.
 * Operators (assignee:me, status:todo, ...) narrow issues; plain words match across everything.
 *
 * This is the live-table implementation: the source of truth for operator queries (which
 * the denormalised index deliberately does not answer — labels, statuses and cycles
 * change too often to mirror) and the fallback while a team's index is being built.
 */
async function searchTeamLive(
  teamId: string,
  teamSlug: string,
  rawQuery: string,
  opts: {
    userId?: string | null;
    role?: Role;
    guestProjectIds?: string[];
    limit?: number;
  } = {},
): Promise<SearchResult> {
  const { key, keys } = await resolveTeamKeys(teamId, teamSlug);
  const parsed = parseQuery(rawQuery, keys);
  const applied: string[] = [];

  if (isEmptyQuery(parsed))
    return { query: rawQuery, hits: [], applied, nextCursor: null };

  const base = `/t/${teamSlug}`;
  const want = (kind: SearchKind) =>
    parsed.kinds.length === 0 || parsed.kinds.includes(kind);
  const hasIssueOnlyOperator = parsed.operators.length > 0;
  const now = new Date();

  // ---- issues ---------------------------------------------------------------------------
  const issueWhere: Prisma.IssueWhereInput = { teamId, archivedAt: null };
  const and: Prisma.IssueWhereInput[] = [];
  const guestScope = await readableIssueScope(
    teamId,
    opts.userId,
    opts.role
      ? { role: opts.role, guestProjectIds: opts.guestProjectIds ?? [] }
      : undefined,
  );

  if (guestScope) and.push(guestScope);

  for (const op of parsed.operators) {
    const negate = (clause: Prisma.IssueWhereInput) =>
      op.negate ? { NOT: clause } : clause;

    switch (op.key) {
      case "assignee":
      case "creator": {
        const user = await resolveUser(teamId, op.value, opts.userId);

        if (user === undefined) {
          and.push({ id: "__no_match__" }); // unknown person: nothing matches
        } else {
          const field = op.key === "assignee" ? "assigneeId" : "creatorId";

          and.push(negate({ [field]: user } as Prisma.IssueWhereInput));
        }
        applied.push(`${op.negate ? "-" : ""}${op.key}:${op.value}`);
        break;
      }
      case "status": {
        const status = STATUS_ALIASES[op.value.toLowerCase()];

        if (status) {
          and.push(negate({ status: status as never }));
          applied.push(`${op.negate ? "-" : ""}status:${op.value}`);
        }
        break;
      }
      case "priority": {
        const priority = op.value.toUpperCase();

        if (PRIORITIES.includes(priority)) {
          and.push(negate({ priority: priority as never }));
          applied.push(`${op.negate ? "-" : ""}priority:${op.value}`);
        }
        break;
      }
      case "label":
        and.push(
          negate({ labels: { some: { label: { name: like(op.value) } } } }),
        );
        applied.push(`${op.negate ? "-" : ""}label:${op.value}`);
        break;
      case "project":
        and.push(negate({ project: { name: like(op.value) } }));
        applied.push(`${op.negate ? "-" : ""}project:${op.value}`);
        break;
      case "cycle":
        and.push(
          negate(
            op.value.toLowerCase() === "current" ||
              op.value.toLowerCase() === "active"
              ? { cycle: { isActive: true } }
              : { cycle: { name: like(op.value) } },
          ),
        );
        applied.push(`${op.negate ? "-" : ""}cycle:${op.value}`);
        break;
    }
  }
  if (parsed.issueNumber !== null) {
    and.push({ number: parsed.issueNumber });
  }
  // Each word must appear in the title, the description or a comment (so people can search
  // what was said, not only what was written at the top).
  for (const term of parsed.terms) {
    and.push({
      OR: [
        { title: like(term) },
        { description: like(term) },
        { comments: { some: { body: like(term) } } },
      ],
    });
  }
  for (const word of parsed.excluded) {
    and.push({
      NOT: { OR: [{ title: like(word) }, { description: like(word) }] },
    });
  }
  if (and.length) issueWhere.AND = and;

  const issueRows = want("issue")
    ? await prisma.issue.findMany({
        where: issueWhere,
        select: {
          id: true,
          number: true,
          title: true,
          description: true,
          status: true,
          priority: true,
          updatedAt: true,
          assignee: { select: { name: true, email: true } },
        },
        orderBy: { updatedAt: "desc" },
        take: PER_KIND * 3,
      })
    : [];

  const hits: Scored<SearchHit>[] = [];

  for (const row of issueRows) {
    const score = scoreMatch(
      { title: row.title, body: row.description, key: `${key}-${row.number}` },
      parsed.terms,
      recencyBonus(row.updatedAt, now),
    );

    if (parsed.terms.length && score === 0) {
      // Matched only through a comment: keep it, ranked low.
      hits.push({
        kind: "issue",
        id: row.id,
        title: row.title,
        subtitle: `${key}-${row.number}`,
        snippet: "Matched in a comment",
        href: `${base}/issues/${row.number}`,
        number: row.number,
        status: row.status,
        priority: row.priority,
        score: 1,
      });
      continue;
    }
    hits.push({
      kind: "issue",
      id: row.id,
      title: row.title,
      subtitle: `${key}-${row.number}${row.assignee ? ` · ${row.assignee.name ?? row.assignee.email}` : ""}`,
      snippet: snippet(row.description, parsed.terms),
      href: `${base}/issues/${row.number}`,
      number: row.number,
      status: row.status,
      priority: row.priority,
      score: parsed.issueNumber !== null ? 1000 : score,
    });
  }

  // ---- the other kinds only run for word searches (operators are issue filters) ----------
  if (!hasIssueOnlyOperator && parsed.terms.length) {
    const terms = parsed.terms;
    const [projects, initiatives, docs, customers, cycles, people] =
      await Promise.all([
        want("project")
          ? prisma.project.findMany({
              where: {
                AND: [
                  onTeam(teamId),
                  ...(guestScope
                    ? [{ id: guestScope.projectId as { in: string[] } }]
                    : []),
                  allTermsIn(terms, ["name", "summary"]) as never,
                ],
              },
              select: {
                id: true,
                name: true,
                summary: true,
                status: true,
                updatedAt: true,
              },
              take: PER_KIND,
            })
          : [],
        want("initiative")
          ? prisma.initiative.findMany({
              where: { teamId, AND: allTermsIn(terms, ["name"]) as never },
              select: { id: true, name: true, createdAt: true },
              take: PER_KIND,
            })
          : [],
        want("doc")
          ? prisma.document.findMany({
              where: {
                teamId,
                // A limited guest reaches a document through an allowed project, or a space
                // page, which the knowledge policy checks row by row below.
                ...(guestScope
                  ? {
                      OR: [
                        { projectId: guestScope.projectId as { in: string[] } },
                        { spaceId: { not: null } },
                      ],
                    }
                  : {}),
                AND: allTermsIn(terms, ["title", "body"]) as never,
              },
              select: {
                id: true,
                title: true,
                body: true,
                spaceId: true,
                updatedAt: true,
              },
              take: PER_KIND,
            })
          : [],
        want("customer")
          ? prisma.customer.findMany({
              where: {
                archivedAt: null,
                teamId,
                // A limited guest finds only the customers whose requests touch their projects.
                ...(guestScope
                  ? {
                      requests: {
                        some: { issue: { projectId: guestScope.projectId } },
                      },
                    }
                  : {}),
                AND: allTermsIn(terms, ["name", "domain"]) as never,
              },
              select: { id: true, name: true, domain: true, createdAt: true },
              take: PER_KIND,
            })
          : [],
        want("cycle")
          ? prisma.cycle.findMany({
              where: { teamId, AND: allTermsIn(terms, ["name"]) as never },
              select: { id: true, name: true, startDate: true, endDate: true },
              take: PER_KIND,
            })
          : [],
        want("person")
          ? prisma.membership.findMany({
              where: {
                teamId,
                AND: terms.map((term) => ({
                  user: { OR: [{ name: like(term) }, { email: like(term) }] },
                })),
              },
              select: {
                user: { select: { id: true, name: true, email: true } },
              },
              take: PER_KIND,
            })
          : [],
      ]);

    for (const p of projects) {
      hits.push({
        kind: "project",
        id: p.id,
        title: p.name,
        subtitle: `Project · ${p.status.replaceAll("_", " ").toLowerCase()}`,
        snippet: snippet(p.summary, terms),
        href: `${base}/projects/${p.id}`,
        score: scoreMatch(
          { title: p.name, body: p.summary },
          terms,
          recencyBonus(p.updatedAt, now),
        ),
      });
    }
    for (const i of initiatives) {
      hits.push({
        kind: "initiative",
        id: i.id,
        title: i.name,
        subtitle: "Initiative",
        href: `${base}/initiatives`,
        score: scoreMatch(
          { title: i.name },
          terms,
          recencyBonus(i.createdAt, now),
        ),
      });
    }
    for (const d of docs) {
      // Knowledge pages obey the knowledge policy even in team search.
      if (d.spaceId && opts.userId) {
        const { resolveDocumentAccess } =
          await import("@/lib/services/knowledge-policy");
        const access = await resolveDocumentAccess(d.id, {
          type: "user",
          userId: opts.userId,
        });

        if (!access.capability) continue;
      }
      hits.push({
        kind: "doc",
        id: d.id,
        title: d.title,
        subtitle: "Doc",
        snippet: snippet(d.body, terms),
        href: `${base}/docs/${d.id}`,
        score: scoreMatch(
          { title: d.title, body: d.body },
          terms,
          recencyBonus(d.updatedAt, now),
        ),
      });
    }
    for (const c of customers) {
      hits.push({
        kind: "customer",
        id: c.id,
        title: c.name,
        subtitle: c.domain ? `Customer · ${c.domain}` : "Customer",
        href: `${base}/customers/${c.id}`,
        score: scoreMatch(
          { title: c.name, body: c.domain },
          terms,
          recencyBonus(c.createdAt, now),
        ),
      });
    }
    for (const c of cycles) {
      hits.push({
        kind: "cycle",
        id: c.id,
        title: c.name,
        subtitle: `Cycle · ${c.startDate.toISOString().slice(0, 10)} → ${c.endDate.toISOString().slice(0, 10)}`,
        href: `${base}/cycles/${c.id}`,
        score: scoreMatch(
          { title: c.name },
          terms,
          recencyBonus(c.endDate, now),
        ),
      });
    }
    for (const m of people) {
      const name = m.user.name ?? m.user.email;

      hits.push({
        kind: "person",
        id: m.user.id,
        title: name,
        subtitle: m.user.email,
        href: `${base}/issues?filter=${encodeURIComponent(
          JSON.stringify({
            op: "and",
            rules: [{ field: "assignee", op: "is", value: m.user.id }],
          }),
        )}`,
        score: scoreMatch({ title: name, body: m.user.email }, terms),
      });
    }
  }

  const cap = opts.limit ?? 30;
  const ranked = hits
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, cap);

  return { query: rawQuery, hits: ranked, applied, nextCursor: null };
}

// ---- the indexed path --------------------------------------------------------------------

type IndexRow = {
  id: string;
  kind: string;
  resourceId: string;
  issueId: string | null;
  issueNumber: number | null;
  projectId: string | null;
  title: string;
  body: string;
  score: number;
};

type Cursor = { s: number; id: string };

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

/** A malformed or foreign cursor is ignored rather than failing the search. */
function decodeCursor(raw?: string | null): Cursor | null {
  if (!raw) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as Cursor;

    return typeof parsed.s === "number" && typeof parsed.id === "string"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/**
 * Word search against the denormalised index. Every term must match the vector or the
 * title (trigram similarity covers typos); exclusions must not; permission and guest
 * project filters run in the same WHERE, strictly before ranking; pages key on
 * (score, id) so they are stable while the index is.
 */
async function searchIndex(
  teamId: string,
  teamSlug: string,
  parsed: ReturnType<typeof parseQuery>,
  opts: {
    userId?: string | null;
    role?: Role;
    guestProjectIds?: string[];
    limit?: number;
    cursor?: string | null;
  },
): Promise<SearchResult> {
  const { key } = await resolveTeamKeys(teamId, teamSlug);
  const me = opts.userId ?? "";
  const isAdmin = opts.role === "ADMIN" || opts.role === "OWNER" ? true : false;
  const limit = opts.limit ?? 20;
  const cursor = decodeCursor(opts.cursor);

  const requested = parsed.kinds.length ? parsed.kinds : SEARCH_KINDS;
  // A comment row presents as its issue, so `type:issue` searches both.
  const docKinds = new Set<string>();

  for (const kind of requested) {
    if (kind === "issue") {
      docKinds.add("issue");
      docKinds.add("comment");
    } else {
      docKinds.add(kind);
    }
  }

  // Indexed search already applies restricted-issue permissions in SQL. Resolve only
  // the guest project boundary here; deriving it from readableIssueScope would lose
  // the project clause when that scope is an AND of project + visibility rules.
  let guestProjects: string[] | null = null;

  if (opts.role === "GUEST" && opts.guestProjectIds?.length) {
    guestProjects = opts.guestProjectIds;
  } else if (!opts.role && opts.userId) {
    const scope = await guestIssueScope(teamId, opts.userId);

    guestProjects =
      (scope?.projectId as { in: string[] } | undefined)?.in ?? null;
  }

  const termConds = parsed.terms.map(
    (term) => Prisma.sql`(
      d."searchVector" @@ to_tsquery('simple', ${toTsQuery([term])})
      OR d."title" % ${term}
      -- Typo tolerance inside long titles: whole-string trigram similarity is diluted
      -- by surrounding words, so each title word gets its own comparison.
      OR EXISTS (
        SELECT 1 FROM unnest(string_to_array(d."title", ' ')) w WHERE w % ${term}
      )
    )`,
  );
  const excludedConds = parsed.excluded.map(
    (word) =>
      Prisma.sql`NOT (d."searchVector" @@ to_tsquery('simple', ${toTsQuery([word])}) OR d."title" % ${word})`,
  );
  const similarity = parsed.terms.map(
    (term) => Prisma.sql`similarity(d."title", ${term})`,
  );
  const score = Prisma.sql`round((
    ts_rank(d."searchVector", to_tsquery('simple', ${toTsQuery(parsed.terms)})) * 10
    + GREATEST(${Prisma.join(similarity, ", ")}) * 5
    + CASE
        WHEN d."updatedAt" > now() - interval '7 days' THEN 2
        WHEN d."updatedAt" > now() - interval '30 days' THEN 1
        ELSE 0
      END
  )::numeric, 8)::float8`;
  // A comment presents as its issue, so when the issue row itself matches the query the
  // comment row must not also surface — otherwise it reappears as a duplicate hit on a
  // later page, beyond the reach of per-page dedupe.
  const issueMatches = Prisma.sql`EXISTS (
    SELECT 1 FROM "SearchDocument" di
    WHERE di."teamId" = d."teamId"
      AND di."kind" = 'issue'
      AND di."resourceId" = d."issueId"
      AND di."archivedAt" IS NULL
      ${
        parsed.terms.length
          ? Prisma.sql`AND ${Prisma.join(
              parsed.terms.map(
                (term) =>
                  Prisma.sql`(di."searchVector" @@ to_tsquery('simple', ${toTsQuery([term])}) OR di."title" % ${term})`,
              ),
              " AND ",
            )}`
          : Prisma.empty
      }
  )`;
  const notDuplicatedComment = Prisma.sql`AND NOT (d."kind" = 'comment' AND ${issueMatches})`;
  const kindsArray = [...docKinds];
  // Knowledge pages obey the knowledge policy BEFORE ranking and limiting: the
  // accessible doc-id set is computed up front and applied inside the scoring query,
  // so an unauthorized row can never displace an accessible result.
  let knowledgeAcl: Prisma.Sql = Prisma.empty;

  if (opts.userId && docKinds.has("doc")) {
    const { accessibleKnowledgeDocIds } =
      await import("@/lib/services/knowledge-policy");
    const allowed = await accessibleKnowledgeDocIds(teamId, {
      type: "user",
      userId: opts.userId,
    });

    knowledgeAcl = Prisma.sql`AND (d."kind" <> 'doc' OR d."resourceId" = ANY(${allowed}::text[]))`;
  }
  const permission = Prisma.sql`AND (
    d."isRestricted" = FALSE
    OR d."creatorId" = ${me}
    OR d."assigneeId" = ${me}
    OR ${isAdmin}::boolean
    OR EXISTS (
      SELECT 1 FROM "IssueReader" r
      WHERE r."issueId" = d."issueId" AND r."userId" = ${me}
    )
  )`;
  const guestFilter = Prisma.sql`AND (
    d."kind" NOT IN ('issue', 'comment', 'project')
    OR d."projectId" = ANY(${guestProjects ?? []}::text[])
  )`;
  const cursorFilter = cursor
    ? Prisma.sql`WHERE (s."score" < ${cursor.s} OR (s."score" = ${cursor.s} AND s."id" > ${cursor.id}))`
    : Prisma.empty;

  const rows = await prisma.$queryRaw<IndexRow[]>(Prisma.sql`
    WITH s AS (
      SELECT
        d."id", d."kind", d."resourceId", d."issueId", d."issueNumber",
        d."projectId", d."title", LEFT(d."body", 500) AS "body",
        ${score} AS "score"
      FROM "SearchDocument" d
      WHERE d."teamId" = ${teamId}
        AND d."archivedAt" IS NULL
        AND d."kind" = ANY(${kindsArray}::text[])
        ${parsed.terms.length ? Prisma.sql`AND ${Prisma.join(termConds, " AND ")}` : Prisma.empty}
        ${parsed.excluded.length ? Prisma.sql`AND ${Prisma.join(excludedConds, " AND ")}` : Prisma.empty}
        ${notDuplicatedComment}
        ${permission}
        ${guestProjects ? guestFilter : Prisma.empty}
        ${knowledgeAcl}
    )
    SELECT * FROM s
    ${cursorFilter}
    ORDER BY s."score" DESC, s."id" ASC
    LIMIT ${limit + 1}
  `);

  const base = `/t/${teamSlug}`;
  const hits = new Map<string, Scored<SearchHit>>();

  // Comment rows present as their issue; the better-scoring row of the two wins.
  const keep = (mapKey: string, hit: Scored<SearchHit>) => {
    const existing = hits.get(mapKey);

    if (!existing || hit.score > existing.score) hits.set(mapKey, hit);
  };

  for (const row of rows.slice(0, limit)) {
    const rounded = Math.round(row.score * 1000) / 1000;

    if (row.kind === "issue" || row.kind === "comment") {
      const issueKey = row.issueId ?? row.resourceId;

      keep(issueKey, {
        kind: "issue",
        id: issueKey,
        title: row.title,
        subtitle: `${key}-${row.issueNumber ?? "?"}${row.kind === "comment" ? " · comment" : ""}`,
        snippet: snippet(row.body, parsed.terms),
        href: `${base}/issues/${row.issueNumber ?? ""}`,
        number: row.issueNumber ?? undefined,
        score: rounded,
      });
      continue;
    }
    if (row.kind === "project") {
      keep(row.resourceId, {
        kind: "project",
        id: row.resourceId,
        title: row.title,
        subtitle: "Project",
        snippet: snippet(row.body, parsed.terms),
        href: `${base}/projects/${row.resourceId}`,
        score: rounded,
      });
    } else if (row.kind === "initiative") {
      keep(row.resourceId, {
        kind: "initiative",
        id: row.resourceId,
        title: row.title,
        subtitle: "Initiative",
        href: `${base}/initiatives`,
        score: rounded,
      });
    } else if (row.kind === "doc") {
      keep(row.resourceId, {
        kind: "doc",
        id: row.resourceId,
        title: row.title,
        subtitle: "Doc",
        snippet: snippet(row.body, parsed.terms),
        href: `${base}/docs/${row.resourceId}`,
        score: rounded,
      });
    } else if (row.kind === "customer") {
      keep(row.resourceId, {
        kind: "customer",
        id: row.resourceId,
        title: row.title,
        subtitle: row.body ? `Customer · ${row.body}` : "Customer",
        href: `${base}/customers/${row.resourceId}`,
        score: rounded,
      });
    } else if (row.kind === "cycle") {
      keep(row.resourceId, {
        kind: "cycle",
        id: row.resourceId,
        title: row.title,
        subtitle: row.body ? `Cycle · ${row.body}` : "Cycle",
        href: `${base}/cycles/${row.resourceId}`,
        score: rounded,
      });
    } else if (row.kind === "release") {
      keep(row.resourceId, {
        kind: "release",
        id: row.resourceId,
        title: row.title,
        subtitle: "Release",
        href: `${base}/releases`,
        score: rounded,
      });
    } else {
      keep(`person:${row.resourceId}`, {
        kind: "person",
        id: row.resourceId,
        title: row.title,
        subtitle: row.body,
        href: `${base}/issues?filter=${encodeURIComponent(
          JSON.stringify({
            op: "and",
            rules: [{ field: "assignee", op: "is", value: row.resourceId }],
          }),
        )}`,
        score: rounded,
      });
    }
  }
  const ranked = [...hits.values()].sort((a, b) => b.score - a.score);
  const hasMore = rows.length > limit;
  const last = hasMore ? rows[limit - 1] : null;

  return {
    query: "",
    hits: ranked,
    applied: [],
    nextCursor:
      hasMore && last ? encodeCursor({ s: last.score, id: last.id }) : null,
  };
}

const coveredIndexes = new Map<string, number>();

/**
 * Whether the index can be trusted for a word search: every live issue of the team
 * has a row. "At least one row" was the old test, and it failed exactly when an index
 * was partly built — a team whose first edited issue got indexed, or a rebuild
 * that stopped half way — after which search silently missed everything not yet indexed.
 * The answer is kept for a few minutes so a burst of searches does not count twice each.
 */
async function indexCoversLiveIssues(teamId: string): Promise<boolean> {
  const expiresAt = coveredIndexes.get(teamId);

  if (expiresAt && expiresAt > Date.now()) return true;
  try {
    const [indexedIssues, liveIssues] = await Promise.all([
      prisma.searchDocument.count({ where: { teamId, kind: "issue" } }),
      prisma.issue.count({ where: { teamId, archivedAt: null } }),
    ]);
    const covered = liveIssues === 0 || indexedIssues >= liveIssues;

    if (covered) {
      coveredIndexes.set(teamId, Date.now() + 5 * 60 * 1000);
    } else {
      coveredIndexes.delete(teamId);
    }

    return covered;
  } catch {
    return false;
  }
}

/**
 * The search entry point. Operator and issue-number queries stay on the live tables
 * (their behavior is unchanged; the index deliberately does not mirror labels, statuses
 * or cycles); word searches run against the index, falling back to the live path while
 * the index is missing or only partly built — and queuing the rebuild that ends that state.
 */
export async function searchTeam(
  teamId: string,
  teamSlug: string,
  rawQuery: string,
  opts: {
    userId?: string | null;
    role?: Role;
    guestProjectIds?: string[];
    limit?: number;
    cursor?: string | null;
  } = {},
): Promise<SearchResult> {
  const parsed = parseQuery(
    rawQuery,
    (await resolveTeamKeys(teamId, teamSlug)).keys,
  );

  if (isEmptyQuery(parsed)) {
    return { query: rawQuery, hits: [], applied: [], nextCursor: null };
  }
  if (parsed.operators.length > 0 || parsed.issueNumber !== null) {
    return searchTeamLive(teamId, teamSlug, rawQuery, opts);
  }

  const indexed = await indexCoversLiveIssues(teamId);

  if (!indexed) {
    // A rebuild that stopped half way, an index that fell behind: answer
    // from the live tables this once and queue the durable rebuild so the next one is
    // both fast and complete. The dedupe key keeps that to one queued job per team.
    const { enqueueJob } = await import("@/lib/services/jobs");

    await enqueueJob({
      kind: "search.reindex_team",
      teamId,
      payload: { teamId },
      dedupeKey: `search-reindex:${teamId}`,
    }).catch(() => undefined);

    return searchTeamLive(teamId, teamSlug, rawQuery, opts);
  }

  const result = await searchIndex(teamId, teamSlug, parsed, opts);

  return { ...result, query: rawQuery };
}
