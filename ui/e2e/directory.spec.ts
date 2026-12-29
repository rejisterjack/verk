import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("administrators can enable a workspace limit, reload and remove it", async ({ page }) => {
  const slug = await bootstrapTeam(page, "limits");
  await page.goto("/t/" + slug + "/settings?tab=directory");
  const cap = page.getByLabel("Issues limit");
  const enforce = page.getByLabel("Enforce workspace limits");
  const review = page.getByRole("button", { name: "Review limits" });
  const save = page.getByRole("button", { name: "Confirm limits" });
  await expect(enforce).not.toBeChecked();
  await cap.fill("1");
  await enforce.check();
  await review.click();
  await expect(page.getByText(/Enforced .*Issues 1/)).toBeVisible();
  await save.click();
  await expect(page.getByText("Workspace limits saved.")).toBeVisible();
  await page.reload();
  await expect(cap).toHaveValue("1");
  await expect(enforce).toBeChecked();
  await cap.clear();
  await enforce.uncheck();
  await review.click();
  await save.click();
  await expect(page.getByText("Workspace limits saved.")).toBeVisible();
  await page.reload();
  await expect(cap).toHaveValue("");
  await expect(enforce).not.toBeChecked();
  await page.getByText("Monthly additions and recent changes").click();
  await expect(page.getByText(/Enforced .*Issues 1/)).toBeVisible();
  await expect(page.getByText(/Disabled .*Issues unlimited/)).toBeVisible();
});

test("workspace invitation, privacy, stale role, transfer and removal", async ({ page, browser }) => {
  test.setTimeout(60000);
  const slug = await bootstrapTeam(page, "directory");
  const me = await (await page.request.get("/api/auth/me")).json();
  const base = "/api/workspaces/" + me.teams[0].workspaceId;
  const path = "/t/" + slug + "/settings?tab=directory";
  await page.goto(path);
  page.on("dialog", d => d.accept());
  await page.getByRole("button", { name: "Make private" }).click();
  await expect(page.getByText("Private", { exact: true })).toBeVisible();
  const invite = async (email: string) => {
    await page.getByLabel("Workspace invite email").fill(email);
    await page.getByRole("button", { name: "Create invitation" }).click();
    return page.getByLabel("Private invitation link").inputValue();
  };
  const guest = await browser.newPage();
  try {
    const email = "incoming@verk.test";
    const link = await invite(email);
    const origin = new URL(link).origin;
    expect((await guest.request.post(origin + "/api/auth/register", {
      data: { email, name: "Incoming", password: "private-fixture-123" },
    })).status()).toBe(201);
    await guest.goto(link);
    await guest.getByRole("button", { name: "Accept invitation" }).click();
    await expect(guest).toHaveURL(/\/directory$/);
    await expect(guest.getByText("Your workspace role is member.", { exact: false })).toBeVisible();
    await expect(guest.getByLabel("Enforce workspace limits")).toHaveCount(0);
    expect((await guest.request.get(origin + base + "/usage")).status()).toBe(403);
    expect((await guest.request.put(origin + base + "/usage", {
      data: { enforcementEnabled: false },
    })).status()).toBe(403);
    await expect(guest.getByRole("button", { name: "Transfer ownership" })).toHaveCount(0);
    await expect(guest.getByText("directory Engineering", { exact: true })).toHaveCount(0);
    await page.reload();
    const members = (await (await page.request.get(base + "/members")).json()).members;
    const member = members.find((m: { email: string }) => m.email === email);
    const target = base + "/members/" + member.id;
    await page.getByLabel("Role for " + email).selectOption("ADMIN");
    await expect(page.getByLabel("Role for " + email)).toHaveValue("ADMIN");
    expect((await page.request.delete(target, { headers: { "If-Match": '"1"' } })).status()).toBe(409);
    await page.getByRole("button", { name: "Transfer ownership" }).click();
    await expect(page.getByText("Your workspace role is admin.", { exact: false })).toBeVisible();
    await guest.reload();
    await expect(guest.getByText("Your workspace role is owner.", { exact: false })).toBeVisible();
    const other = await browser.newPage();
    try {
      const url = await invite("outgoing@verk.test");
      expect((await other.request.post(origin + "/api/auth/register", {
        data: { email: "outgoing@verk.test", name: "Outgoing", password: "private-fixture-123" },
      })).status()).toBe(201);
      await other.goto(url);
      await other.getByRole("button", { name: "Accept invitation" }).click();
      await expect(other).toHaveURL(/\/directory$/);
      await page.reload();
      await page.getByRole("button", { name: "Remove", exact: true }).click();
      await expect(page.getByText("outgoing@verk.test")).toHaveCount(0);
      expect((await other.request.get(origin + base)).status()).toBe(403);
    } finally { await other.close(); }
  } finally { await guest.close(); }
});
