import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("issue decisions survive a fresh session and appear in the copyable agent brief", async ({ page }) => {
  const slug = await bootstrapTeam(page, "handoff");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  const base = `/api/teams/${teams[0].id}`;
  const created = await page.request.post(`${base}/issues`, {
    data: { title: "Retry outgoing webhooks", description: "Check duplicate delivery.", status: "TODO" },
  });
  expect(created.status()).toBe(201);
  const { issue } = await created.json();
  const decision = "Retry timeouts only. Use deliveryId.";
  await page.request.post(`${base}/issues/${issue.id}/comments`, { data: { body: decision } });

  await page.goto(`/t/${slug}/issues?issue=${issue.id}`);
  await page.getByRole("button", { name: "Pin decision", exact: true }).click();
  await expect(page.getByText("Pinned decision", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Pinned decision", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Send to agent", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /Agent handoff/ });
  await dialog.getByLabel("Coding agent").selectOption("Claude Code");
  const prompt = dialog.getByLabel("Agent prompt");
  await expect(prompt).toHaveValue(/Claude Code/);
  await expect(prompt).toHaveValue(/claimToken/);
  const state = await (await page.request.get(`${base}/agent/context-state/${issue.id}`)).json();
  await expect(prompt).toHaveValue(new RegExp(`expectedRevision ${state.revision}, expectedContextHash "${state.contextHash}"`));
  await expect(prompt).toHaveValue(/get_acceptance_policy/);
  await expect(dialog.getByText(/Source coverage/)).toBeVisible();
  await expect(prompt).toHaveValue(new RegExp(teams[0].id));
  await expect(prompt).not.toHaveValue(/deliveryId/);
  await dialog.getByRole("checkbox", { name: /Include the saved brief/ }).check();
  await expect(prompt).toHaveValue(/Pinned decision/);
  await expect(prompt).toHaveValue(/deliveryId/);
  await expect(prompt).toHaveValue(/Check duplicate delivery/);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Unpin decision" }).click();
  await expect(page.getByText("Pinned decision", { exact: true })).toHaveCount(0);
  expect((await (await page.request.get(`${base}/agent/claims`)).json()).claims).toEqual([]);

  const downstream = await page.request.post(`${base}/issues`, {
    data: { title: "Enable automatic retry", status: "TODO" },
  });
  const { issue: blocked } = await downstream.json();
  const relation = await page.request.post(`${base}/issues/${issue.id}/relations`, {
    data: { toIssueId: blocked.id, type: "BLOCKS" },
  });
  expect(relation.ok()).toBeTruthy();
  await page.goto(`/t/${slug}/issues?issue=${blocked.id}`);
  await expect(page.getByRole("button", { name: "Send to agent", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Research blockers", exact: true }).click();
  const research = page.getByLabel("Agent prompt");
  await expect(research).toHaveValue(/Read-only research/);
  await expect(research).not.toHaveValue(/Implement|claim_issue|submit_result/);
  await expect(page.getByText(/Research only. There are unresolved dependencies/)).toBeVisible();
});
