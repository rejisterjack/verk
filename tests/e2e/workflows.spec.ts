import { expect, test } from "@playwright/test";

import {
  E2E_TEAM_SLUG,
  FIXTURE_ISSUE_COUNT,
  FIXTURE_ISSUE_TITLE,
  firstEstimate,
  openCreateDialog,
  signIn,
} from "./helpers/auth";

test("create issue with estimate then post a comment", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/issues");

  const title = `E2E create ${Date.now()}`;

  await openCreateDialog(page);
  await page.getByPlaceholder("Issue title").fill(title);
  // Whatever the team's scale offers first: Fibonacci by default, T-shirt, other.
  const estimate = await firstEstimate(page);

  await page.locator('select[name="estimate"]').selectOption(estimate);
  await page.getByRole("button", { name: "Create", exact: true }).click();

  await page.waitForURL(/\/t\/acme-engineering\/issues\/(\d+|tmp\/)/, {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("heading", { level: 1, name: title, exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('select[name="estimate"]')).toHaveValue(estimate, {
    timeout: 15_000,
  });

  const comment = `E2E comment ${Date.now()}`;
  await page.getByPlaceholder("Leave a comment…").fill(comment);
  await page.getByRole("button", { name: /^Comment$/ }).click();
  await expect(page.getByText(comment)).toBeVisible({ timeout: 10_000 });
});

test("add relation by issue number", async ({ page }) => {
  await signIn(page);
  await page.goto(`/t/${E2E_TEAM_SLUG}/issues/${FIXTURE_ISSUE_COUNT}`);
  await expect(page.getByRole("heading", { name: "Relations" })).toBeVisible();

  // The row that holds the Issue # field, and no other Add button on the page.
  const relationRow = page
    .getByLabel("Issue #")
    .locator("xpath=ancestor::*[.//button[normalize-space()='Add']][1]");

  await relationRow.locator('input[name="targetNumber"]').fill("1");
  await relationRow.getByRole("button", { name: "Add", exact: true }).click();

  const link = page.getByRole("link", { name: FIXTURE_ISSUE_TITLE });

  await expect(link).toBeVisible({ timeout: 10_000 });

  const row = page.locator("li").filter({ has: link });

  await row.getByRole("button", { name: /^Remove$/ }).click();
  await expect(link).toHaveCount(0, { timeout: 10_000 });
});

test("create initiative on initiatives page", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/initiatives");
  await expect(
    page.getByRole("heading", { level: 1, name: "Initiatives" }),
  ).toBeVisible();

  const title = `E2E Initiative ${Date.now()}`;
  await page.getByPlaceholder(/Q4 Mobile App Launch/i).fill(title);
  await page.getByRole("button", { name: /create initiative/i }).click();

  await expect(page.getByRole("heading", { name: title })).toBeVisible({
    timeout: 10_000,
  });
});
