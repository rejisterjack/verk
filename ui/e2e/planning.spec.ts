import { expect, test } from "@playwright/test";
import { bootstrapTeam, sessionClient } from "./helpers";

test("project planning persists a new project", async ({ page }) => {
  const slug = await bootstrapTeam(page, "planning");
  await page.goto(`/t/${slug}/projects`);
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.getByLabel("New project name").fill("Browser Launch");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText("Browser Launch", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Browser Launch", { exact: true })).toBeVisible();
  await page.getByText("Browser Launch", { exact: true }).click();
  await page.getByRole("button", { name: "New template" }).click();
  await page.getByLabel("Template name").fill("Launch sequence");
  await page.getByLabel("Phase 1 name").fill("Design review");
  await page.getByLabel("Phase 1 goal").fill("Review the specification");
  await page.getByRole("button", { name: "Add phase" }).click();
  await page.getByLabel("Phase 2 name").fill("QA");
  await page.getByRole("button", { name: "Save template" }).click();
  await page.getByRole("button", { name: "Append phases" }).click();
  await expect(page.getByText("Review the specification")).toBeVisible();
  await page
    .getByRole("combobox", { name: "Phase template", exact: true })
    .selectOption({ label: "Launch sequence" });
  await page.getByRole("button", { name: "Edit template" }).click();
  await page.getByLabel("Phase 1 goal").fill("Changed template");
  await page.getByRole("button", { name: "Save template" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete template" }).click();
  await expect(page.getByRole("button", { name: "Delete template" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Review the specification")).toBeVisible();
});

test("SDK template changes persist in the signed-in workspace", async ({ page }) => {
  await bootstrapTeam(page, "sdk");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  const workspace = teams[0].workspaceId;
  const sdk = sessionClient(page);
  const template = await sdk.createPhaseTemplate(workspace, {
    name: "QA checkpoints",
    phases: [{ name: "Validation" }],
  });
  expect(template.phases[0].name).toBe("Validation");
  const updated = await sdk.updatePhaseTemplate(workspace, template.id, { name: "Checks" });
  expect(updated.name).toBe("Checks");
  expect((await sdk.listPhaseTemplates(workspace)).templates).toContainEqual(updated);
  expect((await sdk.deletePhaseTemplate(workspace, template.id)).deleted).toBe(true);
  expect((await sdk.listPhaseTemplates(workspace)).templates).toEqual([]);
});
