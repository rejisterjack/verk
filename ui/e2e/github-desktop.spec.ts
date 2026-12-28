import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test.describe("GitHub Desktop integration UI", () => {
  test("completes setup cleanly with no GitHub registration configured and renders Settings & Issue Development panel", async ({
    page,
  }) => {
    const slug = await bootstrapTeam(page, "ghdesk");

    // Navigate to Settings -> Integrations and verify GitHub section renders safely without blocking Verk
    await page.goto(`/t/${slug}/settings?tab=integrations`);
    await expect(page.getByRole("region", { name: "GitHub integration" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "GitHub", exact: true })).toBeVisible();
    await expect(page.getByText(/Read-only repository permissions/i)).toBeVisible();

    // Create an issue and verify the Development section renders suggested branch name without mutating status
    await page.goto(`/t/${slug}/issues`);
    await page.getByRole("button", { name: "New issue", exact: true }).click();
    const title = page.getByLabel("New issue title");
    await title.fill("Verify GitHub branch suggestion");
    await title.press("Enter");
    await page.getByRole("button", { name: "Verify GitHub branch suggestion", exact: true }).click();

    const devSection = page.getByRole("region", { name: "Development" });
    await expect(devSection).toBeVisible();
    await expect(devSection.getByText(/feat\/GHD-1-verify-github-branch-suggestion/i)).toBeVisible();
    await expect(devSection.getByRole("button", { name: /Copy branch/i })).toBeVisible();
  });
});
