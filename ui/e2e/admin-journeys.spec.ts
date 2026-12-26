import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("customer administration creates a customer and request", async ({ page }) => {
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
  await page.getByRole("button", { name: "Save and share request" }).click();
  await expect(page.getByText(/Progress access expires/)).toBeVisible();
});
