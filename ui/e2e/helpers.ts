import { VerkClient } from "../../sdk/verk";
import { expect, type Page } from "@playwright/test";

export async function bootstrapTeam(page: Page, prefix: string) {
  const slug = `e2e-${prefix}`;
  await page.goto("/register");
  await page.getByLabel("Name").fill(`${prefix} Test User`);
  await page.getByLabel("Email").fill(`${prefix}@verk.test`);
  await page
    .getByLabel("Password (at least 8 characters)")
    .fill("test-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByRole("heading", { name: "Create your first team" }),
  ).toBeVisible();
  await page.getByLabel("Team name").fill(`${prefix} Engineering`);
  await page.getByLabel("Team URL").fill(slug);
  await page.getByLabel("Issue prefix").fill(prefix.slice(0, 3).toUpperCase());
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${slug}/issues$`));
  return slug;
}

// Run the real SDK request against the signed-in browser's origin. The session
// cookie remains in the browser, including for administrator-only operations.
export function sessionClient(page: Page) {
  const transport: typeof fetch = async (url, init) => {
    if (init?.body != null && typeof init.body !== "string") {
      throw new TypeError("Expected a JSON request body");
    }
    const options = {
      method: init?.method,
      redirect: init?.redirect,
      credentials: init?.credentials,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body,
    };
    const result = await page.evaluate(
      async ({ path, options }) => {
        const response = await fetch(path, options);
        return {
          status: response.status,
          bytes: Array.from(new Uint8Array(await response.arrayBuffer())),
        };
      },
      { path: String(url), options },
    );
    return new Response(
      result.status === 204 ? null : new Uint8Array(result.bytes),
      {
        status: result.status,
      },
    );
  };
  return new VerkClient("", null, transport);
}
