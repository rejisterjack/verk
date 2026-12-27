import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

const implementation = /\b(?:SQLite|Rust|Tauri|FTS5|localhost|127\.0\.0\.1|RFC 6238)\b/i;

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
  await page.getByLabel("Search or run a command").fill("inspector");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Test inspector layout/ })
    .click();
  await expect(title).toHaveValue("Test inspector layout");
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
      await expect(page.getByLabel("MCP server address")).toHaveValue(new URL("/api/mcp", page.url()).href);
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