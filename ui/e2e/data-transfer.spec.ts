import { expect, test } from "@playwright/test";
import { bootstrapTeam, sessionClient } from "./helpers";

test("custom CSV validation, replay and private ZIP export", async ({ page, request }) => {
  test.setTimeout(120_000);
  const slug = await bootstrapTeam(page, "transfer");
  await page.goto(`/t/${slug}/settings?tab=import`);
  await expect(page.getByRole("heading", { name: "Import CSV" })).toHaveCSS("font-size", "16px");
  const input = page.getByLabel("CSV data");
  await input.fill("Ticket,State,External key\nCheck this ticket,Unknown,X1");
  await page.getByLabel("Use custom column names").check();
  await page.getByLabel("Title column").fill("Ticket");
  await page.getByLabel("Status column").fill("State");
  await page.getByLabel("Source ID column").fill("External key");
  const preview = page.getByRole("button", { name: "Preview CSV" });
  const apply = page.getByRole("button", { name: "Import issues" });
  await preview.click();
  await expect(page.getByText(/Unknown issue status/)).toBeVisible();
  await expect(apply).toBeDisabled();
  await input.fill("Ticket,State,External key\nCheck this ticket,Done,X1");
  for (const created of [1, 0]) {
    await preview.click();
    await expect(page.getByText("1 of 1 rows valid")).toBeVisible();
    await apply.click();
    await expect(
      page.getByText(`Imported ${created} issues. Skipped ${1 - created} existing issues.`),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Prepare ZIP" }).click();
  const download = page.getByRole("link", { name: "Download ZIP" });
  await expect(download).toBeVisible({ timeout: 90_000 });
  const url = (await download.getAttribute("href"))!;
  expect((await request.get(url)).status()).toBe(401);
  const response = await page.request.get(url);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/zip");
  expect((await response.body()).subarray(0, 2).toString()).toBe("PK");
  const team = url.split("/")[3];
  const id = url.split("/").at(-1);
  const sdk = sessionClient(page);
  const archive = (await sdk.listTeamExports(team)).exports.find((run) => run.id === id);
  expect(archive?.size).toBe((await response.body()).length);
  expect(Buffer.from(await sdk.downloadTeamExport(team, id!))).toEqual(await response.body());
  expect((await page.request.get(`/api/files/exports/linear/${team}/${id}.zip`)).status()).toBe(
    404,
  );
});
