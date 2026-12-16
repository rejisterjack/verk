import { expect, test } from "@playwright/test";

import { signIn } from "./helpers/auth";

// Dev-mode server actions (create + revalidate) regularly exceed the 5s default.
const settle = { timeout: 20_000 } as const;

test("phases: create → activate → agent brief", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);

  // Any project works — phases are opt-in per project; global-setup.ts made one.
  await page.goto("/t/acme-engineering/projects");
  await page.locator('a[href*="/projects/"]').first().click();
  await page.waitForURL(/\/t\/acme-engineering\/projects\/[^/?#]+$/, settle);
  const projectId = page.url().split("/projects/")[1]!.split(/[?#]/)[0]!;

  await page.goto(`/t/acme-engineering/projects/${projectId}/phases`);
  const name = `E2E Phase ${Date.now()}`;

  await page.getByLabel("Phase name").fill(name);
  await page
    .locator('form:has(input[aria-label="Phase name"]) button[type="submit"]')
    .first()
    .click();
  await expect(page.getByRole("heading", { name })).toBeVisible(settle);

  // Activate: with no requirements the gate passes and the pill flips.
  const phaseCard = page
    .locator("li", { has: page.getByRole("heading", { name }) })
    .first();

  await phaseCard.getByRole("button", { name: "Activate" }).click();
  await expect(phaseCard.getByText("active", { exact: false })).toBeVisible(
    settle,
  );

  // The agent-brief entry point renders the same pack agents receive.
  await phaseCard.getByRole("link", { name: "Agent brief" }).click();
  await page.waitForURL(/\/agent\/brief\?kind=phase/, settle);
  await expect(page.getByText(/agent brief/i).first()).toBeVisible(settle);
});