import { expect, test } from "@playwright/test";

test("registers, creates a team, and creates an issue", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Name").fill("Verk Test User");
  await page.getByLabel("Email").fill("e2e@verk.test");
  await page.getByLabel("Password (at least 8 characters)").fill("test-password-123");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("heading", { name: "Create your first team" })).toBeVisible();
  await page.getByLabel("Team name").fill("E2E Engineering");
  await page.getByLabel("Team URL").fill("e2e-engineering");
  await page.getByLabel("Issue prefix").fill("E2E");
  await page.getByRole("button", { name: "Create team" }).click();

  await expect(page).toHaveURL(/\/t\/e2e-engineering\/issues$/);
  await expect(
    page.getByRole("heading", { name: "Issues", exact: true, exact: true }),
  ).toBeVisible();

  const title = "First deterministic browser issue";
  await page.getByRole("button", { name: "New issue", exact: true }).click();
  await page.getByPlaceholder("New issue title…").fill(title);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
});
