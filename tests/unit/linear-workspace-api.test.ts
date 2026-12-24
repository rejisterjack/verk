import { describe, it, expect, vi, beforeEach } from "vitest";
import { executeLinear } from "@/lib/graphql/linear/execute";
import { connection } from "@/lib/graphql/linear/connection";
import { myIssues } from "@/lib/services/my-issues";
import { nextLinearCursor } from "@/lib/import/linear-cursor";

const db = vi.hoisted(() => ({
  membership: { findMany: vi.fn() },
  team: { findMany: vi.fn(async () => [team]) },
  issue: { findMany: vi.fn(), findFirst: vi.fn() },
  notification:{findMany:vi.fn(),findFirst:vi.fn(),updateManyAndReturn:vi.fn()},
  issueSubscription:{upsert:vi.fn(),deleteMany:vi.fn()},
  issueStateHistory:{findMany:vi.fn()}, workflowStatus:{findFirst:vi.fn()},
  user: { findFirst: vi.fn() },
}));
const mutations = vi.hoisted(() => ({
  createIssue: vi.fn(),
  updateIssue: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/issues", () => mutations);
vi.mock("@/lib/services/comments", () => ({ addComment: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const principal = { userId: "u", workspaceId: "w", readOnly: false };
const workspace = { id: "w", name: "Acme", slug: "acme" };
const team = {
  id: "t",
  key: "ENG",
  keyAliases: [{ key: "OLD" }],
  name: "Engineering",
  slug: "eng",
  workspace,
};
const i = {
  id: "issue1",
  number: 12,
  teamId: "t",
  priority: "URGENT",
  title: "Fix it",
  estimate: "THREE",
  revision: 4,
  workflowStatus: { id: "s", teamId: "t", type: "started", name: "Doing" },
};
const run = (query: string, readOnly = false, variables = {}) =>
  executeLinear(
    new Request("http://localhost:23817/api/graphql", {
      method: "POST",
      body: JSON.stringify({ query, variables }),
    }),
    { ...principal, readOnly },
  );
beforeEach(() => {
  vi.clearAllMocks();
  db.membership.findMany.mockResolvedValue([
    { role: "GUEST", guestProjectIds: ["p"], team },
  ]);
  db.user.findFirst.mockResolvedValue({
    id: "u",
    name: "Ada",
    email: "ada@example.com",
    disabled: false,
  });
  db.issue.findMany.mockResolvedValue([i]);
  db.issue.findFirst.mockResolvedValue(i);
});
describe("Linear workspace schema", () => {
  it("reads scoped issue notifications and keeps archived items out by default",async()=>{
    db.notification.findMany.mockResolvedValue([{id:"n",userId:"u",issueId:i.id,teamId:"t",type:"REMINDER",createdAt:new Date(0)}]);
    const response=await run('{notifications(filter:{type:{eq:"issueReminder"}}){nodes{__typename category type ... on IssueNotification {issueId issue{identifier}}}}}');
    expect(await response.json()).toMatchObject({data:{notifications:{nodes:[{__typename:"IssueNotification",category:"reminders",type:"issueReminder",issueId:i.id,issue:{identifier:"ENG-12"}}]}}});
    const where=db.notification.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({userId:"u",archivedAt:null,AND:[{type:{in:["REMINDER"]}}]});
    expect(where.issue.OR[0].AND[0].projectId.in).toEqual(["p"]);
  });
  it("targets only the caller's notification group and supports archive recovery",async()=>{
    const before={id:"n",userId:"u",issueId:i.id,teamId:"t",type:"MENTIONED",createdAt:new Date(0)};
    db.notification.findFirst.mockResolvedValue(before);
    db.notification.updateManyAndReturn.mockImplementation(({data})=>[{...before,...data}]);
    const response=await run('mutation{notificationMarkUnreadAll(input:{id:"n"}){notifications{readAt}} notificationArchive(id:"n"){entity{archivedAt}} notificationUnarchive(id:"n"){entity{archivedAt}}}');
    const result=await response.json();
    expect(result.data.notificationArchive.entity.archivedAt).toBeTruthy();
    expect(result.data.notificationUnarchive.entity.archivedAt).toBeNull();
    expect(db.notification.updateManyAndReturn.mock.calls[0][0]).toMatchObject({where:{userId:"u",issueId:i.id,archivedAt:null},data:{readAt:null}});
    const invalid=await run('mutation{notificationArchiveAll(input:{}){success}}');
    expect((await invalid.json()).errors).toBeTruthy();
    expect(db.notification.updateManyAndReturn).toHaveBeenCalledTimes(3);
  });
  it("uses shared self-subscriptions and rejects ambiguous identities",async()=>{
    db.membership.findMany.mockResolvedValue([{role:"MEMBER",guestProjectIds:[],team}]);
    const result=await run('mutation{issueSubscribe(id:"ENG-12"){success} issueUnsubscribe(id:"ENG-12"){success}}');
    expect(await result.json()).toMatchObject({data:{issueSubscribe:{success:true},issueUnsubscribe:{success:true}}});
    expect(db.issueSubscription.upsert.mock.calls[0][0].create).toEqual({issueId:i.id,userId:"u"});
    expect(db.issueSubscription.deleteMany).toHaveBeenCalledWith({where:{issueId:i.id,userId:"u"}});
    const invalid=await run('mutation{issueSubscribe(id:"ENG-12",userId:"u",userEmail:"a@example.com"){success}}');
    expect((await invalid.json()).errors).toBeTruthy();
    expect(db.issueSubscription.upsert).toHaveBeenCalledTimes(1);
  });
 it("paginates issue state history under the same guest restrictions",async()=>{
    db.issueStateHistory.findMany.mockResolvedValue([{id:"span",stateId:"s",startedAt:new Date(0),endedAt:null}]);
    db.workflowStatus.findFirst.mockResolvedValue(i.workflowStatus);
    const res=await run('{issue(id:"ENG-12"){stateHistory(first:2){nodes{id startedAt endedAt stateId state{name}} pageInfo{hasNextPage}}}}');
    expect(await res.json()).toMatchObject({data:{issue:{stateHistory:{nodes:[{id:"span",startedAt:new Date(0).toISOString(),endedAt:null,stateId:"s",state:{name:"Doing"}}]}}}});
    const where=db.issueStateHistory.findMany.mock.calls[0][0].where;
    expect(where.issueId).toEqual(i.id);
    expect(where.issue.OR[0].AND[0]).toEqual({projectId:{in:["p"]}});
    expect(db.workflowStatus.findFirst).toHaveBeenCalledWith({where:{teamId:"t",id:"s"}});
 });
  it("resolves SDK-style fields, aliases, connections and workspace scope", async () => {
    const res = await run(
      `query Read($id:String!){
      viewer{id displayName} organization{id urlKey}
      issue(id:$id){identifier team{key} state{name type} priority estimate}
      issues(first:2,filter:{assignee:{isMe:{eq:true}}}){nodes{id} edges{cursor node{id}} pageInfo{hasNextPage}}
    }`,
      false,
      { id: "OLD-12" },
    );
    const result = await res.json();
    expect(result.errors).toBeUndefined();
    expect(result.data).toMatchObject({
      viewer: { id: "u", displayName: "Ada" },
      organization: { id: "w", urlKey: "acme" },
      issue: {
        identifier: "ENG-12",
        team: { key: "ENG" },
        state: { name: "Doing", type: "started" },
        priority: 1,
        estimate: 3,
      },
      issues: { nodes: [{ id: i.id }], pageInfo: { hasNextPage: false } },
    });
    expect(Number(res.headers.get("Complexity"))).toBeGreaterThan(0);
    expect(db.issue.findFirst.mock.calls[0][0].where).toMatchObject({
      // An issue is found by its current number or a former one.
      OR: [
        { teamId: "t", number: 12 },
        { previousNumbers: { some: { teamId: "t", number: 12 } } },
      ],
    });
    const [scope, , filter] = db.issue.findMany.mock.calls[0][0].where.AND;
    expect(scope.OR[0].teamId).toBe("t");
    expect(scope.OR[0].AND[0]).toEqual({ projectId: { in: ["p"] } });
    expect(scope.OR[0].AND[1].OR).toContainEqual({
      visibility: "RESTRICTED",
      readers: { some: { userId: "u" } },
    });
    expect(filter.assignee.AND).toEqual([{ id: "u" }]);
  });
  it("checks both credential and team permissions before writes", async () => {
    const query =
      'mutation {issueCreate(input:{teamId:"t",title:"Hello"}){success}}';
    expect((await run(query, true)).status).toBe(403);
    expect((await (await run(query)).json()).errors[0].extensions.code).toBe(
      "FORBIDDEN",
    );
    expect(mutations.createIssue).not.toHaveBeenCalled();
    db.membership.findMany.mockResolvedValue([
      { role: "MEMBER", guestProjectIds: [], team },
    ]);
    mutations.createIssue.mockResolvedValueOnce(i);
    expect((await (await run(query)).json()).data.issueCreate.success).toBe(
      true,
    );
    expect(mutations.createIssue).toHaveBeenCalledWith(
      "t",
      "u",
      expect.objectContaining({ title: "Hello" }),
    );
  });
  it("rejects oversized expanded fragment selections before reads", async () => {
    const response = await run(
      "query { issues(first:250){ nodes{...more} } } fragment more on Issue { children(first:250){ nodes{id} } }",
    );
    expect(response.status).toBe(400);
    expect(db.issue.findMany).not.toHaveBeenCalled();
  });
  it("checks the same guest scope on every My issues tab", async () => {
    for (const tab of [
      "assigned",
      "created",
      "subscribed",
      "activity",
    ] as const) {
      await myIssues("w", "u", tab, { open: true, unread: false, page: 0 });
    }
    const args = db.issue.findMany.mock.calls.map(([q]) => q.where.AND);
    for (const [scope] of args)
      expect(scope.OR[0].AND[0]).toEqual({ projectId: { in: ["p"] } });
    expect(args.map((a) => a[1])).toEqual([
      { assigneeId: "u" },
      { creatorId: "u", externalCreator: null },
      { subscriptions: { some: { userId: "u" } } },
      {
        OR: [
          { activities: { some: { actorId: "u" } } },
          { comments: { some: { authorId: "u" } } },
        ],
      },
    ]);
  });
});
describe("paging", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const identity = (row: { id: string }) => row.id;
  it("keeps forward and backward pages in order, rejects a foreign cursor", async () => {
    const first = await connection(
      "Issue",
      { first: 2 },
      async () => [...rows],
      identity,
    );
    expect(first.nodes).toEqual(["a", "b"]);
    expect(first.pageInfo.hasNextPage).toBe(true);
    const after = first.pageInfo.endCursor!;
    expect(
      (
        await connection(
          "Issue",
          { first: 1, after },
          async () => rows.slice(1),
          identity,
        )
      ).nodes,
    ).toEqual(["c"]);
    expect(
      (
        await connection(
          "Issue",
          { last: 1, before: after },
          async () => rows.slice(0, 2),
          identity,
        )
      ).nodes,
    ).toEqual(["a"]);
    await expect(
      connection("User", { after }, async () => rows, identity),
    ).rejects.toThrow(/cursor/);
  });
  it("never accepts a partial source page with a missing or repeated cursor", () => {
    const seen = new Set<string>();
    const page = { pageInfo: { hasNextPage: true, endCursor: "page2" } };
    expect(nextLinearCursor(page, seen)).toBe("page2");
    expect(() => nextLinearCursor(page, seen)).toThrow(/cursor/);
    expect(() =>
      nextLinearCursor({ pageInfo: { hasNextPage: true } }, seen),
    ).toThrow(/cursor/);
  });
});
