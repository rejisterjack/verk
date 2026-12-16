import { expect, test } from "@playwright/test";

import { signIn } from "./helpers/auth";

test("command palette opens with meta+k", async ({ page }) => {
  await signIn(page);
  await page.goto("/t/acme-engineering/issues");
  await expect(page.getByRole("heading", { name: /issues/i })).toBeVisible();

  // Ctrl on Windows and Linux, Command on macOS.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(
    page.getByRole("combobox", { name: "Command menu" }),
  ).toBeVisible({ timeout: 5000 });
});
