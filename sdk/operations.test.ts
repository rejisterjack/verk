import { expect, it } from "bun:test";
import operations from "./openapi-operations.json";
import { VerkClient } from "./verk";

// Use distinct segments to catch swapped IDs and exercise escaping on every route.
const team = "team/id",
  issue = "issue/id",
  project = "project/id",
  phase = "phase/id";
const workspace = "workspace/id",
  template = "template/id",
  page = "page/id";
const customer = "customer/id",
  request = "request/id",
  run = "run/id";
const csv = { csv: "Title,ID\nBuild,1" };
const cases = {
  listIssues: [team],
  getIssue: [team, issue],
  createIssue: [team, { title: "Build" }],
  updateIssue: [team, issue, { title: "Ship" }, 7],
  search: [team, "Ship"],
  listPhases: [team, project],
  createPhase: [team, project, { name: "Build" }],
  transitionPhase: [team, project, phase, { to: "ACTIVE" }],
  requestContext: [team, { kind: "issue", targetId: issue }],
  getContextSnapshot: [team, "snapshot/id"],
  getPhaseReport: [team, project, phase],
  createShareLink: [workspace, page, { scope: "VIEW" }],
  revokeShareLink: [workspace, page, "link/id"],
  listPhaseTemplates: [workspace],
  createPhaseTemplate: [
    workspace,
    { name: "Ship", phases: [{ name: "Test" }] },
  ],
  updatePhaseTemplate: [workspace, template, { name: "Deliver" }],
  deletePhaseTemplate: [workspace, template],
  instantiatePhaseTemplate: [team, project, template],
  applyPhaseTemplate: [team, project, { templateId: template }],
  createProtectedProposal: [
    team,
    {
      kind: "issue.update",
      baseRevision: 7,
      payload: { issueId: issue, changes: { title: "Ship" } },
    },
  ],
  listProposals: [team, "PENDING"],
  reviewProposal: [team, "proposal/id", "REJECTED"],
  getIssueSchedule: [team, issue],
  updateIssueSchedule: [team, issue, { action: "cancel", id: "reminder" }],
  previewCsv: [team, csv],
  importCsv: [team, csv],
  listImportRuns: [team],
  startLinearImport: [team, { sourceTeamId: "source", apiKey: "fixture" }],
  controlLinearImport: [team, run, "pause"],
  startTeamExport: [team],
  listTeamExports: [team],
  downloadTeamExport: [team, run],
  listCustomers: [team],
  getCustomer: [team, customer],
  listCustomerContacts: [team, customer],
  getCustomerRequest: [team, customer, request],
  listCustomerRequestUpdates: [team, customer, request],
  updateCustomerRequest: [
    team,
    customer,
    request,
    { updateBody: "Reviewed" },
    7,
  ],
  archiveCustomerRequest: [team, customer, request, 7],
  getIsolatedRunPolicy: [team],
  updateIsolatedRunPolicy: [team, { allowlistedRepos: ["acme/verk"] }],
  listIsolatedRuns: [team],
  createIsolatedRun: [
    team,
    { issueId: issue, repository: "acme/verk", workingBranch: "agent/fix" },
  ],
  submitIsolatedRunValidation: [
    team,
    run,
    {
      baseSha: "1111111",
      headSha: "2222222",
      diffText: "+ok",
      validationPassed: true,
    },
  ],
  decideIsolatedRun: [team, run, { decision: "approve" }],
  cancelIsolatedRun: [team, run, "Cancelled"],
  updateDocumentLinks: [team, "doc/id", 7, { action: "move", parent: null }],
  listReleaseDeployments: [team, "release/id"],
  recordReleaseDeployment: [
    team,
    "release/id",
    {
      deliveryId: "del-1",
      sequence: 1,
      commitSha: "abcdef1",
      stageId: "stage-1",
      status: "succeeded",
      revision: 1,
    },
  ],
  getTeamAccessPolicy: [team],
  updateTeamAccessPolicy: [
    team,
    { revision: 1, parentId: null, allowedDomains: [], delegates: [] },
  ],
  getCustomerDemand: [team],
} satisfies { [K in keyof VerkClient]: Parameters<VerkClient[K]> };

it("has one transport case for every declared SDK operation", () => {
  expect(Object.keys(cases).sort()).toEqual(
    operations.map((op) => op.sdkMethod).sort(),
  );
});

for (const { sdkMethod, method, path } of operations) {
  it(`${sdkMethod} sends its declared method and encoded path and surfaces authorization errors`, async () => {
    let calls = 0;
    const transport = async (
      input: URL | string | Request,
      init?: RequestInit,
    ) => {
      calls++;
      const url = new URL(String(input));
      expect(url.origin).toBe("http://127.0.0.1:23817");
      expect(url.pathname).toBe(path.replace(/\{(\w+)Id\}/g, "$1%2Fid"));
      expect(init?.method ?? "GET").toBe(method);
      expect(init?.redirect).toBe("error");
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Bearer fixture");
      if (
        [
          "updateIssue",
          "updateCustomerRequest",
          "archiveCustomerRequest",
          "updateDocumentLinks",
        ].includes(sdkMethod)
      ) {
        expect(headers.get("If-Match")).toBe('"7"');
      }
      if (init?.body)
        expect(headers.get("Content-Type")).toBe("application/json");
      return Response.json(
        { error: "Denied", code: "FORBIDDEN" },
        { status: 403 },
      );
    };
    const client = new VerkClient(
      "http://127.0.0.1:23817",
      "fixture",
      transport as typeof fetch,
    );
    const key = sdkMethod as keyof VerkClient;
    await expect(
      Reflect.apply(client[key], client, cases[key]),
    ).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
    });
    expect(calls).toBe(1);
  });
}