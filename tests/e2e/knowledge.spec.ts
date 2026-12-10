import { expect, test } from "@playwright/test";

import { loginAsDemo } from "./helpers/auth";

// Dev-mode server actions (create + revalidate) regularly exceed the 5s default.
const settle = { timeout: 20_000 } as const;

test("knowledge: space → page → comment → canonical redirect", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await loginAsDemo(page);
  await page.goto("/w/acme-engineering/knowledge");
  await expect(page.getByRole("heading", { name: /knowledge/i })).toBeVisible(
    settle,
  );

  const suffix = Date.now();

  // Create a space.
  await page.getByLabel("Space name").fill(`E2E Space ${suffix}`);
  await page.getByRole("button", { name: "Create space" }).click();
  await page.waitForURL(/\/knowledge\/spaces\//, settle);
  await expect(page.getByText(`E2E Space ${suffix}`).first()).toBeVisible(settle);

  // Create a page inside it (creating saves the first revision).
  await page.getByLabel("New page title").fill(`E2E Page ${suffix}`);
  await page.getByRole("button", { name: "Create page" }).click();
  await page.waitForURL(/\/knowledge\/pages\//, settle);
  await expect(page.getByText(`E2E Page ${suffix}`).first()).toBeVisible(settle);
  const pageId = page
    .url()
    .split("/knowledge/pages/")[1]!
    .split(/[?#]/)[0]!;

  // Comment thread.
  const commentBox = page
    .getByLabel(/comment/i)
    .or(page.locator("textarea").first());

  await commentBox.first().fill(`E2E comment ${suffix}`);
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByText(`E2E comment ${suffix}`)).toBeVisible(settle);

  // Pre-migration bookmarks on the legacy team-doc URL land on the canonical
  // workspace URL (the redirect route added in the completion pass).
  await page.goto(`/t/acme-engineering/docs/${pageId}`);
  await page.waitForURL(
    new RegExp(`/w/acme-engineering/knowledge/pages/${pageId}`),
    settle,
  );
});