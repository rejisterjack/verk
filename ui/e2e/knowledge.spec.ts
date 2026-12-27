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

test("two windows converge and a cleared document survives reload", async ({ page, context }) => {
  const slug = await bootstrapTeam(page, "live");
  await page.goto(`/t/${slug}/docs`);
  await page.getByLabel("New document title").fill("Shared notes");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByText("Live sync")).toBeVisible();
  const peer = await context.newPage();
  await peer.goto(page.url());
  await expect(peer.getByText("Live sync")).toBeVisible();
  const first = page.getByLabel("Markdown editor");
  const second = peer.getByLabel("Markdown editor");
  const start = await first.inputValue();
  await Promise.all([first.fill("first " + start), second.fill(start + "second")]);
  const merged = "first " + start + "second";
  await expect(first).toHaveValue(merged);
  await expect(second).toHaveValue(merged);
  await page.reload();
  await expect(first).toHaveValue(merged);
  await expect(page.getByText("Live sync")).toBeVisible();
  await second.fill("");
  await expect(first).toHaveValue("");
  await peer.reload();
  await expect(peer.getByText("Live sync")).toBeVisible();
  await expect(second).toHaveValue("");
});
