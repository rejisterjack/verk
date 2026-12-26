import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("project planning persists a new project", async ({ page }) => {
  const slug = await bootstrapTeam(page, "planning");
  await page.goto(`/t/${slug}/projects`);
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.getByLabel("New project name").fill("Browser Launch");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText("Browser Launch", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Browser Launch", { exact: true })).toBeVisible();
});
