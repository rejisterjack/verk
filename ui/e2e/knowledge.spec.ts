import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("a lost edit is replayed once after reconnect and converges with a peer", async ({ page, context }) => {
  const slug = await bootstrapTeam(page, "retry");
  let interrupted = false;
  let reconnects = 0;
  await page.routeWebSocket("**/documents/*/collab", (socket) => {
    const server = socket.connectToServer();
    if (interrupted) reconnects++;
    socket.onMessage((data) => {
      if (!interrupted && typeof data !== "string") {
        // Lose the first binary edit before it reaches the server.
        interrupted = true;
        void socket.close({ code: 4000, reason: "Test interruption" });
        return;
      }
      server.send(data);
    });
  });
  await page.goto(`/t/${slug}/docs`);
  await page.getByLabel("New document title").fill("Reconnect notes");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByText("Live sync")).toBeVisible();
  const peer = await context.newPage();
  await peer.goto(page.url());
  await expect(peer.getByText("Live sync")).toBeVisible();
  const editor = page.getByLabel("Markdown editor");
  const other = peer.getByLabel("Markdown editor");
  const original = await editor.inputValue();
  await editor.fill("Recovered " + original);
  await expect.poll(() => interrupted).toBe(true);
  await expect.poll(() => reconnects).toBeGreaterThan(0);
  await expect(other).toHaveValue("Recovered " + original);
  await other.fill("Recovered " + original + " reviewed");
  await expect(editor).toHaveValue("Recovered " + original + " reviewed");
  await page.reload();
  await expect(page.getByText("Live sync")).toBeVisible();
  await expect(editor).toHaveValue("Recovered " + original + " reviewed");
});

test("creating a document during a slow initial list keeps the editor open", async ({ page }) => {
  const slug = await bootstrapTeam(page, "slowdocs");
  let releaseList!: () => void;
  const hold = new Promise<void>(resolve => { releaseList = resolve; });
  let listStarted!: () => void;
  const started = new Promise<void>(resolve => { listStarted = resolve; });
  await page.route("**/api/teams/*/documents", async route => {
    const response = await route.fetch();
    listStarted();
    await hold;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await page.goto(`/t/${slug}/docs`);
    await started;
    await page.getByLabel("New document title").fill("First notes");
    await page.getByRole("button", { name: "New", exact: true }).click();
    await expect(page.getByLabel("Document title", { exact: true })).toHaveValue("First notes");
  } finally {
    releaseList();
  }
  await page.unrouteAll({ behavior: "wait" });
  await expect(page.getByText("Live sync")).toBeVisible();
  await expect(page.getByRole("button", { name: /First notes/ })).toBeVisible();
});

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
