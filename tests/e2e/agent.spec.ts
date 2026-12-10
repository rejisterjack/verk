import { expect, test } from "@playwright/test";

import { loginAsDemo } from "./helpers/auth";

// Dev-mode server actions and first-compile page loads exceed the 5s default.
const settle = { timeout: 30_000 } as const;

test("agent: brief preview → persisted snapshot from an issue", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await loginAsDemo(page);

  await page.goto("/t/acme-engineering/issues");
  await page.locator('a[href*="/issues/"]').first().click();
  await page.waitForURL(/\/t\/acme-engineering\/issues\/\d+/, settle);

  // The issue page links to the human-readable brief (nothing persisted yet).
  await page.getByRole("link", { name: /agent brief/i }).click();
  await page.waitForURL(/\/agent\/brief\?kind=issue/, settle);
  await expect(page.getByText(/agent brief/i).first()).toBeVisible(settle);
  await expect(page.getByText(/tokens ·/).first()).toBeVisible(settle);

  // "Create snapshot" hands the target to the agent-control plane, which is
  // the only path that writes a snapshot — then opens the immutable view.
  await page.getByRole("button", { name: /create snapshot/i }).click();
  await page.waitForURL(/\/agent\/context\//, settle);
  await expect(
    page.getByRole("heading", { name: "Context snapshot" }),
    settle,
  ).toBeVisible();
});