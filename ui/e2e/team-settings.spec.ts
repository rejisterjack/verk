import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("owner can issue and view a team invitation", async ({ page }) => {
  const slug = await bootstrapTeam(page, "settings");
  await page.goto(`/t/${slug}/settings`);
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Team Members & Invites" })).toBeVisible();
  await page.getByPlaceholder("teammate@company.com").fill("invitee@verk.test");
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByText(/Invitation ready/)).toBeVisible();
});
