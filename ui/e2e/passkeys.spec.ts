import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test.use({ baseURL: "http://localhost:23819", trace: "off", screenshot: "off", video: "off" });

test("register, sign in twice, reject replay and altered assertions, then remove a passkey", async ({ page, context }) => {
  test.setTimeout(60000);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true,
      hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const slug = await bootstrapTeam(page, "passkey");
  const account = "/t/" + slug + "/account";
  await page.goto(account);
  await page.getByLabel("Passkey name").fill("Test device");
  const registration = page.waitForResponse("**/passkeys/register/finish");
  await page.getByRole("button", { name: "Add passkey" }).click();
  expect((await registration).status()).toBe(201);
  const remove = page.getByRole("button", { name: "Remove Test device" });
  await expect(remove).toBeVisible();
  const finish = "/api/auth/passkeys/login/finish";
  const start = async () => {
    await context.clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email").fill("passkey@verk.test");
    const next = page.waitForResponse("**/passkeys/login/finish");
    await page.getByRole("button", { name: "Sign in with passkey" }).click();
    return next;
  };
  for (const field of ["origin", "challenge"]) {
    await page.route("**/passkeys/login/finish", route => {
      const body = route.request().postDataJSON();
      const client = JSON.parse(Buffer.from(body.credential.response.clientDataJSON, "base64url").toString());
      client[field] = field === "origin" ? "http://localhost:9999" : "AAAA";
      body.credential.response.clientDataJSON = Buffer.from(JSON.stringify(client)).toString("base64url");
      return route.continue({ postData: JSON.stringify(body) });
    }, { times: 1 });
    expect((await start()).status()).toBe(401);
    expect((await page.request.get("/api/auth/me")).status()).toBe(401);
  }
  for (let i = 0; i < 2; i++) {
    const result = await start();
    expect(result.status()).toBe(200);
    await expect(page).toHaveURL(new RegExp("/t/" + slug + "/issues$"));
    expect((await page.request.post(finish, { data: result.request().postDataJSON() })).status()).toBe(401);
  }
  await page.goto(account);
  page.once("dialog", dialog => dialog.accept());
  await remove.click();
  await expect(remove).toHaveCount(0);
  expect((await page.request.post("/api/auth/passkeys/login/begin", { data: { email: "passkey@verk.test" } })).status()).toBe(401);
});

test("passkey cancellation keeps password login available", async ({ page, context }) => {
  const slug = await bootstrapTeam(page, "cancelkey");
  await context.clearCookies();
  await page.goto("/login");
  await page.evaluate(() => { navigator.credentials.get = async () => { throw new DOMException("Cancelled", "NotAllowedError"); }; });
  await page.route("**/passkeys/login/begin", route => route.fulfill({ json: { ceremony: "unused", publicKey: { challenge: "AAAA" } } }));
  await page.getByLabel("Email").fill("cancelkey@verk.test");
  await page.getByRole("button", { name: "Sign in with passkey" }).click();
  await expect(page.getByRole("alert")).toContainText("cancelled");
  await page.getByLabel("Password", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/t/" + slug + "/issues$"));
});
