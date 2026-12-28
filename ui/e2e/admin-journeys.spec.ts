import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("customer requests preserve concurrent drafts and revoke shared access on archive", async ({ page }) => {
  const slug = await bootstrapTeam(page, "admin");
  await page.goto(`/t/${slug}/customers`);
  await expect(page.getByRole("heading", { name: "Customers", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New customer", exact: true }).click();
  await page.getByLabel("Customer name").fill("Acme Browser Co");
  await page.getByLabel("Customer domain").fill("acme.test");
  await page.getByRole("button", { name: "Add customer" }).click();
  await expect(page.getByText("Acme Browser Co", { exact: true })).toBeVisible();
  await page.getByText("Acme Browser Co", { exact: true }).click();
  await page.getByPlaceholder("Describe the customer's request…").fill("Ship the verified journey");
  const sharing = page.waitForResponse(
    (response) => response.url().endsWith("/share") && response.request().method() === "POST",
  );
  const creating = page.waitForResponse(
    (response) => response.url().endsWith("/requests") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save and share request" }).click();
  const created = await creating;
  const item = created.url() + "/" + (await created.json()).id;
  const { token } = await (await sharing).json();
  const progress = () => page.request.post("/api/customer-progress", { data: { token } });
  await expect(page.getByText(/Progress access expires/)).toBeVisible();
  await page.getByText("Ship the verified journey", { exact: true }).click();
  await page.getByLabel("Request update").fill("Follow up next week");
  await page.getByRole("button", { name: "Save internal note" }).click();
  await expect(page.locator("details p").filter({ hasText: "Follow up next week" })).toBeVisible();
  const view = await progress();
  expect(view.status()).toBe(200);
  expect(await view.text()).not.toContain("Follow up next week");

  // Simulate a second writer after this editor has started a private note.
  await page.getByLabel("Request update").fill("Preserve this draft");
  const { revision } = await (await page.request.get(item)).json();
  // Interleave writes after the browser submits its revision. An earlier
  // update can otherwise reach the UI first and correctly disable Save.
  await page.route(item, async route => {
    const concurrent = await page.request.patch(item, {
      headers: { "If-Match": JSON.stringify(String(revision)) },
      data: { updateBody: "Another writer", published: false },
    });
    expect(concurrent.status()).toBe(200);
    await route.continue();
  }, { times: 1 });
  const conflict = page.waitForResponse(response =>
    response.url() === item && response.request().method() === "PATCH");
  await page.getByRole("button", { name: "Save internal note" }).click();
  expect((await conflict).status()).toBe(409);
  await expect(page.getByText(/Another writer/)).toBeVisible();
  await expect(page.getByLabel("Request update")).toHaveValue("Preserve this draft");
  await page.getByRole("button", { name: "Use latest revision after review" }).click();
  await page.getByRole("button", { name: "Save internal note" }).click();
  await expect(page.locator("details p").filter({ hasText: "Preserve this draft" })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Archive request" }).click();
  await expect(page.getByText("Open requests (0)")).toBeVisible();
  await expect(page.getByText(/Progress access expires/)).toHaveCount(0);
  expect((await progress()).status()).toBe(404);

  await page.getByRole("button", { name: "Add contact" }).click();
  await page.getByLabel("Contact name").fill("Alex Test");
  await page.getByLabel("Contact email").fill("alex@acme.test");
  await page.getByRole("button", { name: "Save contact" }).click();
  await page.getByRole("button", { name: /Alex Test/ }).click();
  await page.getByLabel("Contact name").fill("Alex Updated");
  await page.getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByRole("button", { name: /Alex Updated/ })).toBeVisible();
});
