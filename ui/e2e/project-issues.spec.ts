import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("project planning survives publication, linking and reopening", async ({ page }) => {
  const slug = await bootstrapTeam(page, "plan");
  const { teams, user } = await (await page.request.get("/api/auth/me")).json();
  const base = "/api/teams/" + teams[0].id;
  const { project } = await (await page.request.post(base + "/projects", { data: { name: "Desktop beta" } })).json();
  const { milestone } = await (await page.request.post(base + "/projects/" + project.id + "/milestones", {
    data: { name: "Restore check" },
  })).json();
  const { cycle } = await (await page.request.post(base + "/cycles", {
    data: { name: "Beta cycle", startDate: "2027-01-01T00:00:00Z", endDate: "2027-01-15T00:00:00Z" },
  })).json();
  const invalid = await page.request.post(base + "/issues", {
    data: { title: "No project", milestoneId: milestone.id },
  });
  expect([400, 422]).toContain(invalid.status());
  const { issue } = await (await page.request.post(base + "/issues", { data: { title: "Second device" } })).json();
  await page.goto("/t/" + slug + "/projects");
  const opener = page.getByRole("button", { name: /Desktop beta/ });
  await opener.click();
  await expect(page.getByLabel("Close project drawer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await opener.click();
  await page.getByLabel("Existing issue key").fill(issue.identifier.toLowerCase());
  await page.getByRole("button", { name: "Link issue" }).click();
  await expect(page.getByRole("link", { name: /Second device/ })).toBeVisible();
  await page.getByRole("button", { name: "New issue", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Project", { exact: true })).toHaveValue(project.id);
  await dialog.getByLabel("Milestone", { exact: true }).selectOption(milestone.id);
  await dialog.getByLabel("Cycle", { exact: true }).selectOption(cycle.id);
  await dialog.getByRole("button", { name: "Assign to me" }).click();
  await dialog.getByLabel("New issue title").fill("Verify restore");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("link", { name: /Verify restore/ }).click();
  await page.reload();
  const inspector = page.getByRole("complementary", { name: /Issue details/ });
  await expect(inspector.getByLabel("Cycle", { exact: true })).toHaveValue(cycle.id);
  await expect(inspector.getByLabel("Assignee", { exact: true })).toHaveValue(user.id);
  await expect(inspector.getByLabel("Milestone", { exact: true })).toHaveValue(milestone.id);
  await inspector.getByRole("button", { name: "Send to agent" }).click();
  await expect(page.getByLabel("Agent prompt")).toHaveValue(/^Verify PLA-2/);
  await expect(page.getByLabel("Agent prompt")).not.toHaveValue(/claim_issue/);
  await page.getByLabel("Task mode").selectOption("implement");
  await expect(page.getByLabel("Agent prompt")).toHaveValue(/claim_issue/);
  await page.keyboard.press("Escape");
  await inspector.getByLabel("Project", { exact: true }).selectOption("");
  await expect(inspector.getByLabel("Milestone", { exact: true })).toHaveValue("");
  await page.reload();
  await expect(inspector.getByLabel("Project", { exact: true })).toHaveValue("");
  await expect(inspector.getByLabel("Milestone", { exact: true })).toHaveValue("");
  await page.goto("/t/" + slug + "/my-issues/assigned");
  await expect(page.getByText("Verify restore", { exact: true }).first()).toBeVisible();
  await page.goto("/t/" + slug + "/search");
  await page.getByLabel("Search workspace").fill("PLA-2");
  await expect(page.getByText("Verify restore", { exact: true })).toBeVisible();
});
