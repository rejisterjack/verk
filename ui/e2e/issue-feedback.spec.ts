import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("drag, rejected moves and slow activity stay consistent", async ({ page }) => {
  const slug = await bootstrapTeam(page, "drag");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  const base = "/api/teams/" + teams[0].id + "/issues";
  const { issue } = await (await page.request.post(base, { data: { title: "Test restore", status: "TODO" } })).json();
  await page.goto("/t/" + slug + "/board");
  const move = page.getByLabel("Move DRA-1");
  await expect(move).toHaveValue("TODO");
  const target = page.getByLabel("Add issue to Backlog").locator("../..");
  await page.locator('[draggable="true"]').filter({ hasText: "Test restore" }).dragTo(target);
  await expect(move).toHaveValue("BACKLOG");
  await page.route("**" + base + "/" + issue.id, route => route.request().method() === "PATCH"
    ? route.fulfill({ status: 409, json: { code: "CONFLICT", error: "Conflict" } })
    : route.continue());
  await move.selectOption("TODO");
  await expect(page.getByText("Couldn’t move issue")).toBeVisible();
  await expect(move).toHaveValue("BACKLOG");
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/activity", async route => { await gate; await route.continue(); });
  await page.getByText("Test restore", { exact: true }).click();
  await page.getByText("Activity", { exact: true }).click();
  await expect(page.getByText(/Loading activity/)).toBeVisible();
  await expect(page.getByText(/No activity recorded/)).toHaveCount(0);
  resume();
  await expect(page.getByText(/Loading activity/)).toHaveCount(0);
});

test("a released lease disappears before a delayed refetch", async ({ page }) => {
  const slug = await bootstrapTeam(page, "lease");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  await page.request.post("/api/teams/" + teams[0].id + "/issues", { data: { title: "Manual reservation", status: "TODO" } });
  await page.goto("/t/" + slug + "/agents");
  await page.locator('input[aria-label="Issue key"]').fill("LEA-1");
  await page.getByRole("button", { name: "Claim issue", exact: true }).click();
  await page.getByRole("button", { name: "Release claim", exact: true }).click();
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/agent/claims", async route => { await gate; await route.continue(); });
  await page.getByRole("dialog").getByRole("button", { name: "Release claim" }).click();
  await expect(page.getByText("Claim released", { exact: true })).toBeVisible();
  await expect(page.getByText("Active claims (0)")).toBeVisible();
  await expect(page.getByText("Force release")).toHaveCount(0);
  resume();
});

test("off-state switch thumb contrasts with track in both themes", async ({ page }) => {
  const slug = await bootstrapTeam(page, "thumb");
  for (const theme of ["dark", "light"]) {
    await page.evaluate(t => localStorage.setItem("verk.theme", t), theme);
    await page.goto("/t/" + slug + "/settings?tab=appearance");
    const toggle = page.locator("#pref-contrast");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const contrast = await toggle.evaluate(button => {
      const context = document.createElement("canvas").getContext("2d")!;
      function luminance(node: Element) {
        context.fillStyle = getComputedStyle(node).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map(n => {
          const x = n / 255;
          return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const a = luminance(button), b = luminance(button.querySelector("span")!);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  }
});
