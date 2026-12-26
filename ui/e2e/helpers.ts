import { expect, type Page } from "@playwright/test";

export async function bootstrapTeam(page: Page, prefix: string) {
  const slug = `e2e-${prefix}`;
  await page.goto("/register");
  await page.getByLabel("Name").fill(`${prefix} Test User`);
  await page.getByLabel("Email").fill(`${prefix}@verk.test`);
  await page.getByLabel("Password (at least 8 characters)").fill("test-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Create your first team" })).toBeVisible();
  await page.getByLabel("Team name").fill(`${prefix} Engineering`);
  await page.getByLabel("Team URL").fill(slug);
  await page.getByLabel("Issue prefix").fill(prefix.slice(0, 3).toUpperCase());
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${slug}/issues$`));
  return slug;
}
