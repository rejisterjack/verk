import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(async () => []),
  $transaction:vi.fn(),
  importException:{createMany:vi.fn()},
  importRun: {
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
  },
  importMapping: {
    update:vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    createMany: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    count: vi.fn(),
  },
  // Nothing is in the crosswalk unless a test puts it there.
  importCheckpoint: { create: vi.fn(async () => ({ id: "checkpoint-1" })) },
  externalIdentity: { upsert: vi.fn(async () => ({ id: "person-1" })) },
  sourceMapping: {
    create:vi.fn(),
    findFirst:vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(async () => []),
    // A crosswalk write answers with the row, so its target id can be read back.
    upsert: vi.fn(async ({ create }: { create: { targetId: string } }) => ({
      id: "sm-1",
      targetId: create.targetId,
      sourceUpdatedAt: null,
    })),
    createMany: vi.fn(),
    delete: vi.fn(),
  },
  integrationCredential: { deleteMany: vi.fn(), findFirst: vi.fn() },
  workspace: { findUnique: vi.fn() },
  // The states stage turns Triage on for the team when the source has it.
  team: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })) },
  workflowStatus: { findMany: vi.fn(), create: vi.fn() },
  // Links parked for a later stage; none are parked in these tests.
  deferredEdge: { findMany: vi.fn(async () => []) },
  // A parent resolved by the links stage is read for its team, to keep sub-issues in one team.
  issue: {findFirst:vi.fn(async()=>({parentId:null,revision:0,updatedAt:new Date()})),update:vi.fn(), count: vi.fn(), findUnique: vi.fn(async () => ({ teamId: "t1" })), updateMany: vi.fn(async () => ({ count: 0 })) },
  membership: { findMany: vi.fn() },
  label: { findFirst: vi.fn(), create: vi.fn(async ({ data }) => ({ id: "l-new", ...data })) },
  // A missing label, project or cycle is created on first sight, as the CSV import does.
  project: { findFirst: vi.fn(), create: vi.fn(async ({ data }) => ({ id: "p-new", ...data })) },
  cycle: { findFirst: vi.fn(), create: vi.fn(async ({ data }) => ({ id: "cy-new", ...data })) },
  comment: { create: vi.fn() },
  // A created row always has an id; the import remembers it by that.
  issueLink: { create: vi.fn(async () => ({ id: "link-1" })) },
  attachment: { create: vi.fn() },
}));
const jobs = vi.hoisted(() => ({ enqueueJob: vi.fn() }));
const credentials = vi.hoisted(() => ({
  putIntegrationCredential: vi.fn(),
  readIntegrationSecret: vi.fn(),
}));
const pages = vi.hoisted(() => ({
  discoverLinearTeam:vi.fn(async()=>({team:{id:"team-eng",key:"ENG"},organization:{id:"org"}})),
  preflightCollections: vi.fn(async () => ({ checkedAt: new Date().toISOString(), missing: [], checks: [] })),
  fetchLinearIssuePage: vi.fn(async () => ({ pageInfo: { hasNextPage: false }, nodes: [] })),
  fetchLinearIssueRefs: vi.fn(),
  fetchLinearWorkflowStates: vi.fn(),
}));
const importWrite = vi.hoisted(() => ({ createImportedIssue: vi.fn() }));
const issuesService = vi.hoisted(() => ({ createIssue: vi.fn() }));
const labelsService = vi.hoisted(() => ({ createLabel: vi.fn() }));
const projectsService = vi.hoisted(() => ({ createProject: vi.fn() }));
const relationsService = vi.hoisted(() => ({ addRelation: vi.fn() }));
const subIssues = vi.hoisted(() => ({ assertValidParent: vi.fn() }));
const workflow = vi.hoisted(() => ({ getWorkflow: vi.fn() }));
const importStates = vi.hoisted(() => ({ importLinearStates: vi.fn() }));
const objects = vi.hoisted(() => ({
  importLinearLabels: vi.fn(),
  importLinearCycles: vi.fn(),
  importLinearProjects: vi.fn(),
  importLinearMembers: vi.fn(),
  mapRecord: vi.fn(),
  mappedId: vi.fn(),
}));
const events = vi.hoisted(() => ({ emitDomainEvent: vi.fn() }));
const storage = vi.hoisted(() => ({
  putObject: vi.fn(),
  objectStorageConfigured: vi.fn(),
  storageUnavailableMessage: (feature: string) =>
    `${feature} need object storage.`,
}));
const files = vi.hoisted(() => ({ fetchLinearFile: vi.fn() }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/services/jobs", () => jobs);
vi.mock("@/lib/services/integration-credentials", () => credentials);
vi.mock("@/lib/import/linear-pages", async () => {
  const actual = await vi.importActual<typeof import("@/lib/import/linear-pages")>(
    "@/lib/import/linear-pages",
  );
  return { ...actual, ...pages };
});
vi.mock("@/lib/services/import-write", () => importWrite);
vi.mock("@/lib/services/issues", () => issuesService);
vi.mock("@/lib/services/labels", () => labelsService);
vi.mock("@/lib/services/projects", () => projectsService);
vi.mock("@/lib/services/relations", () => relationsService);
vi.mock("@/lib/services/sub-issues", () => subIssues);
vi.mock("@/lib/services/workflow", () => workflow);
vi.mock("@/lib/services/domain-events", () => events);
vi.mock("@/lib/services/import-preflight", () => ({
  preflightCollections: pages.preflightCollections,
}));
vi.mock("@/lib/services/import-objects", () => objects);
vi.mock("@/lib/object-storage", () => storage);
vi.mock("@/lib/import/linear-files", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/import/linear-files")
  >("@/lib/import/linear-files");

  return { ...actual, ...files };
});
vi.mock("@/lib/services/import-states", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/services/import-states")
  >("@/lib/services/import-states");

  return { ...actual, ...importStates };
});
vi.mock("@/lib/services/import", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/import")>(
    "@/lib/services/import",
  );

  return { linkKind: actual.linkKind, RELATION_TYPE: actual.RELATION_TYPE };
});

import {
  cancelImportRun,
  retryImportRun,
  runImportStep,
  startImportRun,
} from "@/lib/services/import-run";

const RUN = {
  id: "run-1",
  teamId: "t1",
  workspaceId: "ws1",
  source: "linear-api",
  status: "queued",
  stage: "plan",
  cursor: null as string | null,
  counts: null as unknown,
  report: { teamKey: "ENG", errors: [] as string[] } as unknown,
  error: null as string | null,
  requestedById: "u1",
  startedAt: null as Date | null,
  finishedAt: null as Date | null,
  lockedAt: null as Date | null,
  lockedBy: null as string | null,
  createdAt: new Date("2026-12-18T10:00:00.000Z"),
  updatedAt: new Date("2026-12-18T10:00:00.000Z"),
};

/** The run as the database hands it back; a step reads it, then writes its result. */
let current: typeof RUN;

/** The write a step saves its result with: its last write (the claim comes first). */
const saved = () => db.importRun.updateMany.mock.calls.at(-1)![0];

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((action:(tx:typeof db)=>unknown)=>action(db));
  // A test that makes the credential store reject must not affect the next one.
  credentials.putIntegrationCredential.mockReset();
  RUN.report = {teamKey:"ENG",errors:[]};
  // A fresh report every time: steps append to its `errors` list.
  current = { ...RUN, report: { teamKey: "ENG", errors: [] } };
  // clearAllMocks keeps queued one-off values; drop any a test did not use.
  db.importRun.updateMany.mockReset();
  db.importRun.updateMany.mockImplementation(async ({ data }: { data?: Partial<typeof RUN> }) => {
    if (data && "lockedBy" in data && data.lockedBy) {
      current = { ...current, status: data.status ?? current.status, lockedBy: data.lockedBy, lockedAt: data.lockedAt ?? current.lockedAt };
    }
    return { count: 1 };
  });
  db.team.updateMany.mockResolvedValue({ count: 1 });
  db.workflowStatus.findMany.mockResolvedValue([]);
  db.issue.updateMany.mockResolvedValue({ count: 0 });
  db.importRun.findUnique.mockImplementation(async () => current);
  // A lookup answers with the current run only when it is the one asked for,
  // so a search for another run finds none.
  db.importRun.findFirst.mockImplementation(async ({ where }: { where: { id?: unknown } }) =>
    where?.id && typeof where.id === "object" && where.id !== null && "not" in where.id
      ? null
      : current,
  );
  db.importRun.create.mockResolvedValue({ id: "run-1" });
  credentials.readIntegrationSecret.mockResolvedValue("lin_api_x");
  db.team.findUnique.mockResolvedValue({
    id: "t1",
    key: "ENG",
    slug: "engineering",
    workspaceId: "ws1",
    keyAliases: [],
    estimateScale: "fibonacci",
  });
  db.membership.findMany.mockResolvedValue([
    { userId: "u-ada", user: { email: "ada@example.com" } },
  ]);
  db.issue.count.mockResolvedValue(0);
  db.importMapping.findMany.mockResolvedValue([]);
  db.importMapping.count.mockResolvedValue(0);
  db.importMapping.findFirst.mockResolvedValue(null);
  // Nothing was imported by an earlier run unless a test says so; text links rewrite to acme.
  objects.mappedId.mockResolvedValue(null);
  // No object storage unless a test turns it on; a file download only when a test provides one.
  storage.objectStorageConfigured.mockReturnValue(false);
  storage.putObject.mockReset();
  files.fetchLinearFile.mockReset();
  db.workspace.findUnique.mockResolvedValue({ slug: "acme" });
});

describe("startImportRun", () => {
  it("is for admins: the key is stored encrypted and the first step is queued", async () => {
    db.importRun.findFirst.mockResolvedValue(null);
    await startImportRun("t1", "u1", "ADMIN", {
      apiKey: " lin_api_x ",
      dryRun: true,
    });

    expect(credentials.putIntegrationCredential).toHaveBeenCalledWith(
      "ws1",
      "u1",
      "ADMIN",
      {
        provider: "linear-import",
        name: "import-run:run-1",
        secret: "lin_api_x",
        teamId: "t1",
      },
      // The credential is stored in the run's transaction, so the database handle follows.
      expect.anything(),
    );
    expect(db.importRun.create.mock.calls[0]![0].data).toMatchObject({
      teamId: "t1",
      workspaceId: "ws1",
      source: "linear-api",
      requestedById: "u1",
      report: { dryRun: true, teamKey: "ENG", errors: [] },
    });
    expect(jobs.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "import.run",
        payload: { runId: "run-1" },
        teamId: "t1",
      }),
      // The job is queued with the database handle.
      expect.anything(),
    );
    await expect(
      startImportRun("t1", "u1", "MEMBER", { apiKey: "k" }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("fails the run, instead of leaving it queued, when the key cannot be stored", async () => {
    db.importRun.findFirst.mockResolvedValue(null);
    credentials.putIntegrationCredential.mockRejectedValue(
      new Error("Credential encryption is not configured"),
    );

    await expect(
      startImportRun("t1", "u1", "ADMIN", { apiKey: "k" }),
    ).rejects.toThrow("Credential encryption is not configured");
    // The run and its credential are written in one transaction, so a failed
    // credential leaves no run behind to mark as failed.
    expect(db.importRun.update).not.toHaveBeenCalled();
    expect(jobs.enqueueJob).not.toHaveBeenCalled();
  });
});

describe("runImportStep", () => {
  it("does nothing while another step holds the run", async () => {
    db.importRun.updateMany.mockResolvedValue({ count: 0 });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(pages.fetchLinearIssueRefs).not.toHaveBeenCalled();
    expect(db.importRun.updateMany).toHaveBeenCalledTimes(1);
    expect(db.importRun.updateMany.mock.calls[0]![0].where).toMatchObject({
      id: "run-1",
      teamId: "t1",
      status: { in: ["queued", "running"] },
    });
  });

  it("a dry run counts the team and ends as a plan, without writing an issue", async () => {
    current = { ...RUN, report: { dryRun: true, teamKey: "ENG", errors: [] } };
    pages.fetchLinearIssueRefs.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          identifier: "ENG-1",
          state: { name: "Todo", type: "unstarted" },
          creator: { email: "ada@example.com" },
        },
        {
          identifier: "ENG-2",
          state: { name: "Backlog", type: "backlog" },
          creator: { email: "stranger@example.com" },
        },
      ],
    });
    pages.fetchLinearWorkflowStates.mockResolvedValue({
      nodes: [{ id: "s1", name: "Todo", type: "unstarted", position: 0.25 }],
    });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    // A plan is its own outcome: it read Linear and wrote nothing here.
    expect(saved().data).toMatchObject({ stage: "done", status: "planned" });
    // Nothing changed here, so nothing is re-indexed and no completion is announced.
    expect(jobs.enqueueJob).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "search.reindex_team" }),
    );
    expect(events.emitDomainEvent).not.toHaveBeenCalled();
    expect(saved().data.report.plan).toMatchObject({
      issues: 2,
      issuesByState: { Todo: 1, Backlog: 1 },
      creators: 2,
      creatorsNotMembers: 1,
      existingIssues: 0,
      freshTeam: true,
    });
    expect(importWrite.createImportedIssue).not.toHaveBeenCalled();
    expect(db.integrationCredential.deleteMany).toHaveBeenCalled();
  });

  it("a real run matches members before importing states", async () => {
    pages.fetchLinearIssueRefs.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [
        { identifier: "ENG-1", state: { name: "Todo", type: "unstarted" } },
      ],
    });
    pages.fetchLinearWorkflowStates.mockResolvedValue({ nodes: [] });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(saved().data).toMatchObject({
      stage: "users",
      status: "running",
    });
    expect(saved().data.finishedAt).toBeUndefined();
    expect(db.integrationCredential.deleteMany).not.toHaveBeenCalled();
  });

  it("refuses a team that already has issues of its own", async () => {
    db.issue.count.mockResolvedValueOnce(3);
    // One of the three came from an earlier import; that count is a raw query.
    db.$queryRaw.mockResolvedValueOnce([{ total: 1n }]);
    db.importMapping.findMany.mockResolvedValueOnce([{targetId:"i1"}]);
    db.importMapping.count.mockResolvedValue(1);
    pages.fetchLinearIssueRefs.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [
        { identifier: "ENG-1", state: { name: "Todo", type: "unstarted" } },
      ],
    });
    pages.fetchLinearWorkflowStates.mockResolvedValue({ nodes: [] });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(saved().data).toMatchObject({
      stage: "plan",
      status: "failed",
      error: expect.stringContaining(
        "2 issues that did not come from an import",
      ),
    });
    expect(db.integrationCredential.deleteMany).toHaveBeenCalled();
  });

  it("refuses a key that no Linear team has", async () => {
    pages.fetchLinearIssueRefs.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [],
    });
    pages.fetchLinearWorkflowStates.mockResolvedValue({ nodes: [] });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(saved().data).toMatchObject({ status: "failed" });
    expect(saved().data.error).toMatch(/No Linear team has the key ENG/);
  });

  it("the states stage gives the team its Linear states, then moves on", async () => {
    current = { ...RUN, stage: "states" };
    importStates.importLinearStates.mockResolvedValue({
      created: [{ id: "s9", name: "In Review" }],
      existing: 6,
      triage: true,
    });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(importStates.importLinearStates).toHaveBeenCalledWith(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      // Each stage is given the run, so it can record its progress on it.
      expect.anything(),
    );
    expect(saved().data).toMatchObject({
      stage: "labels",
      status: "running",
      counts: { statesCreated: 1 },
      report: { statesCreated: ["In Review"], triage: true },
    });
  });

  it("the object stages run in order: labels, cycles, projects, members, then issues", async () => {
    objects.importLinearLabels.mockResolvedValue({ created: 4, updated: 1 });
    objects.importLinearCycles.mockResolvedValue({ created: 12 });
    objects.importLinearProjects.mockResolvedValue({
      created: 3,
      updated: 0,
      milestones: 5,
      documents: 2,
      initiatives: 1,
    });
    objects.importLinearMembers.mockResolvedValue({
      mapped: 6,
      missing: 2,
      invited: 2,
    });

    current = { ...RUN, stage: "labels" };
    await runImportStep({ runId: "run-1", teamId: "t1" });
    expect(objects.importLinearLabels).toHaveBeenCalledWith(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      // The run carries the workspace and the source, so no scope is passed.
      expect.anything(),
    );
    expect(saved().data).toMatchObject({
      stage: "cycles",
      counts: { labels: 4, labelsUpdated: 1 },
    });

    current = { ...RUN, stage: "cycles" };
    await runImportStep({ runId: "run-1", teamId: "t1" });
    expect(objects.importLinearCycles).toHaveBeenCalledWith(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      // The run, then an empty scope.
      expect.anything(),
      undefined,
    );
    expect(saved().data).toMatchObject({
      stage: "projects",
      counts: { cycles: 12 },
    });

    current = { ...RUN, stage: "projects" };
    await runImportStep({ runId: "run-1", teamId: "t1" });
    expect(objects.importLinearProjects).toHaveBeenCalledWith(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      // The options also carry the page cursor, so match the fields named here.
      expect.objectContaining({
        requestedById: "u1",
        workspaceId: "ws1",
        members: expect.any(Map),
        // The run's report and how it writes a line, for pictures inside project documents.
        report: expect.any(Object),
        say: expect.any(Function),
      }),
    );
    expect(saved().data).toMatchObject({
      stage: "issues",
      counts: { projects: 3, milestones: 5, documents: 2, initiatives: 1 },
    });

    // Members are only invited when the run was started with that option.
    current = { ...RUN, stage: "users" };
    await runImportStep({ runId: "run-1", teamId: "t1" });
    expect(objects.importLinearMembers).toHaveBeenLastCalledWith(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      { scope:expect.objectContaining({workspaceId:"ws1"}),invite: false, invitedById: "u1", origin: expect.any(String) },
    );

    current = {
      ...RUN,
      stage: "users",
      report: { teamKey: "ENG", inviteMembers: true, errors: [] },
    };
    await runImportStep({ runId: "run-1", teamId: "t1" });
    expect(objects.importLinearMembers).toHaveBeenLastCalledWith(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      { scope:expect.objectContaining({workspaceId:"ws1"}),invite: true, invitedById: "u1", origin: expect.any(String) },
    );
    expect(saved().data).toMatchObject({
      stage: "states",
      counts: { members: 6, membersMissing: 2, membersInvited: 2 },
    });
  });

  it("the issues stage keeps numbers, states, people and dates, and moves on through the cursor", async () => {
    current = { ...RUN, stage: "issues" };
    pages.fetchLinearIssuePage
      .mockResolvedValueOnce({
        pageInfo: { hasNextPage: true, endCursor: "c2" },
        nodes: [
          {
            id: "n1",
            identifier: "ENG-5",
            title: "Child",
            description: "Body",
            priority: 2,
            estimate: 3,
            state: { name: "In Review", type: "started" },
            creator: { email: "ada@example.com" },
            assignee: { email: "ada@example.com" },
            labels: { nodes: [{ name: "bug" }] },
            project: { name: "Web" },
            cycle: { name: "Cycle 3", number: 3 },
            createdAt: "2024-01-02T03:04:05.000Z",
            updatedAt: "2024-01-06T03:04:05.000Z",
          },
          {
            id: "n2",
            identifier: "ENG-6",
            title: "In triage",
            priority: 0,
            state: { name: "Triage", type: "triage" },
            createdAt: "2024-02-01T00:00:00.000Z",
          },
          {
            id: "n3",
            identifier: "DES-9",
            title: "Another team's issue",
            priority: 0,
            state: { name: "Todo", type: "unstarted" },
          },
        ],
      })
      .mockResolvedValueOnce({ pageInfo: { hasNextPage: false }, nodes: [] });
    workflow.getWorkflow.mockResolvedValue([
      { id: "st-review", name: "In Review", type: "started", position: 5 },
      // The team has Triage on, so an issue in Linear's Triage lands there.
      { id: "st-triage", name: "Triage", type: "triage", position: -1 },
      { id: "st-todo", name: "Todo", type: "unstarted", position: 1 },
    ]);
    db.label.findFirst.mockResolvedValue(null);
    labelsService.createLabel.mockResolvedValue({ id: "l-bug" });
    db.project.findFirst.mockResolvedValue(null);
    projectsService.createProject.mockResolvedValue({ id: "p-web" });
    db.cycle.findFirst.mockResolvedValue({ id: "cy3" });
    importWrite.createImportedIssue.mockImplementation(
      async (_team: string, input: { number: number }) => ({
        id: `issue-${input.number}`,
      }),
    );
    issuesService.createIssue.mockResolvedValue({ id: "issue-new" });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    const writes = importWrite.createImportedIssue.mock.calls.map(
      (call) => call[1],
    );

    // Issues in triage are written first, so find each one by its number.
    const written = (number: number) => writes.find((write) => write.number === number);

    // ENG-5 keeps its number, its state, its people and its estimate on the team''s scale.
    expect(written(5)).toMatchObject({
      number: 5,
      status: "IN_PROGRESS",
      priority: "HIGH",
      estimate: "THREE",
      creatorId: "u-ada",
      assigneeId: "u-ada",
      workflowStatusId: "st-review",
      // The team has no such label or project, so each is created on first sight.
      labelIds: ["l-new"],
      projectId: "p-new",
      cycleId: "cy3",
      createdAt: new Date("2024-01-02T03:04:05.000Z"),
      updatedAt: new Date("2024-01-06T03:04:05.000Z"),
      triageAt: null,
    });
    // Linear's Triage state puts an issue in triage; the coarse status is backlog.
    expect(written(6)).toMatchObject({
      number: 6,
      status: "BACKLOG",
      triageAt: new Date("2024-02-01T00:00:00.000Z"),
    });
    expect(issuesService.createIssue).not.toHaveBeenCalled();
    expect(saved().data.report.errors).toContainEqual(expect.stringContaining("DES-9"));
    expect(importWrite.createImportedIssue).toHaveBeenCalledTimes(2);
    // The page is paged from the cursor Linear gave, and the stage moves on.
    expect(pages.fetchLinearIssuePage).toHaveBeenLastCalledWith(
      "lin_api_x",
      expect.objectContaining({ after: "c2" }),
    );
    expect(saved().data).toMatchObject({
      stage: "links",
      status: "running",
      counts: { issues: 2, preserved: 2 },
    });
  });

  it("lands a Linear duplicate in the canceled column, with the coarse status to match", async () => {
    current = { ...RUN, stage: "issues" };
    pages.fetchLinearIssuePage.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "n1",
          identifier: "ENG-7",
          title: "A duplicate",
          priority: 0,
          state: { id: "ls-dup", name: "Duplicate", type: "duplicate" },
        },
      ],
    });
    workflow.getWorkflow.mockResolvedValue([
      { id: "st-dup", name: "Duplicate", type: "canceled", position: 5 },
    ]);
    importWrite.createImportedIssue.mockResolvedValue({ id: "issue-7" });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    // Not backlog, and so not triage either: the status follows the column.
    expect(importWrite.createImportedIssue.mock.calls[0]![1]).toMatchObject({
      number: 7,
      status: "CANCELLED",
      workflowStatusId: "st-dup",
      triageAt: null,
    });
  });

  it("finds the column by Linear's state id before its name", async () => {
    current = { ...RUN, stage: "issues" };
    pages.fetchLinearIssuePage.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "n1",
          identifier: "ENG-8",
          title: "Renamed in Linear",
          priority: 0,
          state: { id: "ls-1", name: "Old name", type: "started" },
        },
      ],
    });
    workflow.getWorkflow.mockResolvedValue([
      { id: "st-review", name: "In Review", type: "started", position: 5 },
      { id: "st-old", name: "Old name", type: "started", position: 6 },
    ]);
    objects.mappedId.mockImplementation(
      async ({ sourceId }: { sourceId: string }) =>
        sourceId === "ls-1" ? "st-review" : null,
    );
    importWrite.createImportedIssue.mockResolvedValue({ id: "issue-8" });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(objects.mappedId).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: "ls-1", targetType: "state" }),
    );
    expect(importWrite.createImportedIssue.mock.calls[0]![1]).toMatchObject({
      number: 8,
      workflowStatusId: "st-review",
    });
  });

  it("leaves out an issue whose number is already used, instead of renumbering it", async () => {
    const { ConflictError } = await import("@/lib/errors");

    // A fresh report: its errors list is read here, and must not leak into another test's.
    current = {
      ...RUN,
      stage: "issues",
      report: { teamKey: "ENG", errors: [] },
    };
    pages.fetchLinearIssuePage.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "n1",
          identifier: "ENG-5",
          title: "Taken",
          priority: 0,
          state: { name: "Todo", type: "unstarted" },
        },
      ],
    });
    workflow.getWorkflow.mockResolvedValue([
      { id: "st-todo", name: "Todo", type: "unstarted", position: 1 },
    ]);
    importWrite.createImportedIssue.mockRejectedValueOnce(
      new ConflictError("Issue number 5 is already used", {}),
    );

    await runImportStep({ runId: "run-1", teamId: "t1" });

    // A number is an identity: the issue is not created under another one, by any path.
    expect(issuesService.createIssue).not.toHaveBeenCalled();
    expect(importWrite.createImportedIssue).toHaveBeenCalledTimes(1);
    expect(saved().data.report.errors).toContain(
      "ENG-5 is already used in this team by another issue, so it was not imported",
    );
    expect(saved().data.counts).toMatchObject({ collided: 1 });
    expect(saved().data.counts.issues ?? 0).toBe(0);
  });

  it("threads comments under their parent, dated as Linear dated them, and credits strangers", async () => {
    current = { ...RUN, stage: "issues" };
    pages.fetchLinearIssuePage.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "n1",
          identifier: "ENG-5",
          title: "Child",
          priority: 0,
          state: { name: "Todo", type: "unstarted" },
          comments: {
            nodes: [
              {
                id: "c2",
                body: "reply",
                createdAt: "2024-01-04T00:00:00.000Z",
                parent: { id: "c1" },
                user: { name: "Stranger", email: "s@x.io" },
              },
              {
                id: "c1",
                body: "first",
                createdAt: "2024-01-03T00:00:00.000Z",
                user: { name: "Ada", email: "ada@example.com" },
              },
            ],
          },
          attachments: {
            nodes: [{ url: "https://github.com/a/b/pull/1", title: "PR 1" }],
          },
        },
      ],
    });
    workflow.getWorkflow.mockResolvedValue([
      { id: "st-todo", name: "Todo", type: "unstarted", position: 1 },
    ]);
    importWrite.createImportedIssue.mockResolvedValue({ id: "issue-5" });
    db.comment.create.mockImplementation(async ({ data }) => ({
      id: `verk-${data.body.slice(0, 5)}`,
    }));

    await runImportStep({ runId: "run-1", teamId: "t1" });

    const [first, reply] = db.comment.create.mock.calls.map(
      (call) => call[0].data,
    );

    // Top-level first, whatever order Linear listed them in.
    expect(first).toMatchObject({
      issueId: "issue-5",
      authorId: "u-ada",
      body: "first",
      createdAt: new Date("2024-01-03T00:00:00.000Z"),
    });
    expect(first.parentId).toBeUndefined();
    expect(reply).toMatchObject({
      authorId: "u1",
      parentId: "verk-first",
      createdAt: new Date("2024-01-04T00:00:00.000Z"),
    });
    // The body is kept as it was; the author is recorded on the comment itself.
    expect(reply.body).toBe("reply");
    expect(reply).toMatchObject({
      sourceAuthorName: "Stranger",
      externalAuthorId: "person-1",
    });
    expect(db.issueLink.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ issueId: "issue-5", kind: "github" }),
      }),
    );
    expect(saved().data.counts).toMatchObject({ comments: 2, links: 1 });
  });

  it("parks a parent and a relation for the links stage, and skips an issue already imported", async () => {
    current = { ...RUN, stage: "issues" };
    pages.fetchLinearIssuePage.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "n1",
          identifier: "ENG-5",
          title: "Child",
          priority: 0,
          state: { name: "Todo", type: "unstarted" },
          parent: { identifier: "ENG-1" },
          relations: {
            nodes: [
              { type: "blockedBy", relatedIssue: { identifier: "ENG-1" } },
              { type: "similar", relatedIssue: { identifier: "ENG-2" } },
            ],
          },
        },
        {
          id: "n2",
          identifier: "ENG-4",
          title: "Already here",
          priority: 0,
          state: { name: "Todo", type: "unstarted" },
        },
      ],
    });
    workflow.getWorkflow.mockResolvedValue([
      { id: "st-todo", name: "Todo", type: "unstarted", position: 1 },
    ]);
    importWrite.createImportedIssue.mockResolvedValue({ id: "issue-5" });
    // An earlier run of this team imported ENG-4: the team-wide lookup finds it, the lookup for
    // this run's own work does not.
    db.importMapping.findFirst.mockImplementation(async ({ where }) =>
      where.run && where.sourceId === "ENG-4" ? { targetId: "issue-4" } : null,
    );

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(importWrite.createImportedIssue).toHaveBeenCalledTimes(1);
    expect(saved().data.counts).toMatchObject({ issues: 1, skipped: 1 });
    const parked = db.importMapping.createMany.mock.calls[0]![0].data;

    expect(parked).toEqual([
      {
        runId: "run-1",
        sourceId: "parent:ENG-5",
        targetType: "deferred-parent",
        targetId: "ENG-1",
      },
      {
        runId: "run-1",
        sourceId: "relation:ENG-5:blockedBy:ENG-1",
        targetType: "deferred-relation",
        targetId: JSON.stringify({
          from: "ENG-5",
          type: "blockedBy",
          to: "ENG-1",
        }),
      },
      {
        runId: "run-1",
        sourceId: "relation:ENG-5:similar:ENG-2",
        targetType: "deferred-relation",
        targetId: JSON.stringify({
          from: "ENG-5",
          type: "similar",
          to: "ENG-2",
        }),
      },
    ]);
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          runId: "run-1",
          sourceId: "ENG-5",
          targetType: "issue",
          targetId: "issue-5",
        },
      }),
    );
  });

  it("a file Linear stores is downloaded and attached; links, and files that cannot be fetched, stay links", async () => {
    current = {
      ...RUN,
      stage: "issues",
      report: { teamKey: "ENG", errors: [] },
    };
    storage.objectStorageConfigured.mockReturnValue(true);
    files.fetchLinearFile
      .mockResolvedValueOnce({
        bytes: new Uint8Array([1, 2, 3]),
        contentType: "image/png",
      })
      .mockRejectedValueOnce(new Error("Linear answered 404"));
    storage.putObject.mockResolvedValue({
      url: "/api/files/verk/t1/issue-5/spec.png",
      key: "verk/t1/issue-5/spec.png",
    });
    db.attachment.create.mockResolvedValue({ id: "att-1" });
    pages.fetchLinearIssuePage.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "n1",
          identifier: "ENG-5",
          title: "Files",
          priority: 0,
          state: { name: "Todo", type: "unstarted" },
          attachments: {
            nodes: [
              {
                id: "fa1",
                url: "https://uploads.linear.app/ws/abc/spec.png",
                title: "spec.png",
                source: "s3link",
                metadata: JSON.stringify({
                  name: "spec.png",
                  mimeType: "image/png",
                }),
              },
              {
                id: "fa2",
                url: "https://uploads.linear.app/ws/abc/missing.pdf",
                title: "missing.pdf",
                source: "s3link",
              },
              { url: "https://example.com/design", title: "Design" },
            ],
          },
        },
      ],
    });
    workflow.getWorkflow.mockResolvedValue([
      { id: "st-todo", name: "Todo", type: "unstarted", position: 1 },
    ]);
    importWrite.createImportedIssue.mockResolvedValue({ id: "issue-5" });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(files.fetchLinearFile).toHaveBeenCalledTimes(2);
    expect(files.fetchLinearFile.mock.calls[0]![0]).toBe("lin_api_x");
    expect(storage.putObject).toHaveBeenCalledWith(
      "verk/t1/issue-5/spec.png",
      expect.any(Uint8Array),
      // A random suffix keeps two files of one name from overwriting each other.
      { contentType: "image/png", addRandomSuffix: true },
    );
    expect(db.attachment.create.mock.calls[0]![0].data).toMatchObject({
      issueId: "issue-5",
      url: "/api/files/verk/t1/issue-5/spec.png",
      name: "spec.png",
      size: 3,
      contentType: "image/png",
      createdById: "u1",
    });
    // The file is mapped to its source, so a later run does not attach it twice.
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          runId: "run-1",
          sourceId: "fa1",
          targetType: "attachment",
          targetId: "att-1",
        },
      }),
    );
    // The key is never sent to a link somebody pasted; that one is kept as it is.
    expect(
      files.fetchLinearFile.mock.calls.some(
        (call) => call[1].url === "https://example.com/design",
      ),
    ).toBe(false);
    expect(db.issueLink.create).toHaveBeenCalledTimes(2);
    expect(
      db.issueLink.create.mock.calls.map((call) => call[0].data.url),
    ).toEqual([
      "https://uploads.linear.app/ws/abc/missing.pdf",
      "https://example.com/design",
    ]);
    expect(saved().data).toMatchObject({
      counts: { issues: 1, files: 1, links: 2 },
    });
    expect((saved().data.report.errors as string[]).join("\n")).toMatch(
      /ENG-5: file "missing\.pdf" kept as a link \(Linear answered 404\)/,
    );
  });

  it("without object storage, files stay links and the report says so once", async () => {
    current = {
      ...RUN,
      stage: "issues",
      report: { teamKey: "ENG", errors: [] },
    };
    storage.objectStorageConfigured.mockReturnValue(false);
    pages.fetchLinearIssuePage.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "n1",
          identifier: "ENG-5",
          title: "Files",
          priority: 0,
          state: { name: "Todo", type: "unstarted" },
          attachments: {
            nodes: [
              {
                id: "fa1",
                url: "https://uploads.linear.app/ws/abc/spec.png",
                title: "spec.png",
                source: "s3link",
              },
              {
                id: "fa2",
                url: "https://uploads.linear.app/ws/abc/other.png",
                title: "other.png",
                source: "s3link",
              },
            ],
          },
        },
      ],
    });
    workflow.getWorkflow.mockResolvedValue([
      { id: "st-todo", name: "Todo", type: "unstarted", position: 1 },
    ]);
    importWrite.createImportedIssue.mockResolvedValue({ id: "issue-5" });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(files.fetchLinearFile).not.toHaveBeenCalled();
    expect(db.attachment.create).not.toHaveBeenCalled();
    expect(db.issueLink.create).toHaveBeenCalledTimes(2);
    const errors = saved().data.report.errors as string[];

    expect(errors.filter((error) => /object storage/.test(error))).toHaveLength(
      1,
    );
    expect(saved().data.report).toMatchObject({ filesNeedStorage: true });
  });

  it("an issue's project, cycle and milestone come through the mapping, and its Linear links lead here", async () => {
    const previous = process.env.AUTH_URL;

    process.env.AUTH_URL = "http://localhost:23817";
    try {
      current = { ...RUN, stage: "issues" };
      pages.fetchLinearIssuePage.mockResolvedValueOnce({
        pageInfo: { hasNextPage: false },
        nodes: [
          {
            id: "n1",
            identifier: "ENG-5",
            title: "See ENG-1",
            priority: 0,
            description:
              "Blocked by [ENG-1](https://linear.app/acme/issue/ENG-1/fix) and DES-3 (https://linear.app/acme/issue/DES-3).",
            state: { name: "Todo", type: "unstarted" },
            project: { id: "lp1", name: "Web" },
            cycle: { id: "lc1", name: "Cycle 9", number: 9 },
            projectMilestone: { id: "lm1" },
          },
        ],
      });
      workflow.getWorkflow.mockResolvedValue([
        { id: "st-todo", name: "Todo", type: "unstarted", position: 1 },
      ]);
      importWrite.createImportedIssue.mockResolvedValue({ id: "issue-5" });
      objects.mappedId.mockImplementation(
        async ({ sourceId }: { sourceId: string }) =>
          ({ lp1: "p-1", lc1: "cy-9", lm1: "m-1" })[sourceId] ?? null,
      );

      await runImportStep({ runId: "run-1", teamId: "t1" });

      const written = importWrite.createImportedIssue.mock.calls[0]![1];

      expect(written).toMatchObject({
        projectId: "p-1",
        cycleId: "cy-9",
        milestoneId: "m-1",
      });
      // The project came through the mapping, so it was never looked up or created by name.
      expect(db.project.findFirst).not.toHaveBeenCalled();
      // A link to an issue of this team leads here; another team's identifier is left alone.
      expect(written.description).toBe(
        "Blocked by [ENG-1](http://localhost:23817/acme/issue/ENG-1) and DES-3 (https://linear.app/acme/issue/DES-3).",
      );
    } finally {
      process.env.AUTH_URL = previous;
    }
  });

  it("the links stage links what it parked, counts 'similar', reports the rest, and hands over to the final check", async () => {
    current = { ...RUN, stage: "links" };
    db.importMapping.findMany.mockResolvedValue([
      {
        id: "d1",
        sourceId: "parent:ENG-5",
        targetId: "ENG-1",
        targetType: "deferred-parent",
      },
      {
        id: "d2",
        sourceId: "relation:ENG-5:blockedBy:ENG-1",
        targetId: JSON.stringify({
          from: "ENG-5",
          type: "blockedBy",
          to: "ENG-1",
        }),
        targetType: "deferred-relation",
      },
      {
        id: "d3",
        sourceId: "relation:ENG-5:similar:ENG-2",
        targetId: JSON.stringify({
          from: "ENG-5",
          type: "similar",
          to: "ENG-2",
        }),
        targetType: "deferred-relation",
      },
      {
        id: "d4",
        sourceId: "parent:ENG-7",
        targetId: "ENG-404",
        targetType: "deferred-parent",
      },
    ]);
    db.importMapping.findFirst.mockImplementation(async ({ where }) =>
      where.sourceId === "ENG-5"
        ? { targetId: "issue-5" }
        : where.sourceId === "ENG-1"
          ? { targetId: "issue-1" }
          : null,
    );

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(subIssues.assertValidParent).toHaveBeenCalledWith(
      "t1",
      "issue-5",
      "issue-1",
    );
    expect(db.issue.update).toHaveBeenCalledWith({where:{id:"issue-5",teamId:"t1",revision:0},data:{parentId:"issue-1",updatedAt:expect.any(Date)}});
    expect(relationsService.addRelation).toHaveBeenCalledWith(
      "t1",
      "issue-5",
      { toIssueId: "issue-1", type: "BLOCKED_BY" },
      "u1",
      // The run names its workspace, so a relation may reach another team's issue.
      "ws1",
      {replay:true},
    );
    expect(db.importMapping.delete).toHaveBeenCalledTimes(3);
    expect(db.importMapping.update).toHaveBeenCalledWith({where:{id:"d4"},data:{targetType:"unresolved-parent"}});
    expect(db.importException.createMany).toHaveBeenCalledWith(expect.objectContaining({data:[expect.objectContaining({stage:"links",message:expect.stringContaining("ENG-404")})]}));
    expect(saved().data).toMatchObject({
      // Links done: templates and views follow, then the check against Linear.
      stage: "templates",
      status: "running",
      counts: { parents: 1, relations: 1, similar: 1 },
    });
    expect(saved().data.report.errors).toEqual([
      "ENG-7: parent ENG-404 is not in this import, left as a top-level issue",
    ]);
    // The run has not ended: the key is kept until the final check against Linear is done.
    expect(db.integrationCredential.deleteMany).not.toHaveBeenCalled();

    // The final check finds nothing missing, changed or gone. What the issues stage left in the
    // report still stands, so the run ends partial rather than clean.
    pages.fetchLinearIssueRefs.mockResolvedValueOnce({
      pageInfo: { hasNextPage: false },
      nodes: [],
    });
    current = { ...RUN, stage: "reconcile" };
    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(saved().data).toMatchObject({
      stage: "done",
      status: "partial",
    });
    expect(saved().data.report.reconciliation).toMatchObject({
      sourceIssues: 0,
      imported: 0,
      missing: 0,
      changed: 0,
      gone: 0,
      clean: false,
    });
    // Matching issue counts cannot certify a run with an unresolved parent.
    expect(db.importCheckpoint.create).not.toHaveBeenCalled();
    expect(db.integrationCredential.deleteMany).toHaveBeenCalled();
    expect(events.emitDomainEvent).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: "t1", type: "import.completed" }),
      { bestEffort: true },
    );
  });

  it("a step that throws is retried after a backoff, and the run fails after five", async () => {
    current = { ...RUN, stage: "states" };
    importStates.importLinearStates.mockRejectedValue(new Error("boom"));

    await runImportStep({ runId: "run-1", teamId: "t1", viaJob: true });

    expect(saved().data).toMatchObject({
      status: "queued",
      error: "boom",
      counts: { failures: 1 },
    });
    expect(saved().data.lockedAt).toBeInstanceOf(Date);
    // The retry is queued with the database handle, like the first job.
    expect(jobs.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "import.run", runAt: expect.any(Date) }),
      expect.anything(),
    );

    current = {
      ...RUN,
      stage: "states",
      status: "queued",
      counts: { failures: 4 },
    };

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(saved().data).toMatchObject({
      status: "failed",
      counts: { failures: 5 },
    });
    expect(saved().data.finishedAt).toBeInstanceOf(Date);
    expect(db.integrationCredential.deleteMany).toHaveBeenCalled();
  });

  it("a run cancelled while a step ran stays cancelled: its result is not written over", async () => {
    db.importRun.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    pages.fetchLinearIssueRefs.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [],
    });
    pages.fetchLinearWorkflowStates.mockResolvedValue({ nodes: [] });

    await runImportStep({ runId: "run-1", teamId: "t1" });

    expect(db.integrationCredential.deleteMany).not.toHaveBeenCalled();
    expect(jobs.enqueueJob).not.toHaveBeenCalled();
  });
});

describe("cancel and retry", () => {
  it("cancelling stops the run and forgets the key", async () => {
    await cancelImportRun("t1", "run-1", "MEMBER");

    expect(db.importRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // A paused run can be cancelled too, and only within its own team.
        where: {
          id: "run-1",
          teamId: "t1",
          status: { in: ["queued", "running", "paused"] },
        },
        data: expect.objectContaining({ status: "cancelled" }),
      }),
    );
    expect(db.integrationCredential.deleteMany).toHaveBeenCalled();
  });

  it("retrying needs a failed run and its key, and starts again from the same stage", async () => {
    current = {
      ...RUN,
      status: "failed",
      stage: "issues",
      cursor: "c7",
      counts: { failures: 5 },
    };
    db.integrationCredential.findFirst.mockResolvedValue({ id: "cred-1" });

    await retryImportRun("t1", "run-1", "ADMIN");

    expect(db.importRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Only a run that is still failed, in this team, is queued again.
        where: { id: "run-1", teamId: "t1", status: "failed" },
        data: {
          status: "queued",
          lockedAt: null,
          lockedBy: null,
          error: null,
          finishedAt: null,
          counts: { failures: 0, rateLimited: 0 },
          report: expect.any(Object),
        },
      }),
    );
    expect(jobs.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "import.run",
        payload: { runId: "run-1" },
      }),
      expect.anything(),
    );

    db.integrationCredential.findFirst.mockResolvedValue(null);
    await expect(retryImportRun("t1", "run-1", "ADMIN")).rejects.toThrow(
      /key for this import was removed/,
    );
  });

  it("only a failed run can be retried", async () => {
    await expect(retryImportRun("t1", "run-1", "ADMIN")).rejects.toMatchObject({
      status: 400,
    });
  });
});