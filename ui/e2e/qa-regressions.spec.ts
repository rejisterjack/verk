import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("Quick Capture saves once in the invoking team or a confirmed override", async ({ page }) => {
  await bootstrapTeam(page, "north");
  const created = await page.request.post("/api/teams", {
    data: { name: "South", slug: "south", key: "STH" },
  });
  expect(created.ok()).toBeTruthy();
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  expect(teams).toHaveLength(2);

  for (const [source, destination] of [
    [1, 1],
    [0, 0],
    [0, 1],
  ]) {
    await page.goto("/t/" + teams[source].slug + "/issues");
    const launcher = page.getByRole("button", { name: "Quick capture new issue" });
    await launcher.click();
    const selector = page.getByRole("combobox", { name: "Team", exact: true });
    await expect(selector).toHaveValue(teams[source].id);
    const title = "Check receipt retries " + source + "-" + destination;
    await page.getByLabel("Issue title", { exact: true }).fill(title);
    if (source !== destination) {
      page.once("dialog", (dialog) => dialog.dismiss());
      await selector.selectOption(teams[destination].id);
      await expect(selector).toHaveValue(teams[source].id);
      page.once("dialog", (dialog) => dialog.accept());
      await selector.selectOption(teams[destination].id);
      await expect(selector).toHaveValue(teams[destination].id);
    }
    await page.getByRole("button", { name: "Create issue", exact: true }).click();
    await expect(page.getByText("Created", { exact: false })).toBeVisible();
    for (const [index, team] of teams.entries()) {
      const { issues } = await (await page.request.get("/api/teams/" + team.id + "/issues")).json();
      expect(issues.filter((issue: { title: string }) => issue.title === title)).toHaveLength(
        index === destination ? 1 : 0,
      );
    }
    await page.keyboard.press("Escape");
    await expect(launcher).toBeVisible();
  }
});

test("Focus and Escape stay in Session & decisions after applying a plan", async ({ page }) => {
  const slug = await bootstrapTeam(page, "taskfocus");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  const { issue } = await (
    await page.request.post("/api/teams/" + teams[0].id + "/issues", {
      data: {
        title: "Check checkout retries",
        status: "TODO",
        description: "- [ ] Add a key\n- [ ] Verify one charge",
      },
    })
  ).json();
  await page.goto("/t/" + slug + "/issues?issue=" + issue.id);
  await page.getByRole("button", { name: "Session & decisions" }).click();
  const modal = page.getByRole("dialog", { name: /Session & decisions/ });
  for (const name of ["Task plans", "Draft task plan", "Save plan for review", "Create 2 subtasks"]) {
    await modal.getByRole("button", { name, exact: true }).click();
  }
  await expect(modal.getByRole("heading", { name: /applied/ })).toBeVisible();
  const inside = () => modal.evaluate((el) => el.contains(document.activeElement));
  const after = await inside();
  await page.keyboard.press("Shift+Tab");
  expect(await inside()).toBe(true);
  await page.keyboard.press("Tab");
  const tab = await inside();
  await page.keyboard.press("Escape");

  expect.soft(after).toBe(true);
  expect.soft(tab).toBe(true);
  await expect(modal).toBeHidden();
  await expect(page.getByRole("button", { name: "Session & decisions" })).toBeFocused();
});

test("context-free capture requires a destination and protects drafts", async ({ page }) => {
  await bootstrapTeam(page, "draft");
  const response = await page.request.post("/api/teams", {
    data: { name: "Garden", key: "GAR", slug: "garden" },
  });
  const { team } = await response.json();
  await page.goto("/quick-capture");
  const selector = page.getByRole("combobox", { name: "Team", exact: true });
  const save = page.getByRole("button", { name: "Create issue", exact: true });
  await expect(selector).toHaveValue("");
  await page.getByLabel("Issue title", { exact: true }).fill("Draft from tray");
  await expect(save).toBeDisabled();
  await selector.selectOption(team.id);
  await expect(save).toBeEnabled();
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Issue title", { exact: true })).toHaveValue("Draft from tray");
  page.once("dialog", (dialog) => dialog.accept());
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/garden\/issues$/);
  await page.goto("/quick-capture?teamId=missing");
  await expect(selector).toHaveValue("");
  await expect(page.getByText(/team is unavailable/)).toBeVisible();
  await expect(save).toBeDisabled();
});
