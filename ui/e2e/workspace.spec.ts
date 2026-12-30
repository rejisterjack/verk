import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

const implementation = /\b(?:SQLite|Rust|Tauri|FTS5|localhost|127\.0\.0\.1|RFC 6238)\b/i;

test("sidebar keeps account and settings easy to reach in both layouts", async ({ page }) => {
  await bootstrapTeam(page, "footer");
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  await expect(sidebar.getByRole("button", { name: /^(Theme:|Keyboard shortcuts|Sign out)/ })).toHaveCount(0);
  await sidebar.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: /Dark Soft charcoal/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  const shortcuts = page.getByRole("button", { name: "Keyboard shortcuts", exact: true });
  const guide = page.getByRole("dialog", { name: /keyboard shortcuts/i });
  await shortcuts.click();
  await expect(guide).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(shortcuts).toBeFocused();
  await page.keyboard.press("?");
  await expect(guide).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByLabel("Search or run a command").fill("keyboard shortcuts");
  await page.getByRole("button", { name: /Show keyboard shortcuts/ }).click();
  await expect(guide).toBeVisible();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 760 });
  await page.getByRole("button", { name: "Open menu" }).click();
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  await expect(drawer.getByRole("link", { name: "Settings", exact: true })).toBeVisible();
  await drawer.getByRole("link", { name: /Account/ }).click();
  await expect(drawer).toBeHidden();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Verk" })).toBeVisible();
});

test("sign-in progressively requests a code and keeps service errors private", async ({ page }) => {
  await page.route("**/api/auth/login", (route) =>
    route.fulfill({
      status: 401,
      json: { code: "UNAUTHORIZED", error: "Two-factor authentication code required" },
    }),
  );
  await page.goto("/login");
  await expect(page.getByLabel("Authenticator code")).toHaveCount(0);
  await page.getByLabel("Email").fill("signin@verk.test");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Authenticator code")).toBeFocused();
  await page.route("**/api/auth/login", (route) =>
    route.fulfill({
      status: 500,
      json: { code: "INTERNAL_ERROR", error: "SQLite error in Rust at 127.0.0.1" },
    }),
  );
  await page.getByLabel("Authenticator code").fill("123456");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("try again");
  const loginFallback = new URL("/login", page.url());
  loginFallback.hostname = "localhost";
  await expect(page.getByRole("link", { name: "open Verk in a supported browser" })).toHaveAttribute(
    "href",
    loginFallback.href,
  );
  await expect(page.locator("body")).not.toContainText(implementation);
});

test("preserves issue edits, filters and keyboard focus, and moves a board card", async ({
  page,
}) => {
  const slug = await bootstrapTeam(page, "panel");
  await expect(page.getByRole("button", { name: "New issue", exact: true })).toBeVisible();
  await page.keyboard.press("c");
  await page.getByLabel("New issue title").fill("Test inspector layout");
  await page.keyboard.press("Enter");
  const row = page.getByRole("button", { name: "Test inspector layout", exact: true });
  await expect(row).toBeVisible();
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByLabel("Filter by status").selectOption("TODO");
  await row.click();
  const title = page.getByLabel("Issue title", { exact: true });
  await title.fill("Draft in progress");
  await page.getByRole("button", { name: "Expand issue" }).click();
  await expect(page).toHaveURL(/view=full/);
  await expect(row).toBeHidden();
  await expect(title).toHaveValue("Draft in progress");
  await page.getByRole("button", { name: "Show side panel" }).click();
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  await row.click();
  await expect(title).toHaveValue("Draft in progress");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Filter by status")).toHaveValue("TODO");
  await page.goto(`/t/${slug}/board`);
  await page.getByLabel("Move PAN-1").selectOption("DONE");
  await expect(page.getByLabel("Move PAN-1")).toHaveValue("DONE");
  await page.reload();
  await expect(page.getByLabel("Move PAN-1")).toHaveValue("DONE");
  await page.keyboard.press("Control+k");
  let finishSearch!: () => void;
  const searchGate = new Promise<void>(resolve => { finishSearch = resolve; });
  await page.route("**/search?q=pan-1&limit=8", async route => {
    await searchGate;
    await route.continue();
  });
  await page.getByLabel("Search or run a command").fill("pan-1");
  await expect(page.getByText("Searching workspace…")).toBeVisible();
  await expect(page.getByText(/No results for/)).toHaveCount(0);
  finishSearch();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Test inspector layout/ })
    .click();
  await expect(title).toHaveValue("Test inspector layout");
});

test("dropping an attachment and using the file picker both persist issue files", async ({ page }) => {
  await bootstrapTeam(page, "files");
  await page.getByRole("button", { name: "New issue", exact: true }).click();
  await page.getByLabel("New issue title").fill("Attachment test");
  await page.keyboard.press("Enter");
  const issue = page.getByRole("button", { name: "Attachment test", exact: true });
  await issue.click();
  await page.getByText("Attachments", { exact: true }).click();
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["dropped"], "drop.txt", { type: "text/plain" }));
    return data;
  });
  const zone = page.getByText("Upload attachment", { exact: true });
  await zone.dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
  await expect(page.getByText("drop.txt", { exact: true })).toBeVisible();
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "picked.txt", mimeType: "text/plain", buffer: Buffer.from("picked"),
  });
  await expect(page.getByText("picked.txt", { exact: true })).toBeVisible();
  await page.reload();
  if (!await page.getByText("Attachments", { exact: true }).isVisible()) await issue.click();
  await page.getByText("Attachments", { exact: true }).click();
  await page.route("**/api/files/teams/**", route => route.fulfill({ status: 403 }), { times: 1 });
  await page.getByText("drop.txt", { exact: true }).click();
  await expect(page.getByText(/Couldn’t retrieve this file/)).toBeVisible();
  for (const [name, content] of [["drop.txt", "dropped"], ["picked.txt", "picked"]]) {
    const row = page.getByText(name, { exact: true });
    await row.click();
    await expect(page.locator("pre").filter({ hasText: content })).toBeVisible();
    const download = page.waitForEvent("download");
    await row.locator("..").getByText("Save as…").click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(name);
    expect(await readFile(await file.path(), "utf8")).toBe(content);
  }
});

test("workspace sections fit narrow windows and use product language", async ({ page }) => {
  const slug = await bootstrapTeam(page, "copy");
  test.setTimeout(60000);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const section of [
    "issues",
    "board",
    "search",
    "triage",
    "inbox",
    "projects",
    "cycles",
    "roadmap",
    "initiatives",
    "releases",
    "views",
    "docs",
    "insights",
    "agents",
    "customers",
    "deleted",
    "account",
    "settings",
    "settings?tab=desktop",
    "settings?tab=integrations",
  ]) {
    await page.goto(`/t/${slug}/${section}`);
    await expect(page.locator("main h1")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(implementation);
    if (section === "account") {
      const accountFallback = new URL("/account", page.url());
      accountFallback.hostname = "localhost";
      await expect(
        page.getByRole("link", { name: "open Account settings in a supported browser" }),
      ).toHaveAttribute("href", accountFallback.href);
    }
    if (section === "settings?tab=integrations") {
      await expect(page.getByLabel("MCP server address")).toHaveValue(new URL("/api/mcp/teams/" + (await (await page.request.get("/api/auth/me")).json()).teams[0].id, page.url()).href);
    }
    const overflow = await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow, section).toBeLessThanOrEqual(1);
  }
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a signed-out workspace link returns to the correct team, query and fragment", async ({ page }) => {
  const slug = await bootstrapTeam(page, "links");
  const { teams, workspaces } = await (await page.request.get("/api/auth/me")).json();
  const nested = "/" + workspaces[0].slug + "/team/" + teams[0].key + "/board?priority=HIGH#active";
  await page.context().clearCookies();
  await page.goto(nested);
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email").fill("links@verk.test");
  await page.getByLabel("Password", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/t/" + slug + "/board?priority=HIGH#active");
  await page.goto("/" + workspaces[0].slug + "/team/NOTAMEMBER/board");
  await expect(page.getByRole("heading", { name: "This link is unavailable" })).toBeVisible();
  await page.goto("/t/unknown-team/issues");
  await expect(page.getByRole("heading", { name: "This team is unavailable" })).toBeVisible();
});

test("My Issues keeps four independent layouts and filters after reload", async ({ page }) => {
  const slug = await bootstrapTeam(page, "tabs");
  const tabs = ["assigned", "created", "subscribed", "activity"];
  const toggles = ["Compact", "Open only", "Unread only", "Hide priority"];
  for (const [index, tab] of tabs.entries()) {
    await page.goto("/t/" + slug + "/my-issues/" + tab);
    const layout = page.getByRole("combobox", { name: "Layout" });
    await expect(layout).toBeEnabled();
    if (index % 2 === 0) {
      await layout.selectOption("cards");
      await expect(layout).toHaveValue("cards");
    }
    const option = page.getByRole("checkbox", { name: toggles[index] });
    await option.click();
    await expect(option).toBeChecked();
    await expect(option).toBeEnabled();
  }
  for (const [index, tab] of tabs.entries()) {
    await page.goto("/t/" + slug + "/my-issues/" + tab);
    const layout = page.getByRole("combobox", { name: "Layout" });
    await expect(layout).toBeEnabled();
    await expect(layout).toHaveValue(index % 2 === 0 ? "cards" : "list");
    for (const [i, name] of toggles.entries()) {
      await expect(page.getByRole("checkbox", { name })).toBeChecked({ checked: i === index });
    }
  }
  await page.route("**/my-issues/activity/settings", route => route.request().method() === "PUT"
    ? route.fulfill({ status: 403, json: { error: "Save blocked", code: "FORBIDDEN" } })
    : route.continue());
  const hide = page.getByRole("checkbox", { name: "Hide priority" });
  await hide.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(hide).toBeChecked();
});

test("issue detail moves across pages and restores unsaved changes on return", async ({ page }) => {
  const slug = await bootstrapTeam(page, "paging");
  const rows = Array.from({ length: 101 }, (_, i) => "SRC-" + i + ",Boundary " + i + ",Todo");
  const response = await page.request.post(new URL("/api/teams/" + slug + "/import/csv", page.url()).href, {
    data: { csv: ["ID,Title,Status", ...rows].join("\n") },
  });
  expect(response.ok()).toBeTruthy();
  expect((await response.json()).created).toBe(101);
  await page.goto("/t/" + slug + "/issues?page=1&status=TODO");
  await page.getByRole("button", { name: /^Boundary \d+$/ }).click();
  const title = page.getByLabel("Issue title", { exact: true });
  await title.fill("Boundary draft");
  const nav = page.getByRole("navigation", { name: "Filtered issues" });
  await nav.getByRole("button", { name: /Previous/ }).click();
  await expect(nav).toContainText("Page 1");
  await expect(title).not.toHaveValue("Boundary draft");
  await nav.getByRole("button", { name: /Next/ }).click();
  await expect(nav).toContainText("Page 2");
  await expect(title).toHaveValue("Boundary draft");
  await expect(page.getByText("Reminders and repeats", { exact: true })).toHaveCount(1);
  await expect(page).toHaveURL(/status=TODO/);
});
