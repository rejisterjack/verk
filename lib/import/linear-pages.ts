import type { LinearAttachmentNode } from "@/lib/import/linear-files";
import type { LinearReactionNode } from "@/lib/import/linear-reactions";

import { AsyncLocalStorage } from "node:async_hooks";
import { nextLinearCursor } from "@/lib/import/linear-cursor";
import {
  LINEAR_CYCLES_QUERY,
  LINEAR_DOCUMENTS,
  LINEAR_ISSUE_ATTACHMENTS_QUERY,
  LINEAR_ISSUES_BY_ID_QUERY,
  LINEAR_ISSUE_COMMENTS_QUERY,
  LINEAR_ISSUE_PAGE_QUERY,
  LINEAR_ISSUE_REFS_QUERY,
  LINEAR_ISSUE_RELATIONS_QUERY,
  LINEAR_LABELS_QUERY,
  LINEAR_PROJECT_STATUSES_QUERY,
  LINEAR_PROJECTS_QUERY,
  LINEAR_TEAM_MEMBERS_QUERY,
  LINEAR_WORKFLOW_STATES_QUERY,
} from "@/lib/import/linear-documents";

/** One connection of a document: a page of nodes, and whether more follow. */
export type LinearConnection<T> = {
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  nodes: T[];
};

export type LinearCommentNode = {
  editedAt?: string | null;
  resolvedAt?: string | null;
  resolvingUser?: { email?: string | null } | null;
  resolvingComment?: { id: string } | null;
  body: string;
  createdAt?: string;
  /** The comment this one replies to, by Linear's id. */
  parent?: { id: string } | null;
  id?: string;
  updatedAt?: string | null;
  user?: { id?: string; name?: string | null; email?: string | null } | null;
  reactions?: LinearReactionNode[] | null;
};

export type LinearRelationNode = {
  type: string;
  relatedIssue?: { identifier: string } | null;
};

export type LinearStateSpan = {
  id: string;
  stateId: string;
  startedAt: string;
  endedAt?: string | null;
  state?: { name: string; type: string } | null;
};

export type LinearNode = {
  stateHistory?: LinearConnection<LinearStateSpan>;
  id?: string;
  identifier?: string;
  title: string;
  description?: string | null;
  priority: number;
  estimate?: number | null;
  dueDate?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  canceledAt?: string | null;
  /** Set when the issue was archived in Linear; it arrives archived. */
  archivedAt?: string | null;
  state?: { id?: string; name: string; type?: string | null };
  assignee?: { email: string } | null;
  creator?: {
    id?: string | null;
    name?: string | null;
    email: string | null;
  } | null;
  team?: { key: string };
  labels?: LinearConnection<{ id?: string; name: string }>;
  project?: { id?: string; name: string } | null;
  /**
   * The issue's cycle and project milestone, by Linear's ids so an import can map them
   * exactly. Linear calls the milestone `projectMilestone`.
   */
  cycle?: { id?: string; name?: string | null; number?: number | null } | null;
  projectMilestone?: { id: string } | null;
  parent?: { identifier: string } | null;
  /** The people who follow the issue, by the address Linear knows them by. */
  subscribers?: LinearConnection<{ email: string | null }>;
  comments?: LinearConnection<LinearCommentNode>;
  attachments?: LinearConnection<LinearAttachmentNode>;
  relations?: LinearConnection<LinearRelationNode>;
};

/** Keep the fan-out of comments, reactions and subscribers within the source complexity budget. */
export const LINEAR_PAGE_SIZE = 10;

const ENDPOINT = "https://api.linear.app/graphql";

export type LinearFetch = typeof fetch;

/** A Linear `IssueFilter` as a plain object, passed to the query as a variable. */
export type LinearIssueFilter = Record<string, unknown> | null | undefined;

/**
 * One GraphQL request to Linear, with the errors every caller reports the same way: the rate
 * limit (keys get 3,000,000 complexity points an hour), an HTTP failure, and the first query
 * error when the document itself was refused.
 */
/**
 * Linear's rate limit, as the run needs it: a wait Linear asked for is honored, not guessed,
 * and is not a failure of the import.
 */
export class LinearRateLimited extends Error {
  /** When Linear will answer again (epoch milliseconds); null when it did not say. */
  readonly retryAt: number | null;

  constructor(retryAt: number | null) {
    super(
      retryAt
        ? `Linear rate limit reached; Linear asks to wait until ${new Date(retryAt).toISOString()}.`
        : "Linear rate limit reached (API keys get 3,000,000 complexity points an hour). Try again later.",
    );
    this.name = "LinearRateLimited";
    this.retryAt = retryAt;
  }
}

/** `Retry-After` as a number of seconds or an HTTP date, in epoch milliseconds; null if neither. */
function retryAtFrom(header: string): number | null {
  const seconds = Number(header);
  const at = Number.isFinite(seconds)
    ? Date.now() + seconds * 1_000
    : new Date(header).getTime();

  return Number.isFinite(at) && at > 0 && at < 8.64e15 ? at : null;
}

type RequestBudget = {
  waitUntil?: number;
  requests: number;
  cost: number;
  beforeRequest?: () => Promise<void>;
};
export const importBudget = new AsyncLocalStorage<RequestBudget>();

function quotaReset(headers: Headers, cost: number) {
  const now = Date.now();
  let wait = 0;
  for (const type of [
    "requests",
    "complexity",
    "endpoint-requests",
    "endpoint-complexity",
  ]) {
    const balance = headers.get("x-ratelimit-" + type + "-remaining");
    if (
      balance === null ||
      Number(balance) >= (type.endsWith("complexity") ? Math.max(1, cost) : 1)
    )
      continue;
    const raw = Number(headers.get("x-ratelimit-" + type + "-reset"));
    const reset = raw < 1e11 ? raw * 1000 : raw;
    if (reset > now && reset < now + 86400000) wait = Math.max(wait, reset);
  }
  return wait;
}

export async function linearGraphQL<T>(
  apiKey: string,
  query: string,
  variables: Record<string, unknown> = {},
  fetchImpl: LinearFetch = fetch,
): Promise<T> {
  const budget = importBudget.getStore();
  if (budget?.waitUntil && budget.waitUntil > Date.now())
    throw new LinearRateLimited(budget.waitUntil);
  await budget?.beforeRequest?.();
  const res = await fetchImpl(ENDPOINT, {
    signal: AbortSignal.timeout(45_000),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: apiKey,
    },
    body: JSON.stringify({ query, variables }),
  });

  const headers = res.headers ?? new Headers();
  const cost = Number(
    headers.get("x-complexity") ?? headers.get("complexity") ?? 0,
  );
  const used = Number.isFinite(cost) && cost > 0 ? cost : 0;
  const reset = quotaReset(headers, used);
  const retry = headers.get("retry-after");
  const at = retry ? retryAtFrom(retry) : null;
  if (budget) {
    budget.requests++;
    budget.cost += used;
    if (reset) budget.waitUntil = reset;
  }
  if (res.status === 429)
    throw new LinearRateLimited(Math.max(at ?? 0, reset) || null);
  const json = (await res.json().catch(() => null)) as {
    data?: T;
    errors?: Array<{ message: string; extensions?: { code?: string } }>;
  } | null;
  if (
    json?.errors?.some((e) =>
      ["RATELIMITED", "RATE_LIMITED"].includes(e.extensions?.code ?? ""),
    )
  ) {
    throw new LinearRateLimited(Math.max(at ?? 0, reset) || null);
  }
  if (!res.ok) throw new Error(`Linear API error: ${res.status}`);
  if (json?.errors?.length) throw new Error(json.errors[0]!.message);
  if (!json?.data) throw new Error("Linear returned no data");

  return json.data;
}

async function collectPages<T>(
  read: (after?: string) => Promise<LinearConnection<T>>,
): Promise<T[]> {
  const result: T[] = [];
  const seen = new Set<string>();
  let after: string | undefined;

  do {
    const page = await read(after);

    for (const node of page.nodes) result.push(node);
    after = nextLinearCursor(page, seen);
  } while (after);

  return result;
}

type IssuePage<T> = {
  pageInfo: { hasNextPage: boolean; endCursor?: string | null };
  nodes: T[];
};

/**
 * One page of issues with everything an import needs. `filter` narrows the query on Linear's
 * side (`{ team: { key: { eq: "ENG" } } }`), so a team's import never pages through the rest of
 * the workspace.
 */
export async function fetchLinearIssuePage(
  apiKey: string,
  args: { after?: string | null; first?: number; filter?: LinearIssueFilter },
  fetchImpl: LinearFetch = fetch,
): Promise<IssuePage<LinearNode>> {
  const data = await linearGraphQL<{ issues: IssuePage<LinearNode> }>(
    apiKey,
    LINEAR_ISSUE_PAGE_QUERY,
    {
      first: args.first ?? LINEAR_PAGE_SIZE,
      after: args.after ?? null,
      filter: args.filter ?? null,
    },
    fetchImpl,
  );

  return data.issues;
}

export async function fetchLinearIssuePages(
  apiKey: string,
  fetchImpl: LinearFetch = fetch,
  cap = 2000,
) {
  const nodes: LinearNode[] = [];
  let after: string | undefined;
  let capped = false;

  while (nodes.length < cap) {
    const page = await fetchLinearIssuePage(apiKey, { after }, fetchImpl);
    const batch = page?.nodes ?? [];

    nodes.push(...batch);
    if (nodes.length >= cap) {
      capped = true;
      break;
    }
    if (!page?.pageInfo?.hasNextPage || !page.pageInfo.endCursor) break;
    after = page.pageInfo.endCursor;
  }

  return { nodes: nodes.slice(0, cap), capped };
}

export type LinearChildKind =
  | "comments"
  | "attachments"
  | "relations"
  | "labels"
  | "subscribers"
  | "stateHistory";
export type LinearChildNode =
  | LinearCommentNode
  | LinearAttachmentNode
  | LinearRelationNode
  | LinearStateSpan
  | { id?: string; name: string }
  | { email: string | null };

const CHILD_DOCUMENTS = {
  stateHistory: LINEAR_DOCUMENTS.issueHistory,
  labels: LINEAR_DOCUMENTS.issueLabels,
  subscribers: LINEAR_DOCUMENTS.issueSubscribers,
  comments: LINEAR_ISSUE_COMMENTS_QUERY,
  attachments: LINEAR_ISSUE_ATTACHMENTS_QUERY,
  relations: LINEAR_ISSUE_RELATIONS_QUERY,
} as const;

/**
 * The next page of one issue's comments, attachments or relations, past what the issue page
 * brought. An issue with a long thread is completed this way, instead of being cut short.
 */
export async function fetchLinearIssueChildren(
  apiKey: string,
  issueId: string,
  kind: LinearChildKind,
  after: string,
  fetchImpl: LinearFetch = fetch,
): Promise<IssuePage<LinearChildNode>> {
  const data = await linearGraphQL<{
    issue: { [K in LinearChildKind]: IssuePage<LinearChildNode> } | null;
  }>(apiKey, CHILD_DOCUMENTS[kind], { id: issueId, after }, fetchImpl);

  const page = data.issue?.[kind];

  if (!page)
    throw new Error(`Linear issue ${issueId} no longer exposes ${kind}`);

  return page;
}

export type LinearStateNode = {
  id: string;
  name: string;
  type: string;
  position: number;
  color?: string | null;
};

/** The workflow states of one Linear team, in the order Linear shows them. */
export async function fetchLinearWorkflowStates(
  apiKey: string,
  teamKey: string,
  fetchImpl: LinearFetch = fetch,
): Promise<{ nodes: LinearStateNode[] }> {
  const nodes = await collectPages(async (after) => {
    const data = await linearGraphQL<{
      workflowStates: LinearConnection<LinearStateNode>;
    }>(
      apiKey,
      LINEAR_WORKFLOW_STATES_QUERY,
      { key: teamKey, after },
      fetchImpl,
    );

    return data.workflowStates;
  });

  return { nodes: nodes.sort((a, b) => a.position - b.position) };
}

export type LinearIssueRef = {
  id?: string | null;
  identifier?: string | null;
  /** When the issue last changed in Linear; the final check of a run compares it. */
  updatedAt?: string | null;
  state?: { name: string; type?: string | null } | null;
  creator?: {
    id?: string | null;
    name?: string | null;
    email: string | null;
  } | null;
};

/**
 * One page of issues reduced to what a plan needs: the identifier, its state and who created it.
 * Fifty a page, because each one costs a few complexity points and nothing more.
 */
/**
 * The issues behind up to fifty source ids, wherever they are now. Deleted ids and ids
 * this key cannot see simply do not come back.
 */
export async function lookupLinearIssues(
  apiKey: string,
  ids: string[],
  fetchImpl: LinearFetch = fetch,
): Promise<{ id: string; identifier: string | null; teamKey: string | null }[]> {
  if (!ids.length) return [];

  const data = await linearGraphQL<{
    nodes: {
      id: string;
      identifier?: string | null;
      team?: { key?: string | null } | null;
    }[];
  }>(apiKey, LINEAR_ISSUES_BY_ID_QUERY, { ids: ids.slice(0, 50) }, fetchImpl);

  return (data.nodes ?? []).map((node) => ({
    id: node.id,
    identifier: node.identifier ?? null,
    teamKey: node.team?.key ?? null,
  }));
}

export async function fetchLinearIssueRefs(
  apiKey: string,
  args: { after?: string | null; filter?: LinearIssueFilter },
  fetchImpl: LinearFetch = fetch,
): Promise<IssuePage<LinearIssueRef>> {
  const data = await linearGraphQL<{ issues: IssuePage<LinearIssueRef> }>(
    apiKey,
    LINEAR_ISSUE_REFS_QUERY,
    { first: 50, after: args.after ?? null, filter: args.filter ?? null },
    fetchImpl,
  );

  return data.issues;
}

export type LinearLabelNode = {
  archivedAt?: string | null;
  id: string;
  name: string;
  color?: string | null;
  /** A group other labels hang under: not something an issue can carry itself. */
  isGroup?: boolean;
  /** The group this label sits in. */
  parent?: { id: string; name: string } | null;
};

/** A team's labels, archived ones included. */
export async function fetchLinearLabels(
  apiKey: string,
  teamKey: string,
  fetchImpl: LinearFetch = fetch,
): Promise<LinearLabelNode[]> {
  return collectPages(async (after) => {
    const data = await linearGraphQL<{
      issueLabels: LinearConnection<LinearLabelNode>;
    }>(apiKey, LINEAR_LABELS_QUERY, { key: teamKey, after }, fetchImpl);

    return data.issueLabels;
  });
}

export type LinearCycleNode = {
  id: string;
  /** Linear lets a cycle go unnamed. */
  name?: string | null;
  number: number;
  startsAt: string;
  endsAt: string;
  completedAt?: string | null;
  /** The cycle the team is in now. */
  archivedAt?: string | null;
  isActive?: boolean;
};

/** A team's cycles, completed ones included, oldest first. */
export async function fetchLinearCycles(
  apiKey: string,
  teamKey: string,
  fetchImpl: LinearFetch = fetch,
): Promise<LinearCycleNode[]> {
  const nodes = await collectPages(async (after) => {
    const data = await linearGraphQL<{
      cycles: LinearConnection<LinearCycleNode>;
    }>(apiKey, LINEAR_CYCLES_QUERY, { key: teamKey, after }, fetchImpl);

    return data.cycles;
  });

  return nodes.sort((a, b) => a.number - b.number);
}

export type LinearProjectNode = {
  attachments?: LinearConnection<LinearAttachmentNode>;
  archivedAt?: string | null;
  id: string;
  name: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  /** Linear's `ProjectStatus`: the workspace status the project is in, by its source id. */
  status?: {
    id?: string | null;
    name: string;
    type: string;
    position?: number | null;
    description?: string | null;
    color?: string | null;
    indefinite?: boolean | null;
    archivedAt?: string | null;
    createdAt?: string | null;
    updatedAt?: string | null;
  } | null;
  lead?: { email: string | null } | null;
  /** The initiatives the project belongs to; a project can sit under several. */
  initiatives?: LinearConnection<{
    id: string;
    name: string;
    targetDate?: string | null;
  }>;
  /** The project's milestones, `projectMilestones` in Linear. */
  projectMilestones?: LinearConnection<{
    id: string;
    name: string;
    targetDate?: string | null;
  }>;
  documents?: LinearConnection<{
    id: string;
    title: string;
    content?: string | null;
    createdAt?: string;
    updatedAt?: string;
  }>;
};

type LinearProjectStatus = NonNullable<LinearProjectNode["status"]> & { id: string };

export async function fetchLinearProjectStatuses(apiKey: string, fetchImpl: LinearFetch = fetch) {
  const rows: LinearProjectStatus[] = [];
  const seen = new Set<string>();
  let after: string | undefined;
  do {
    const data = await linearGraphQL<{ projectStatuses: IssuePage<LinearProjectStatus> }>(
      apiKey, LINEAR_PROJECT_STATUSES_QUERY, { after: after ?? null }, fetchImpl,
    );
    rows.push(...data.projectStatuses.nodes);
    after = nextLinearCursor(data.projectStatuses, seen);
  } while (after);
  return rows;
}

/**
 * One page of the team's projects with what hangs off them (lead, status, initiatives,
 * milestones, documents). Linear has no filter for a project's teams, so the page is read
 * through the team. Twenty a page, since each project costs a few hundred complexity points.
 */
export async function fetchLinearProjects(
  apiKey: string,
  teamKey: string,
  args: { after?: string | null },
  fetchImpl: LinearFetch = fetch,
): Promise<IssuePage<LinearProjectNode>> {
  const data = await linearGraphQL<{
    teams: { nodes: ({ projects: IssuePage<LinearProjectNode> } | null)[] };
  }>(
    apiKey,
    LINEAR_PROJECTS_QUERY,
    { first: 20, after: args.after ?? null, key: teamKey },
    fetchImpl,
  );

  const page = data.teams.nodes[0]?.projects;

  if (!page) return { pageInfo: { hasNextPage: false }, nodes: [] };

  for (const project of page.nodes) {
    for (const key of [
      "initiatives",
      "projectMilestones",
      "documents",
      "attachments",
    ] as const) {
      const connection = project[key];

      if (!connection?.pageInfo?.hasNextPage) continue;
      const document = {
        attachments: LINEAR_DOCUMENTS.projectFiles,
        initiatives: LINEAR_DOCUMENTS.projectInitiatives,
        projectMilestones: LINEAR_DOCUMENTS.projectMilestones,
        documents: LINEAR_DOCUMENTS.projectDocuments,
      }[key];
      const seen = new Set<string>();
      let after = nextLinearCursor(connection, seen);

      while (after) {
        const child = await linearGraphQL<{
          project: Record<typeof key, LinearConnection<{ id?: string }>>;
        }>(apiKey, document, { id: project.id, after }, fetchImpl);
        const next = child.project[key];

        (connection.nodes as { id?: string }[]).push(...next.nodes);
        after = nextLinearCursor(next, seen);
      }
      connection.pageInfo = { hasNextPage: false };
    }
  }

  return page;
}

export type LinearMemberNode = {
  id: string;
  name: string;
  email: string;
  active: boolean;
};

/** The members of the Linear team. */
export async function fetchLinearTeamMembers(
  apiKey: string,
  teamKey: string,
  fetchImpl: LinearFetch = fetch,
): Promise<LinearMemberNode[]> {
  return collectPages(async (after) => {
    const data = await linearGraphQL<{
      teams: { nodes: { members: LinearConnection<LinearMemberNode> }[] };
    }>(apiKey, LINEAR_TEAM_MEMBERS_QUERY, { key: teamKey, after }, fetchImpl);

    return data.teams.nodes[0]?.members ?? { nodes: [] };
  });
}

export async function discoverLinearTeam(
  apiKey: string,
  key: string,
  fetchImpl: LinearFetch = fetch,
) {
  const data = await linearGraphQL<{
    organization: { id: string; name: string; urlKey: string };
    viewer: { id: string };
    teams: {
      nodes: {
        id: string;
        name: string;
        key: string;
        visibility: string;
        cyclesEnabled: boolean;
        cycleDuration: number;
        triageEnabled: boolean;
        issueEstimationType: string;
        cycleCooldownTime?: number;
        autoCloseParentIssues?: boolean | null;
        autoArchivePeriod?: number;
        autoClosePeriod?: number | null;
        defaultIssueState?: { id: string } | null;
      }[];
    };
  }>(apiKey, LINEAR_DOCUMENTS.discovery, { key }, fetchImpl);
  const row = data.teams.nodes[0];

  if (
    !data.organization?.id ||
    !data.viewer?.id ||
    !row?.id ||
    row.key.toUpperCase() !== key.toUpperCase()
  )
    throw new Error("No accessible Linear team has the key " + key);
  const {
    id,
    name,
    visibility,
    cyclesEnabled,
    cycleDuration,
    triageEnabled,
    issueEstimationType,
  } = row;

  return {
    organization: data.organization,
    viewerId: data.viewer.id,
    team: {
      id,
      name,
      key,
      visibility,
      cyclesEnabled,
      cycleDuration,
      triageEnabled,
      issueEstimationType,
      cycleCooldownTime: row.cycleCooldownTime,
      autoCloseParentIssues: row.autoCloseParentIssues,
      autoArchivePeriod: row.autoArchivePeriod,
      autoClosePeriod: row.autoClosePeriod,
      defaultIssueState: row.defaultIssueState,
    },
  };
}

type TeamPreference = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  team?: { id: string } | null;
};
export type LinearTemplate = TeamPreference & {
  type: string;
  content?: string | null;
  hasFormFields: boolean;
  templateData: unknown;
};
export type LinearView = TeamPreference & {
  modelName: string;
  filterData: unknown;
  shared: boolean;
  owner: { id: string };
  viewPreferencesValues?: {
    layout?: string | null;
    issueGrouping?: string | null;
    issueSubGrouping?: string | null;
  } | null;
};
export async function fetchPreferencePage(
  apiKey: string,
  key: string,
  after: string | null,
  kind: "templates" | "views",
  fetchImpl: LinearFetch = fetch,
): Promise<LinearConnection<LinearTemplate | LinearView>> {
  if (kind === "templates") {
    const data = await linearGraphQL<{
      teams: { nodes: { templates: LinearConnection<LinearTemplate> }[] };
    }>(apiKey, LINEAR_DOCUMENTS.templates, { key, after }, fetchImpl);
    const page = data.teams.nodes[0]?.templates;
    if (!page) throw new Error("Linear returned no templates connection");
    return page;
  }
  const data = await linearGraphQL<{
    customViews: LinearConnection<LinearView>;
  }>(apiKey, LINEAR_DOCUMENTS.customViews, { key, after }, fetchImpl);
  return data.customViews;
}
