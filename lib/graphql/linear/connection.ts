import { GraphQLError } from "graphql";

export type PageArgs = {
  first?: number;
  last?: number;
  after?: string;
  before?: string;
  includeArchived?: boolean;
  /** Linear's `orderBy`: newest first by creation (the default) or by last update. */
  orderBy?: "createdAt" | "updatedAt" | null;
  /** Linear's `includeDisabled` on a user connection: deactivated users are hidden unless asked for. */
  includeDisabled?: boolean;
};
export type PageOrder = {
  createdAt?: "asc" | "desc";
  updatedAt?: "asc" | "desc";
  id?: "asc" | "desc";
};
/** The database order behind a connection page: Linear's `orderBy`, newest first, id as the tie-breaker. */
export function pageOrder(args: PageArgs): PageOrder[] {
  return [
    args.orderBy === "updatedAt"
      ? { updatedAt: "desc" }
      : { createdAt: "desc" },
    { id: "desc" },
  ];
}
const invalid = () =>
  new GraphQLError("Invalid pagination arguments or cursor", {
    extensions: { code: "BAD_USER_INPUT" },
  });
const encode = (kind: string, id: string) =>
  Buffer.from(kind + ":" + id).toString("base64url");

export async function connection<T extends { id: string }, R>(
  kind: string,
  args: PageArgs,
  fetch: (page: { take: number; cursor?: { id: string } }) => Promise<T[]>,
  toNode: (row: T) => R,
) {
  const backward = args.last != null || args.before != null;
  const count = args.first ?? args.last ?? 50;

  if (
    count < 1 ||
    count > 250 ||
    (backward && (args.first != null || args.after != null))
  )
    throw invalid();
  const cursor = args.after ?? args.before;
  let id: string | undefined;

  if (cursor != null) {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");

    id = raw.slice(kind.length + 1);
    if (!id || encode(kind, id) !== cursor) throw invalid();
  }
  // Keep the cursor row in the scoped read so an invalid or inaccessible cursor cannot silently skip records.
  const rows = await fetch({
    take: (backward ? -1 : 1) * (count + (id ? 2 : 1)),
    ...(id ? { cursor: { id } } : {}),
  });

  if (backward) rows.reverse();
  if (id && rows.shift()?.id !== id) throw invalid();
  const more = rows.length > count;
  const result = rows.slice(0, count);

  if (backward) result.reverse();
  const edges = result.map((row) => ({
    node: toNode(row),
    cursor: encode(kind, row.id),
  }));

  return {
    nodes: edges.map((edge) => edge.node),
    edges,
    pageInfo: {
      startCursor: edges.at(0)?.cursor ?? null,
      endCursor: edges.at(-1)?.cursor ?? null,
      hasNextPage: backward ? !!id : more,
      hasPreviousPage: backward ? more : !!id,
    },
  };
}
