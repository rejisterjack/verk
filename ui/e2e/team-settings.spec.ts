import { VerkClient } from "../../sdk/verk";
import { expect, test } from "@playwright/test";
import { bootstrapTeam, sessionClient } from "./helpers";

test("SDK reads scoped access, demand and ranked results using the active session", async ({ page }) => {
  await bootstrapTeam(page, "policyclient");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  const id = teams[0].id;
  const sdk = sessionClient(page);
  const policy = await sdk.getTeamAccessPolicy(id);
  if (!("revision" in policy)) throw new Error("Owner policy was hidden");
  const updated = await sdk.updateTeamAccessPolicy(id, {
    revision: policy.revision, parentId: null, delegates: [], allowedDomains: [],
  });
  expect(updated).toMatchObject({ canInvite: true, allowedDomains: [], delegates: [] });
  await expect(sdk.updateTeamAccessPolicy(id, {
    revision: policy.revision, parentId: null, delegates: [], allowedDomains: [],
  })).rejects.toMatchObject({ status: 409 });
  expect(await sdk.getCustomerDemand(id, { priority: "HIGH" })).toEqual({
    customers: 0, requests: 0, arr: 0, rows: [],
  });
  const issue = await sdk.createIssue(id, { title: "Calibration probe" });
  const { results } = await sdk.search(id, "calibration", 5);
  expect(results[0]).toMatchObject({
    issueId: issue.id, kind: "issue", title: issue.title, approximate: false,
  });
});

test("owner can issue and view a team invitation", async ({ page }) => {
  const slug = await bootstrapTeam(page, "settings");
  await page.goto(`/t/${slug}/settings`);
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Team Members & Invites" })).toBeVisible();
  await page.getByPlaceholder("teammate@company.com").fill("invitee@verk.test");
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByText(/Invitation ready/)).toBeVisible();
});

test("nested automation predicates preview without writes and survive reload", async ({ page }) => {
  const slug = await bootstrapTeam(page, "rules");
  const api = "/api/teams/" + slug + "/issues";
  const created = await page.request.post(api, { data: { title: "Review navigation", priority: "LOW" } });
  expect(created.ok()).toBeTruthy();
  const { issue } = await created.json();
  const url = "/t/" + slug + "/settings?tab=automations";
  await page.goto(url);
  await page.getByLabel("Automation name").fill("Navigation rule");
  await page.getByText(/Conditions .*All active issues/).click();
  await page.getByLabel("Add condition at level 1").selectOption("any");
  await page.getByLabel("Title contains").fill("navigation");
  await page.getByLabel("Add condition at level 2").selectOption("not");
  await page.getByLabel("Title contains").last().fill("ignore");
  await page.getByLabel("Preview issue").fill(issue.id);
  await page.getByRole("button", {name: "Preview changes"}).click();
  await expect(page.getByText(/actions would run/)).toContainText("High");
  const after = await (await page.request.get(api + "/" + issue.id)).json();
  expect(after.issue.revision).toBe(issue.revision);
  expect(after.issue.priority).toBe("LOW");
  await page.getByRole("button", {name: "Add rule"}).click();
  await expect(page.getByRole("button", {name: /1\. Navigation rule/})).toBeVisible();
  await page.reload();
  await page.getByRole("button", {name: /1\. Navigation rule/}).click();
  await expect(page.getByLabel("Title contains")).toHaveCount(2);
  expect(JSON.parse(await page.getByLabel("Rule conditions").inputValue())).toEqual({
    any: [{ titleContains: "navigation", not: { titleContains: "ignore" } }],
  });
});

test("SDK guide works with a scoped key and administrator session", async ({ page, baseURL }) => {
  await bootstrapTeam(page, "sdkguide");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  const {id: teamId, workspaceId} = teams[0];
  const teamPath = "/api/teams/" + teamId;
  const secret = await page.request.post(teamPath + "/api-keys", {data: {name: "SDK example", role: "MEMBER"}});
  expect(secret.status()).toBe(201);
  const client = new VerkClient(baseURL!, (await secret.json()).key);
  const first = await client.createIssue(teamId, {title: "Ship the guide", priority: "HIGH"});
  const updated = await client.updateIssue(teamId, first.id, {status: "IN_PROGRESS"}, first.revision);
  expect(updated.status).toBe("IN_PROGRESS");
  await expect(client.updateIssue(teamId, first.id, {status: "DONE"}, first.revision)).rejects.toMatchObject({status: 409});
  expect((await client.getIssue(teamId, first.id)).revision).toBe(updated.revision);

  const session = sessionClient(page);
  const project = await page.request.post(teamPath + "/projects", {data: {name: "Release"}});
  expect(project.status()).toBe(201);
  const template = await session.createPhaseTemplate(workspaceId, {
    name: "Delivery", phases: [{name: "Build"}, {name: "Review", goal: "Verify the release"}],
  });
  const { phases } = await session.applyPhaseTemplate(teamId, (await project.json()).project.id, {templateId: template.id});
  expect(phases.map(p => p.name)).toEqual(["Build","Review"]);
  const proposal = await session.createProtectedProposal(teamId, {
    kind: "issue.update", baseRevision: updated.revision,
    payload: {issueId: first.id, changes: {title: "Verify the installer"}},
    reason: "Clarify the release checklist",
  });
  expect(proposal.status).toBe("PENDING");

  const result = await client.graphql<{issues: {nodes: {id:string}[]}}>(
    "query TeamIssues($team: String!, $after: String) { issues(first: 50, after: $after, filter: { team: { id: { eq: $team } } }) { nodes { id identifier revision title } pageInfo { hasNextPage endCursor } } }",
    {team: teamId, after: null}, {workspaceId},
  );
  expect(result.errors).toBeUndefined();
  expect(result.data?.issues.nodes[0].id).toBe(first.id);
});
