import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { bootstrapTeam, sessionClient } from "./helpers";
import reference from "../../docs/status/reference/issue.json" with { type: "json" };

async function compareIssue(page: Page, api: APIRequestContext, teamId: string, issueId: string) {
  const team = `/api/teams/${teamId}`;
  const item = `${team}/issues/${issueId}`;
  const rest = await api.get(item);
  expect(rest.status()).toBe(200);
  const { issue } = await rest.json();
  const graphql = await api.post(`${team}/graphql`, {
    data: {
      query: "query Issue($id: String!) { issue(id: $id) { id identifier title status revision } }",
      variables: { id: issueId },
    },
  });
  const mcp = await api.post(`/api/mcp/teams/${teamId}`, {
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "get_issue", arguments: { issue: issueId } },
    },
  });
  const { id, identifier, title, status, revision } = issue;
  const expected = { id, identifier, title, status, revision };
  expect(await sessionClient(page).getIssue(teamId, issueId)).toEqual(issue);
  expect((await graphql.json()).data.issue).toEqual(expected);
  expect((await mcp.json()).result.structuredContent).toMatchObject(expected);
  await page.goto(`/resolve/issue/${identifier}`);
  const field = page.getByLabel("Issue title", { exact: true });
  await expect(field).toHaveValue(title);
  await expect(field).toHaveCSS("font-size", "16px");
  return issue;
}

test("issue access, revision conflict and reads agree across five surfaces", async ({
  page,
  request,
}) => {
  await bootstrapTeam(page, "compare");
  const api = page.request;
  const { teams } = await (await api.get("/api/auth/me")).json();
  const teamId = teams[0].id;
  const created = await api.post(`/api/teams/${teamId}/issues`, { data: reference.create });
  expect(created.status()).toBe(201);
  const { issue } = await created.json();
  expect(issue).toMatchObject(reference.responses.created);
  const item = `/api/teams/${teamId}/issues/${issue.id}`;
  const denied = await request.get(item, {
    headers: { Authorization: "Bearer verk_invalid_fixture" },
  });
  expect(denied.status()).toBe(reference.unauthenticated.status);
  expect((await denied.json()).code).toBe(reference.unauthenticated.code);
  const headers = { "If-Match": `"${issue.revision}"` };
  const accepted = await api.patch(item, { headers, data: reference.update });
  expect(accepted.status()).toBe(200);
  expect((await accepted.json()).issue).toMatchObject(reference.responses.updated);
  const conflict = await api.patch(item, { headers, data: reference.stale });
  expect(conflict.status()).toBe(reference.conflict.status);
  expect((await conflict.json()).code).toBe(reference.conflict.code);
  const current = await compareIssue(page, api, teamId, issue.id);
  expect(current).toMatchObject(reference.responses.afterConflict);
  expect(current.revision).toBe(issue.revision + 1);
  await page.getByText("Reminders and repeats", { exact: true }).click();
  await page.getByLabel("Remind me at").fill("2099-01-02T09:00");
  await page.getByLabel("Private note").fill("Check the release");
  await page.getByRole("button", { name: "Set reminder", exact: true }).click();
  await expect(page.getByText("Check the release")).toBeVisible();
  expect((await sessionClient(page).getIssueSchedule(teamId, issue.id)).reminders).toMatchObject([
    { note: "Check the release" },
  ]);
  await page.getByRole("button", { name: "Cancel reminder" }).click();
  await expect(page.getByText("Check the release")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Schedule type" }).selectOption("WEEKLY");
  await page.getByLabel("First occurrence").fill("2099-01-03T09:00");
  await page.getByRole("button", { name: "Start series" }).click();
  await page.getByRole("button", { name: "Pause series" }).click();
  await page.getByRole("button", { name: "Resume series" }).click();
  await expect(page.getByRole("button", { name: "Pause series" })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Stop series" }).click();
  await expect(page.getByRole("combobox", { name: "Schedule type" })).toBeVisible();
  await page.goto("/resolve/issue/UNKNOWN-1");
  await expect(page.getByText("Could not match this issue to a team")).toBeVisible();
});
