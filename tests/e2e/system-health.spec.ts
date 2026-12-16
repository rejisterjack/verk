import { expect, test } from "@playwright/test";

import { signIn } from "./helpers/auth";

test.use({ serviceWorkers: "block" });

test("admins can inspect queue and domain-event health", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/issues/1");
  await page.getByLabel("Comment", { exact: true }).fill("System health event");
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByText("System health event").first()).toBeVisible();

  await page.goto("/t/acme-engineering/settings/system");

  await expect(
    page.getByRole("heading", { level: 1, name: "System health" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Background jobs" }),
  ).toBeVisible();
  await expect(page.getByText("No failed jobs.")).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Recent domain events" }),
  ).toBeVisible();
  await expect(page.getByText("comment.created").first()).toBeVisible();

  // "Queued" on its own: the section text mentions the word too.
  const queuedCard = page.getByText("Queued", { exact: true }).locator("..");

  await expect(queuedCard).toHaveCSS("border-radius", "8px");
  await expect(
    page.getByRole("link", { name: "System health" }),
  ).toHaveAttribute("aria-current", "page");
});
