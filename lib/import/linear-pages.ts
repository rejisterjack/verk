export type LinearNode = {
  identifier?: string;
  title: string;
  description?: string | null;
  priority: number;
  estimate?: number | null;
  dueDate?: string | null;
  state?: { name: string };
  assignee?: { email: string } | null;
  team?: { key: string };
  labels?: { nodes: { name: string }[] };
  project?: { name: string } | null;
  parent?: { identifier: string } | null;
  cycle?: { name?: string | null; number?: number | null } | null;
  comments?: {
    nodes: {
      body: string;
      createdAt?: string;
      parent?: { id: string } | null;
      id?: string;
      user?: { name?: string | null; email?: string | null } | null;
    }[];
  };
  attachments?: {
    nodes: { url: string; title?: string | null; subtitle?: string | null }[];
  };
  relations?: {
    nodes: { type: string; relatedIssue?: { identifier: string } | null }[];
  };
};

/**
 * Linear rejects any single query above 10,000 complexity points, and a connection multiplies
 * its children by its page size (50 when none is given). Per issue this query costs about 125
 * points (50 comments dominate it), so 25 issues a page is about 3,200: well inside the limit,
 * and the cost is the same for a team with long comment threads.
 */
export const LINEAR_PAGE_SIZE = 25;

const LINEAR_PAGE = `
  query($first: Int!, $after: String) {
    issues(first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        identifier
        title
        description
        priority
        estimate
        dueDate
        state { name }
        assignee { email }
        team { key }
        labels { nodes { name } }
        project { name }
        parent { identifier }
        cycle { name number }
        comments(first: 50) {
          nodes { id body createdAt user { name email } }
        }
        attachments(first: 25) {
          nodes { url title subtitle }
        }
        relations(first: 25) {
          nodes { type relatedIssue { identifier } }
        }
      }
    }
  }
`;

export async function fetchLinearIssuePages(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  cap = 2000,
) {
  const nodes: LinearNode[] = [];
  let after: string | undefined;
  let capped = false;

  while (nodes.length < cap) {
    const res = await fetchImpl("https://api.linear.app/graphql", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: apiKey,
      },
      body: JSON.stringify({
        query: LINEAR_PAGE,
        variables: { first: LINEAR_PAGE_SIZE, after: after ?? null },
      }),
    });

    if (res.status === 429) {
      throw new Error(
        "Linear rate limit reached (API keys get 3,000,000 complexity points an hour). Try again later.",
      );
    }
    if (!res.ok) {
      throw new Error(`Linear API error: ${res.status}`);
    }

    const json = (await res.json()) as {
      data?: {
        issues?: {
          pageInfo?: { hasNextPage: boolean; endCursor?: string | null };
          nodes: LinearNode[];
        };
      };
      errors?: Array<{ message: string }>;
    };

    if (json.errors?.length) {
      throw new Error(json.errors[0]!.message);
    }

    const page = json.data?.issues;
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
