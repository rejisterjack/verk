import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("product decisions and dependent issue creation require review", async ({ page }) => {
  const slug = await bootstrapTeam(page, "memory");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  const base = `/api/teams/${teams[0].id}`;
  const { issue } = await (
    await page.request.post(`${base}/issues`, {
      data: { title: "Exports", status: "TODO", description: "- [ ] Export a CSV\n- [ ] Verify headers" },
    })
  ).json();
  await page.goto(`/t/${slug}/issues?issue=${issue.id}`);
  await page.getByRole("button", { name: "Session & decisions" }).click();
  const modal = page.getByRole("dialog", { name: /Session & decisions/ });
  await modal.getByRole("button", { name: "Decisions", exact: true }).click();
  await modal.getByRole("button", { name: "Propose decision" }).click();
  await modal.getByLabel("Topic", { exact: true }).fill("CSV encoding");
  await modal.getByLabel("Affected components").fill("Exports");
  await modal.getByLabel("Decision", { exact: true }).fill("Use UTF-8");
  await modal.getByLabel("Rationale").fill("Compatible with our importer");
  await modal.getByRole("button", { name: "Save proposal" }).click();
  await modal.getByRole("button", { name: "Review decision" }).click();
  await modal.getByRole("button", { name: "Confirm decision" }).click();
  await expect(modal.getByText("accepted", { exact: true })).toBeVisible();
  await modal.getByRole("button", { name: "Task plans" }).click();
  await modal.getByRole("button", { name: "Draft task plan" }).click();
  await modal.getByRole("button", { name: "Save plan for review" }).click();
  await expect(modal.getByText("Waits for task 1")).toBeVisible();
  const count = async () => (await (await page.request.get(`${base}/issues`)).json()).issues.length;
  expect(await count()).toBe(1);
  await modal.getByRole("button", { name: "Create 2 subtasks" }).click();
  await expect(modal.getByText("Exports · applied")).toBeVisible();
  expect(await count()).toBe(3);
  await page.goto(`/t/${slug}/docs?memory=1`);
  await expect(page.getByRole("dialog", { name: "Product memory" })).toContainText("Use UTF-8");
});
