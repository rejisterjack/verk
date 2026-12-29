import { createDecipheriv, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

// Only the isolated test process knows this fixture key. The application has
// no HTTP endpoint for reading a reset token, even in a debug build.
function testMailbox() {
  const schema = readFileSync(join(process.env.VERK_E2E_DATA_DIR!, "test-schema"), "utf8");
  if (!/^test_[a-z0-9]+$/.test(schema)) throw new Error("Unexpected test schema");
  const result = execFileSync("bun", ["-e", [
    'import { SQL } from "bun";',
    'const sql = new SQL(process.env.VERK_TEST_DATABASE_URL);',
    'const [row] = await sql.unsafe(\'SELECT payload FROM "\' + process.env.MAILBOX_SCHEMA + \'"."ResetDelivery" ORDER BY "nextAttempt" DESC LIMIT 1\');',
    'console.log(row.payload);',
    'await sql.close();',
  ].join("\n")], { encoding: "utf8", env: { ...process.env, MAILBOX_SCHEMA: schema } });
  const bytes = Buffer.from(result.trim().slice(3), "base64");
  const key = createHash("sha256").update("isolated-playwright-fixture").digest();
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString());
}

test.use({ trace: "off", screenshot: "off", video: "off" });

test.describe("password recovery", () => {
  test("a reset signs out old sessions, rejects replay and accepts only the new password", async ({ page }) => {
    const slug = await bootstrapTeam(page, "recovery");
    const email = "recovery@verk.test";
    await page.goto("/forgot");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Request password reset" }).click();
    await expect(page.getByText(/within one hour/)).toBeVisible();
    const message = testMailbox();
    expect(message.to).toBe(email);
    const link = new URL(message.resetUrl);
    expect(link.origin).toBe("http://localhost:23819");
    const change = async () => {
      await page.goto(link.pathname);
      await page.getByLabel("New password").fill("replacement-password");
      await page.getByRole("button", { name: "Update password" }).click();
    };
    await change();
    await expect(page).toHaveURL(/\/login$/);
    expect((await page.request.get("/api/auth/me")).status()).toBe(401);
    await change();
    await expect(page.getByRole("alert")).toBeVisible();
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    const login = async (password: string) => {
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
    };
    await login("test-password-123");
    await expect(page.getByRole("alert")).toBeVisible();
    await login("replacement-password");
    await expect(page).toHaveURL(new RegExp("/t/" + slug + "/issues$"));
  });
});
