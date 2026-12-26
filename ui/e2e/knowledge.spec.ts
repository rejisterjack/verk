import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("document editor creates and updates a knowledge page", async ({ page }) => {
  const slug = await bootstrapTeam(page, "knowledge");
  await page.goto(`/t/${slug}/docs`);
  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
  await page.getByLabel("New document title").fill("Release handbook");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByLabel("Document title", { exact: true })).toHaveValue("Release handbook");
  await page.getByLabel("Markdown editor").fill("# Launch\n\nVerified browser content.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Document saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Markdown editor")).toHaveValue(
    "# Launch\n\nVerified browser content.",
  );
});
