import { expect, test } from "@playwright/test";

import { FIXTURE_ISSUE_TITLE, openCreateDialog, signIn } from "./helpers/auth";

test("inbox page loads", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/inbox");
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
});

test("triage page loads", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/triage");
  await expect(
    page.getByRole("heading", { level: 1, name: "Triage" }),
  ).toBeVisible();
});

test("projects page loads", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/projects");
  await expect(page.getByRole("heading", { name: /projects/i })).toBeVisible();
});

test("initiatives page loads", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/initiatives");
  await expect(
    page.getByRole("heading", { level: 1, name: "Initiatives" }),
  ).toBeVisible();
});

test("import settings page loads", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/settings/import");
  await expect(
    page.getByRole("heading", { name: /import from linear/i }),
  ).toBeVisible();
});

test("create issue dialog opens", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/issues");
  await openCreateDialog(page);
  await page.keyboard.press("Escape");
  await page.goto("/t/acme-engineering/issues/1");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: FIXTURE_ISSUE_TITLE,
      exact: true,
    }),
  ).toBeVisible();
});
