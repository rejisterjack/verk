import { LinearRateLimited, linearGraphQL } from "@/lib/import/linear-pages";

/**
 * Preflight for an import: can this key read every collection the import takes, before any
 * member, setting or record is brought over. Each probe is one small read of a collection the
 * importer itself reads, shaped exactly as the importer's own documents are.
 *
 * A required collection that cannot be read stops the plan. An optional one is recorded as
 * limited, and the stage that reads it is skipped with a note rather than failed late.
 */

export type CollectionCheck = {
  collection: string;
  required: boolean;
  ok: boolean;
  /** `read`, `empty` or `not observed` for a readable collection; the reason when it is not. */
  detail: string | null;
};

export type Preflight = {
  checkedAt: string;
  checks: CollectionCheck[];
  /** Required collections this key cannot read. */
  missing: string[];
  /** Optional collections this key cannot read. */
  limited: string[];
};

type Probe = {
  collection: string;
  required: boolean;
  field: string;
  query: string;
};

const teamOf = `teams(first:1, filter:{key:{eq:$key}}){ nodes {`;

const PROBES: Probe[] = [
  {
    collection: "team",
    required: true,
    field: "teams",
    query: `query($key:String!){ ${teamOf} id } } }`,
  },
  {
    collection: "workflowStates",
    required: true,
    field: "workflowStates",
    query: `query($key:String!){ workflowStates(first:1, filter:{team:{key:{eq:$key}}}){ nodes { id } } }`,
  },
  {
    collection: "issues",
    required: true,
    field: "issues",
    query: `query($key:String!){ issues(first:1, filter:{team:{key:{eq:$key}}}, includeArchived:true){ nodes { id identifier } } }`,
  },
  {
    collection: "issueHistory",
    required: false,
    field: "issues",
    query: `query($key:String!){ issues(first:1, filter:{team:{key:{eq:$key}}}){ nodes { id history(first:1){ nodes { id } } } } }`,
  },
  {
    collection: "issueLabels",
    required: false,
    field: "issueLabels",
    query: `query($key:String!){ issueLabels(first:1, filter:{team:{key:{eq:$key}}}, includeArchived:true){ nodes { id } } }`,
  },
  {
    collection: "cycles",
    required: false,
    field: "cycles",
    query: `query($key:String!){ cycles(first:1, filter:{team:{key:{eq:$key}}}, includeArchived:true){ nodes { id } } }`,
  },
  {
    collection: "projects",
    required: false,
    field: "teams",
    query: `query($key:String!){ ${teamOf} projects(first:1, includeArchived:true){ nodes { id } } } } }`,
  },
  {
    collection: "documents",
    required: false,
    field: "teams",
    query: `query($key:String!){ ${teamOf} projects(first:1, includeArchived:true){ nodes { documents(first:1){ nodes { id } } } } } } }`,
  },
  {
    collection: "members",
    required: false,
    field: "teams",
    query: `query($key:String!){ ${teamOf} members(first:1){ nodes { id } } } } }`,
  },
  {
    collection: "templates",
    required: false,
    field: "teams",
    query: `query($key:String!){ ${teamOf} templates(first:1){ nodes { id } } } } }`,
  },
  {
    collection: "customViews",
    required: false,
    field: "customViews",
    query: `query($key:String!){ customViews(first:1, filter:{team:{key:{eq:$key}}}){ nodes { id } } }`,
  },
];

/** Whether a detail says the collection could be read but had nothing to show. */
const readable = (detail: string | null) =>
  detail === "read" || detail === "empty" || detail === "not observed";

/**
 * Reads every collection once with the key. A rate limit is passed on as it is: it is not a
 * denial, and the plan is retried when Linear asks.
 */
export async function preflightCollections(
  apiKey: string,
  teamKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Preflight> {
  const checks: CollectionCheck[] = [];

  for (const probe of PROBES) {
    try {
      const data = await linearGraphQL<Record<string, { nodes?: unknown[] }>>(
        apiKey,
        probe.query,
        { key: teamKey },
        fetchImpl,
      );
      const nodes = data[probe.field]?.nodes;

      checks.push({
        collection: probe.collection,
        required: probe.required,
        ok: true,
        // A team with no project has no documents to observe; that is not a denial.
        detail: nodes == null ? "not observed" : nodes.length ? "read" : "empty",
      });
    } catch (error) {
      if (error instanceof LinearRateLimited) throw error;
      checks.push({
        collection: probe.collection,
        required: probe.required,
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    checks,
    missing: checks
      .filter((check) => check.required && !check.ok)
      .map((check) => check.collection),
    limited: checks
      .filter((check) => !check.required && !check.ok)
      .map((check) => check.collection),
  };
}

/** The collections an import may read, by name. A probe that did not run counts as readable. */
export function readableCollections(preflight: Preflight | undefined) {
  const limited = new Set(
    (preflight?.checks ?? []).filter((check) => !readable(check.detail)).map((check) => check.collection),
  );

  return {
    history: !limited.has("issueHistory"),
    labels: !limited.has("issueLabels"),
    cycles: !limited.has("cycles"),
    projects: !limited.has("projects"),
    documents: !limited.has("documents"),
    templates: !limited.has("templates"),
    views: !limited.has("customViews"),
  };
}
