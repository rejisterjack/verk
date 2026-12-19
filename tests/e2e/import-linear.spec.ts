import { expect, test } from "@playwright/test";

import { signIn } from "./helpers/auth";

const IMPORT_PATH = "/t/acme-engineering/settings/import";

test("the Linear import page offers a background import with a dry run", async ({
  page,
}) => {
  await signIn(page);
  await page.goto(IMPORT_PATH);

  await expect(
    page.getByRole("heading", { name: "Import from Linear" }),
  ).toBeVisible();
  // The key is kept, encrypted, only for as long as a run lasts.
  await expect(
    page.getByText("stored encrypted until the run ends", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start import" }),
  ).toBeEnabled();
  await expect(page.locator('input[name="apiKey"]')).toBeVisible();
  await expect(page.getByRole("checkbox").first()).toBeVisible();
});

test("a run can be started, shows what happened to it, and can be cancelled", async ({
  page,
}) => {
  await signIn(page);
  await page.goto(IMPORT_PATH);

  // A key Linear will refuse: the point is the run's life cycle, not Linear's answer.
  await page.locator('input[name="apiKey"]').fill("lin_api_e2e_not_a_real_key");
  await page.getByRole("checkbox").first().check();
  await page.getByRole("button", { name: "Start import" }).click();

  await page.waitForURL(IMPORT_PATH);
  const run = page.locator("[data-import-run]");

  await expect(run).toBeVisible();
  await expect(run).toContainText(/Dry run · (Queued|Importing|Failed)/);

  // The page keeps asking the run for its next step; Linear's refusal ends up in the panel.
  await expect(run).toContainText(/Linear API error|fetch failed|rate limit/i, {
    timeout: 30_000,
  });

  await run.getByRole("button", { name: "Cancel" }).click();
  await expect(run).toContainText("Dry run · Cancelled", { timeout: 15_000 });
  await expect(run).toHaveAttribute("data-import-status", "cancelled");
});
