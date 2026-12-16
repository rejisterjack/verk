import { expect, test } from "@playwright/test";

import { signIn } from "./helpers/auth";

test("marketing home renders", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Linear UX",
  );
});

test("login page renders", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: /log in/i })).toBeVisible();
});

test("a signed-in user can open issues", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/issues");
  await expect(page.getByRole("heading", { name: "Issues" })).toBeVisible();
});
