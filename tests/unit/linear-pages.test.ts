import { describe, expect, it, vi } from "vitest";

import { LINEAR_DOCUMENTS } from "@/lib/import/linear-documents";
import {
  discoverLinearTeam,
  fetchLinearCycles,
  fetchLinearIssueChildren,
  fetchLinearIssuePage,
  fetchLinearIssuePages,
  fetchLinearIssueRefs,
  fetchLinearLabels,
  fetchLinearProjects,
  fetchLinearProjectStatuses,
  fetchLinearTeamMembers,
  fetchLinearWorkflowStates,
  fetchPreferencePage,
} from "@/lib/import/linear-pages";

/** What Linear answers to each document when a team has none of it. */
const EMPTY = {
  issues: { pageInfo: { hasNextPage: false }, nodes: [] },
  workflowStates: { nodes: [] },
  issueLabels: { nodes: [] },
  cycles: { nodes: [] },
  teams: { nodes: [] },
};

function linearResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const asFetch = (impl: () => Promise<Response>) =>
  vi.fn(impl) as unknown as typeof fetch;

const sent = (fetchImpl: unknown) => {
  const call = (fetchImpl as { mock: { calls: unknown[][] } }).mock
    .calls[0]! as unknown as [string, RequestInit];

  return {
    url: call[0],
    headers: call[1].headers as Record<string, string>,
    body: JSON.parse(String(call[1].body)) as {
      query: string;
      variables: Record<string, unknown>;
    },
  };
};

describe("Linear pages", () => {
  it("asks for one page with the team filter and the cursor, and sends the key raw", async () => {
    const fetchImpl = asFetch(async () =>
      linearResponse({
        issues: {
          pageInfo: { hasNextPage: true, endCursor: "c2" },
          nodes: [{ id: "i1", identifier: "ENG-1", title: "One", priority: 2 }],
        },
      }),
    );

    const page = await fetchLinearIssuePage(
      "lin_api_x",
      { after: "c1", filter: { team: { key: { eq: "ENG" } } } },
      fetchImpl,
    );
    const request = sent(fetchImpl);

    expect(request.url).toBe("https://api.linear.app/graphql");
    expect(request.headers.Authorization).toBe("lin_api_x");
    expect(request.body.variables).toEqual({
      first: 10,
      after: "c1",
      filter: { team: { key: { eq: "ENG" } } },
    });
    expect(request.body.query).toContain("filter: $filter");
    expect(page.pageInfo.endCursor).toBe("c2");
    expect(page.nodes[0]?.identifier).toBe("ENG-1");
  });

  it("stops at the cap and says so", async () => {
    let page = 0;
    const fetchImpl = asFetch(async () => {
      page += 1;

      return linearResponse({
        issues: {
          pageInfo: { hasNextPage: page < 3, endCursor: `c${page}` },
          nodes: [{ identifier: `ENG-${page}`, title: "t", priority: 0 }],
        },
      });
    });

    const result = await fetchLinearIssuePages("k", fetchImpl, 2);

    expect(result.nodes.map((node) => node.identifier)).toEqual([
      "ENG-1",
      "ENG-2",
    ]);
    expect(result.capped).toBe(true);
  });

  it("reports Linear's refusals the same way every time", async () => {
    await expect(
      fetchLinearIssuePage(
        "k",
        {},
        asFetch(async () => new Response(null, { status: 429 })),
      ),
    ).rejects.toThrow(/rate limit/);
    await expect(
      fetchLinearIssuePage(
        "k",
        {},
        asFetch(async () => new Response(null, { status: 500 })),
      ),
    ).rejects.toThrow("Linear API error: 500");
    await expect(
      fetchLinearIssuePage(
        "k",
        {},
        asFetch(
          async () =>
            new Response(
              JSON.stringify({ errors: [{ message: "Not authorized" }] }),
              {
                status: 200,
              },
            ),
        ),
      ),
    ).rejects.toThrow("Not authorized");
  });

  it("returns a team's states in Linear's order", async () => {
    const fetchImpl = asFetch(async () =>
      linearResponse({
        workflowStates: {
          nodes: [
            { id: "b", name: "Done", type: "completed", position: 0.5 },
            { id: "a", name: "Todo", type: "unstarted", position: 0.25 },
          ],
        },
      }),
    );

    const { nodes } = await fetchLinearWorkflowStates("k", "ENG", fetchImpl);

    expect(nodes.map((node) => node.name)).toEqual(["Todo", "Done"]);
    expect(sent(fetchImpl).body.variables).toEqual({ key: "ENG" });
  });

  it("asks for references fifty at a time, with only what a plan needs", async () => {
    const fetchImpl = asFetch(async () =>
      linearResponse({
        issues: {
          pageInfo: { hasNextPage: false },
          nodes: [
            { identifier: "ENG-1", state: { name: "Todo", type: "unstarted" } },
          ],
        },
      }),
    );

    const page = await fetchLinearIssueRefs(
      "k",
      { filter: { team: { key: { eq: "ENG" } } } },
      fetchImpl,
    );

    expect(page.nodes[0]?.state?.name).toBe("Todo");
    expect(sent(fetchImpl).body.variables).toMatchObject({ first: 50 });
    expect(sent(fetchImpl).body.query).not.toContain("comments(");
  });

  it("asks for labels with their group and its flag, by the names Linear's schema has", async () => {
    const fetchImpl = asFetch(async () =>
      linearResponse({
        issueLabels: {
          nodes: [
            {
              id: "g1",
              name: "Status",
              color: "#94a3b8",
              isGroup: true,
              parent: null,
            },
            {
              id: "l1",
              name: "In Progress",
              color: "yellow",
              isGroup: false,
              parent: { id: "g1", name: "Status" },
            },
          ],
        },
      }),
    );

    const labels = await fetchLinearLabels("k", "ENG", fetchImpl);

    expect(labels.map((label) => label.name)).toEqual([
      "Status",
      "In Progress",
    ]);
    expect(labels[0]?.isGroup).toBe(true);
    expect(labels[1]?.parent?.name).toBe("Status");
    expect(sent(fetchImpl).body.variables).toEqual({ key: "ENG" });
  });

  it("asks for a cycle's active flag, and not for names Linear's schema does not have", async () => {
    const fetchImpl = asFetch(async () =>
      linearResponse({
        cycles: {
          nodes: [
            {
              id: "c2",
              name: "Cycle 2",
              number: 2,
              startsAt: "2026-02-02T00:00:00.000Z",
              endsAt: "2026-02-13T00:00:00.000Z",
              isActive: true,
            },
            {
              id: "c1",
              name: null,
              number: 1,
              startsAt: "2026-01-19T00:00:00.000Z",
              endsAt: "2026-01-30T00:00:00.000Z",
              completedAt: "2026-01-30T00:00:00.000Z",
            },
          ],
        },
      }),
    );

    const cycles = await fetchLinearCycles("k", "ENG", fetchImpl);

    expect(cycles.map((cycle) => cycle.number)).toEqual([1, 2]);
    expect(cycles.map((cycle) => cycle.name)).toEqual([null, "Cycle 2"]);
    expect(cycles[1]?.isActive).toBe(true);
    expect(sent(fetchImpl).body.query).not.toContain("isCurrent");
  });

  it("reads a team's projects through the team, twenty at a time, with the cursor", async () => {
    const fetchImpl = asFetch(async () =>
      linearResponse({
        teams: {
          nodes: [
            {
              projects: {
                pageInfo: { hasNextPage: true, endCursor: "p2" },
                nodes: [
                  {
                    id: "lp1",
                    name: "Web",
                    initiatives: { nodes: [{ id: "li1", name: "Launch" }] },
                    projectMilestones: { nodes: [{ id: "lm1", name: "Beta" }] },
                  },
                ],
              },
            },
          ],
        },
      }),
    );

    const page = await fetchLinearProjects(
      "k",
      "ENG",
      { after: "p1" },
      fetchImpl,
    );

    expect(page.pageInfo.endCursor).toBe("p2");
    expect(page.nodes[0]?.projectMilestones?.nodes[0]?.id).toBe("lm1");
    expect(sent(fetchImpl).body.variables).toEqual({
      first: 20,
      after: "p1",
      key: "ENG",
    });
    expect(sent(fetchImpl).body.query).toContain("teams(first: 1, filter:");
  });

  it("answers a key no team has with no projects and no members", async () => {
    const fetchImpl = asFetch(async () =>
      linearResponse({ teams: { nodes: [] } }),
    );

    expect(await fetchLinearProjects("k", "NOPE", {}, fetchImpl)).toEqual({
      pageInfo: { hasNextPage: false },
      nodes: [],
    });
    expect(await fetchLinearTeamMembers("k", "NOPE", fetchImpl)).toEqual([]);
  });

  it("sends only the documents the contract test validates, and each one from a fetcher", async () => {
    const sentQueries = new Set<string>();
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { query: string };

      sentQueries.add(body.query);

      const last={pageInfo:{hasNextPage:false},nodes:[]};
      const more={pageInfo:{hasNextPage:true,endCursor:"next"},nodes:[]};
      return linearResponse({...EMPTY,
        viewer:{id:"me"},organization:{id:"org"},
        customViews:last,
        projectStatuses:last,
        teams:{nodes:[{id:"t1",key:"ENG",members:last,templates:last,projects:{...last,nodes:[{id:"p1",initiatives:more,attachments:more,projectMilestones:more,documents:more}]}}]},
        project:{initiatives:last,attachments:last,projectMilestones:last,documents:last},
        issue:{comments:last,attachments:last,relations:last,labels:last,subscribers:last,stateHistory:last},
      });
    }) as unknown as typeof fetch;

    await discoverLinearTeam("k","ENG",fetchImpl);
    await fetchLinearIssuePage("k", {}, fetchImpl);
    await fetchLinearIssueRefs("k", {}, fetchImpl);
    for (const kind of ["comments", "attachments", "relations","labels","subscribers","stateHistory"] as const) {
      await fetchLinearIssueChildren("k", "issue-1", kind, "", fetchImpl);
    }
    await fetchLinearWorkflowStates("k", "ENG", fetchImpl);
    await fetchLinearLabels("k", "ENG", fetchImpl);
    await fetchLinearCycles("k", "ENG", fetchImpl);
    await fetchLinearProjects("k", "ENG", {}, fetchImpl);
    await fetchLinearProjectStatuses("k", fetchImpl);
    await fetchLinearTeamMembers("k", "ENG", fetchImpl);
    await fetchPreferencePage("k", "ENG", null, "templates", fetchImpl);
    await fetchPreferencePage("k", "ENG", null, "views", fetchImpl);

    expect([...sentQueries].sort()).toEqual(
      Object.values(LINEAR_DOCUMENTS).sort(),
    );
  });
});