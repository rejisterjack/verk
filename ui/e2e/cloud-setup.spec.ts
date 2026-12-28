import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function checkSetup(page: Page) {
  const { violations } = await new AxeBuilder({page})
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.filter(v => v.impact === "critical" || v.impact === "serious")
    .map(v => [v.id, v.nodes.map(n => n.failureSummary)])).toEqual([]);
}

for (const fresh of [true, false]) {
  test(fresh ? "authorize a new bucket once" : "reuse a bucket on a second device", async ({ page }) => {
    const ticket = "a".repeat(64);
    let google = false;
    let connects = 0;
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(theme => {
      localStorage.setItem("verk.theme", theme);
      window.open = () => null;
    }, fresh ? "light" : "dark");
    await page.route("**/api/setup/**", route => {
      const request = route.request();
      expect(request.headers()["x-verk-setup"]).toBe(ticket);
      if (request.url().endsWith("/google")) {
        google = true;
        return route.fulfill({json: {url: "https://accounts.google.com/o/oauth2/v2/auth"}});
      }
      if (request.url().endsWith("/connect")) {
        connects++;
        const input = request.postDataJSON();
        expect(input.databaseUrl).toBe("postgresql://example.test/verk");
        expect(input.storageUrl).toBe("s3://test-files");
        if (connects === 1) expect(input.storage).toBeUndefined();
        else expect(input.storage.bucket).toBe("test-files");
        return route.fulfill({json: fresh && connects === 1 ? {authorizeStorage:true} : {ready:true}});
      }
      return route.fulfill({json: google ? {email:"owner@example.test"} : {saved:false}});
    });
    await page.route("**/api/auth/me", route => route.fulfill({ json: {
      user:{id:"owner",name:"Owner",email:"owner@example.test"},
      teams: fresh ? [] : [{id:"t1",name:"Demo",slug:"demo",role:"OWNER",key:"DM"}],
      workspaces:[],
    }}));
    await page.goto("/#verk-setup=" + ticket);
    const googleButton = page.getByRole("button",{name:"Continue with Google"});
    await expect(googleButton).toBeVisible();
    await checkSetup(page);
    await googleButton.click();
    expect(page.url()).not.toContain(ticket);
    await page.getByLabel("PostgreSQL URL").fill("postgresql://example.test/verk");
    await page.getByLabel("S3 storage URL").fill("s3://test-files");
    await checkSetup(page);
    await page.getByRole("button",{name:"Connect workspace"}).click();
    if (fresh) {
      await expect(page.getByLabel("Endpoint")).toBeVisible();
      await checkSetup(page);
      await page.getByLabel("Endpoint").fill("https://files.example.test");
      await page.getByLabel("Region").fill("auto");
      await page.getByLabel("Access key ID").fill("fixture");
      await page.getByLabel("Secret access key").fill("fixture");
      await page.getByRole("button",{name:"Finish setup"}).click();
      await expect(page.getByRole("heading",{name:"Create your first team"})).toBeVisible();
    } else {
      await expect(page).toHaveURL(/\/t\/demo\/issues$/);
    }
    expect(connects).toBe(fresh ? 2 : 1);
    expect(errors).toEqual([]);
  });
}
