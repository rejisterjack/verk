import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("the Hub and editor authorization both target the selected team", async ({ page }) => {
  await bootstrapTeam(page, "connect");
  const { team } = await (await page.request.post("/api/teams", {
    data: { name: "Second product", key: "SCP", slug: "second-product" },
  })).json();
  await page.goto("/t/second-product/mcp");
  const endpoint = new URL("/api/mcp/teams/" + team.id, page.url()).href;
  await expect(page.getByText(endpoint, { exact: true })).toBeVisible();
  await page.getByLabel("Repository client").selectOption("claude-code");
  await expect(page.getByText(`verk setup-mcp --client claude-code --team ${team.id} --repo . --write`)).toBeVisible();
  await page.getByRole("button", { name: "Test MCP" }).click();
  await expect(page.getByText("MCP server healthy")).toBeVisible();

  const redirect = "http://127.0.0.1:52147/callback";
  const registration = await page.request.post("/api/oauth/register", {
    data: { client_name: "Local test editor", redirect_uris: [redirect] },
  });
  expect(registration.ok()).toBeTruthy();
  const { client_id } = await registration.json();
  const params = new URLSearchParams({
    client_id, redirect_uri: redirect, state: "session",
    code_challenge: "a".repeat(43), code_challenge_method: "S256",
    response_type: "code", resource: endpoint,
  });
  await page.goto("/oauth/authorize?" + params);
  const teamChoice = page.getByLabel("Grant access to team");
  await expect(teamChoice).toHaveValue(team.id);
  await expect(teamChoice).toBeDisabled();
  await expect(page.getByRole("button", { name: "Approve access" })).toBeEnabled();
  params.delete("resource");
  await page.goto("/oauth/authorize?" + params);
  await expect(teamChoice).toHaveValue("");
  await expect(page.getByRole("button", { name: "Approve access" })).toBeDisabled();
  params.set("resource", endpoint);
  await page.context().clearCookies();
  const code = "a".repeat(64);
  const capability = "b".repeat(64);
  await page.route("**/api/setup/bootstrap", route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers()["x-verk-setup"]).toBe(code);
    return route.fulfill({ json: { capability } });
  });
  await page.route("**/api/setup/status", route => {
    expect(route.request().headers()["x-verk-setup"]).toBe(capability);
    return route.fulfill({ json: { ready: true } });
  });
  await page.goto("/oauth/authorize?" + params + "#verk-setup=" + code);
  await expect(page.getByRole("link", { name: "Review in Verk" })).toHaveAttribute("href", "verk://oauth/authorize?" + params);
  await expect(page.getByRole("button", { name: "Approve access" })).toHaveCount(0);
});
