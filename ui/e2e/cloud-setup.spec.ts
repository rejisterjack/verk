import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function launch(page: Page, url: string) {
  await page.route("**/api/setup/bootstrap", route => {
    expect(route.request().headers()["x-verk-setup"]).toBe(url.split("verk-setup=")[1]);
    return route.fulfill({json:{capability:"a".repeat(64)}});
  });
  await page.goto(url);
}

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
      if (request.url().endsWith("/restore")) return route.fulfill({json:{manual:true}});
      if (request.url().endsWith("/connect")) {
        connects++;
        const input = request.postDataJSON();
        expect(input.remember).toBe(fresh);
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
    await launch(page, "/#verk-setup=" + ticket);
    const googleButton = page.getByRole("button",{name:"Continue with Google"});
    await expect(googleButton).toBeVisible();
    await checkSetup(page);
    await googleButton.click();
    expect(page.url()).not.toContain(ticket);
    const remember = page.getByRole("checkbox", {name: "Remember my workspace across devices"});
    await expect(remember).not.toBeChecked();
    await expect(page.locator("html")).toHaveAttribute("data-theme", fresh ? "light" : "dark");
    await expect(remember).not.toHaveCSS("accent-color", "auto");
    await expect(remember).toHaveAccessibleDescription(/retrieve both the connection and its key/);
    await expect(page.locator("#drive-disclosure")).toHaveCSS("font-size", "12px");
    await remember.focus();
    await expect(remember).toBeFocused();
    if (fresh) await remember.press("Space");
    await page.getByLabel("PostgreSQL URL").fill("postgresql://example.test/verk");
    await page.getByLabel("S3 storage URL").fill("s3://test-files");
    await checkSetup(page);
    await page.getByRole("button",{name:"Connect workspace"}).click();
    if (fresh) {
      await expect(page.getByLabel("Endpoint")).toBeVisible();
      await expect(remember).toBeChecked();
      await checkSetup(page);
      await page.getByLabel("Endpoint").fill("https://files.example.test");
      await page.getByLabel("Region").fill("auto");
      await page.getByLabel("Access key ID").fill("fixture");
      await page.getByLabel("Secret access key").fill("fixture");
      await page.getByRole("button",{name:"Finish setup"}).click();
      await expect(page.getByRole("heading",{name:"Create your first team"})).toBeVisible();
    } else {
      await expect(page).toHaveURL(/\/t\/demo\/today$/);
    }
    expect(connects).toBe(fresh ? 2 : 1);
    expect(errors).toEqual([]);
  });
}

test("desktop opens the first team after loading an empty workspace", async ({ page }) => {
  const registration = await page.request.post("/api/auth/register", {
    data: { name: "First owner", email: "first-owner@verk.test", password: "private-fixture-123" },
  });
  expect(registration.status()).toBe(201);
  await page.route("**/api/setup/status", route => route.fulfill({ json: { ready: true } }));
  await page.addInitScript(() => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      value: {
        transformCallback: () => 1,
        unregisterCallback: () => {},
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        invoke: async () => null,
      },
    });
  });

  // Start at home so the initial membership query sees zero teams.
  await launch(page, "/#verk-setup=" + "a".repeat(64));
  await page.getByLabel("Team name").fill("Engineering");
  await page.getByLabel("Team URL").fill("engineering");
  await page.getByLabel("Issue prefix").fill("ENG");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/t\/engineering\/today$/);
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  expect(teams).toMatchObject([{ slug: "engineering", key: "ENG", role: "OWNER" }]);
});

const owner = {
  user: {id:"owner",name:"Owner",email:"owner@example.test"},
  teams: [{id:"t1",name:"Demo",slug:"demo",role:"OWNER",key:"DM",workspaceId:"w1"}],
  workspaces: [{id:"w1",name:"Demo"}],
};

test("a desktop startup outage retries the workspace read without starting Google again", async ({page}) => {
  let reads = 0;
  const posts: string[] = [];
  await page.route("**/api/setup/**", route => {
    if (route.request().method() === "POST") posts.push(route.request().url());
    return route.fulfill({json:{ready:true}});
  });
  await page.route("**/api/auth/me", route => ++reads === 1
    ? route.fulfill({status:503, json:{error:"private connection details"}})
    : route.fulfill({json:owner}));
  await launch(page, "/#verk-setup=" + "a".repeat(64));
  await expect(page.getByRole("heading", {name:"Reconnecting to your workspace…"})).toBeVisible();
  await expect(page.locator("body")).not.toContainText("private connection details");
  await expect(page.getByRole("heading", {name:"Today",exact:true})).toBeVisible();
  expect(posts).toEqual([]);
  expect(reads).toBe(2);
});

test("a previous session cannot bootstrap a cold launch", async ({page}) => {
  await page.addInitScript(() => sessionStorage.setItem("verk.setup", "b".repeat(64)));
  let resumes = 0;
  await page.route("**/api/setup/status", route => route.fulfill({json:{ready:false,canResume:true}}));
  await page.route("**/api/setup/resume", route => { resumes++; return route.abort(); });
  await launch(page, "/#verk-setup=" + "a".repeat(64));
  await expect(page.getByRole("button", {name:"Continue with Google"})).toBeVisible();
  expect(resumes).toBe(0);
  expect(await page.evaluate(()=>sessionStorage.getItem("verk.setup"))).toBeNull();
  expect(page.url()).not.toContain("verk-setup");
});

test("Drive restore uses Google only and sign-out ends the session", async ({ page }) => {
  let reads = 0;
  let polls = 0;
  let signingIn = false;
  await page.addInitScript(() => { window.open = () => null; });
  await page.route("**/api/auth/me", route => route.fulfill({ json: owner }));
  await page.route("**/api/account/sessions", route => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/setup/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/resume")) {
      reads++;
      return route.fulfill({ json: { ready: false, storeUnavailable: true } });
    }
    if (path.endsWith("/google")) {
      signingIn = true;
      return route.fulfill({ json: { url: "https://accounts.google.com/o/oauth2/v2/auth" } });
    }
    if (path.endsWith("/status")) {
      if (!signingIn) return route.fulfill({ json: { canResume: true } });
      return route.fulfill({ json: ++polls === 1 ? {} : { email: owner.user.email } });
    }
    if (path.endsWith("/restore")) return route.fulfill({ json: { ready: true, saved: false } });
    if (path.endsWith("/infrastructure")) return route.fulfill({ json: { saved: false, bytes: 0 } });
    if (path.endsWith("/disconnect")) return route.fulfill({ status: 204 });
    return route.abort();
  });
  await launch(page, "/#verk-setup=" + "c".repeat(64));
  await expect(page.getByText(/fully quit Verk/)).toBeVisible();
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveURL(/\/t\/demo\/today$/);
  await expect(page.getByText("Signed in for this session")).toHaveCount(0);
  await page.getByRole("link", { name: /Account/ }).first().click();
  await expect(page.getByText("Until Verk quits")).toBeVisible();
  page.once("dialog", async dialog => {
    expect(dialog.message()).toContain("stop active runs");
    await dialog.accept();
  });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText(/Signed out\./)).toBeVisible();
  expect(reads).toBe(0);
  expect(polls).toBe(2);
});

for (const theme of ["light", "dark"] as const) {
  test("workspace loading shows only the current activity in " + theme + " mode", async ({page}, info) => {
    let checked!: () => void;
    let restored!: () => void;
    let opened!: () => void;
    const checking = new Promise<void>(resolve => { checked = resolve; });
    const restoring = new Promise<void>(resolve => { restored = resolve; });
    const opening = new Promise<void>(resolve => { opened = resolve; });
    await page.route("**/api/setup/status", async route => {
      await checking;
      await route.fulfill({json:{email:owner.user.email}});
    });
    await page.route("**/api/setup/restore", async route => {
      await restoring;
      await route.fulfill({json:{ready:true}});
    });
    await page.route("**/api/auth/me", async route => {
      await opening;
      await route.fulfill({json:owner});
    });
    await page.addInitScript(value => localStorage.setItem("verk.theme", value), theme);
    const compact = theme === "dark";
    if (compact) await page.setViewportSize({width:320, height:480});
    await page.emulateMedia({reducedMotion:compact ? "reduce" : "no-preference"});
    await launch(page, "/#verk-setup=" + "a".repeat(64));
    const status = page.getByRole("main").getByRole("status");
    const bar = page.locator(".verk-loading-bar");
    await expect(status).toHaveText("Checking your sign-in…");
    checked();
    await expect(status).toHaveText("Finding your workspace…");
    await expect(page.getByRole("main")).toHaveText(/^Verk\s*Finding your workspace…$/);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(bar).toHaveCSS("animation-name", compact ? "none" : "verk-loading");
    await expect(status).toBeInViewport({ratio:1});
    await checkSetup(page);
    await page.screenshot({path:info.outputPath("launch-" + theme + ".png")});
    restored();
    await expect(status).toHaveText("Opening your workspace…");
    await expect(page.locator("body")).not.toContainText(/Google Drive|PostgreSQL|S3|owner@example/);
    opened();
    await expect(page).toHaveURL(/\/t\/demo\/today$/);
  });
}

test("a saved profile opens on Google sign-in without connection fields", async ({page}) => {
  let signedIn = false;
  let restores = 0;
  await page.addInitScript(() => { window.open = () => null; });
  await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
  await page.route("**/api/setup/**", route => {
    const request = route.request();
    if (request.url().endsWith("/resume")) return route.fulfill({json:{ready:false,storeUnavailable:false}});
    if (request.url().endsWith("/google")) {
      signedIn = true;
      return route.fulfill({json:{url:"https://accounts.google.com/o/oauth2/v2/auth"}});
    }
    if (request.url().endsWith("/restore")) {
      restores++;
      expect(request.postDataJSON()).toEqual({});
      return route.fulfill({json:{ready:true,saved:true}});
    }
    expect(request.url()).toContain("/status");
    return route.fulfill({json:signedIn ? {email:owner.user.email} : {canResume:true}});
  });
  await launch(page, "/#verk-setup=" + "a".repeat(64));
  await expect(page.getByRole("button",{name:"Retry saved sign-in"})).toHaveCount(0);
  await page.getByRole("button",{name:"Continue with Google"}).click();
  await expect(page).toHaveURL(/\/t\/demo\/today$/);
  expect(restores).toBe(1);
  await expect(page.getByLabel("PostgreSQL URL")).toHaveCount(0);
});

test("failed restore supports removal and manual recovery even if saving fails", async ({page}) => {
  await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
  await page.route("**/api/setup/**", route => {
    const request = route.request();
    if (request.url().endsWith("/restore")) return request.postDataJSON().choose
      ? route.fulfill({json:{workspaces:[{id:"damaged", label:"Agency", available:false}]}})
      : route.fulfill({status:503,json:{error:"Private provider diagnostics"}});
    if (request.url().endsWith("/profile")) {
      expect(request.postDataJSON()).toEqual({action:"removeDuringSetup",id:"damaged"});
      return route.fulfill({status:204});
    }
    if (request.url().endsWith("/connect")) {
      expect(request.postDataJSON().remember).toBe(true);
      return route.fulfill({json:{ready:true,saved:true,remembered:false}});
    }
    return route.fulfill({json:{email:owner.user.email}});
  });
  await launch(page, "/#verk-setup=" + "a".repeat(64));
  await expect(page.getByRole("alert")).toContainText("Could not restore");
  await expect(page.locator("body")).not.toContainText("Private provider diagnostics");
  await expect(page.getByLabel("PostgreSQL URL")).toHaveValue("");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button",{name:"Manage saved connections"}).click();
  await page.getByRole("button",{name:"Remove saved connection for Agency"}).click();
  await expect(page.getByText("No saved workspaces.")).toBeVisible();
  await page.getByRole("button",{name:"Connect an existing workspace"}).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByLabel("PostgreSQL URL").fill("postgresql://example.test/verk");
  await page.getByLabel("S3 storage URL").fill("s3://test-files");
  await page.getByLabel("Remember my workspace across devices").check();
  await page.getByRole("button",{name:"Connect workspace"}).click();
  await expect(page.getByText(/couldn’t confirm it was saved for other devices/)).toBeVisible();
});

test("Account requires a new Google confirmation for each save, update and removal", async ({page}) => {
  const actions: unknown[] = [];
  let starts = 0;
  await page.addInitScript(() => { window.open = () => null; });
  await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
  await page.route("**/api/account/sessions", route => route.fulfill({json:{sessions:[]}}));
  await page.route("**/api/setup/**", route => {
    const req = route.request();
    if (req.url().endsWith("/infrastructure")) return route.fulfill({json:{bucket:"s3://files",bytes:0,version:"17",latency:8,saved:true}});
    if (req.url().endsWith("/google")) return route.fulfill({json:{url:"https://accounts.google.com/",attempt:String(++starts)}});
    if (req.url().endsWith("/profile")) {
      actions.push(req.postDataJSON());
      return route.fulfill({status:204});
    }
    return route.fulfill({json:{ready:true,verified:starts>0 && starts<5}});
  });
  await launch(page, "/t/demo/account#verk-setup=" + "a".repeat(64));
  const confirmation = page.waitForEvent("dialog");
  const signOut = page.getByRole("button", { name: "Sign out" }).click();
  const prompt = await confirmation;
  await prompt.dismiss();
  await signOut;
  expect(prompt.message()).toContain("stop active runs");
  await expect(page.getByRole("heading", { name: "Account & privacy" })).toBeVisible();
  page.on("dialog", dialog => dialog.accept());
  await page.getByRole("button",{name:"Save connection to Drive"}).click();
  await expect(page.getByText(/Connection saved\. Use this Google account/)).toBeVisible();
  await page.getByText("Update a changed database URL").click();
  await page.getByLabel("New PostgreSQL URL").fill("postgresql://example.test/updated");
  await page.getByRole("button",{name:"Save updated connection"}).click();
  await expect(page.getByText(/New connection saved to Drive/)).toBeVisible();
  await expect(page.getByLabel("New PostgreSQL URL")).toHaveValue("");
  await page.getByRole("button",{name:"Remove from Drive"}).click();
  await expect(page.getByText(/Saved connection removed/)).toBeVisible();
  await page.getByText("Replace S3 access keys").click();
  await page.getByLabel("New access key ID").fill("fixture-access");
  await page.getByLabel("New secret access key").fill("fixture-secret");
  await page.getByRole("button",{name:"Test and replace S3 keys"}).click();
  await expect(page.getByText(/S3 credentials updated/)).toBeVisible();
  await expect(page.getByLabel("New secret access key")).toHaveValue("");
  await page.getByRole("button",{name:"Remove from Drive"}).click();
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect.poll(() => actions.length).toBe(5);
  expect(actions).toEqual([
    {action:"save",attempt:"1"},
    {action:"save",attempt:"2",databaseUrl:"postgresql://example.test/updated"},
    {action:"remove",attempt:"3"},
    {action:"rotateStorage",attempt:"4",accessKey:"fixture-access",secretKey:"fixture-secret"},
    {action:"cancel",attempt:"5"},
  ]);
});

test("manual sign-in bypasses a saved profile without replacing it", async ({page}) => {
  let signedIn = false;
  await page.addInitScript(() => { window.open = () => null; });
  await page.route("**/api/setup/**", route => {
    if (route.request().url().endsWith("/google")) {
      signedIn = true;
      return route.fulfill({json:{url:"https://accounts.google.com/"}});
    }
    expect(route.request().url()).toContain("/status");
    return route.fulfill({json:signedIn ? {email:owner.user.email} : {saved:false}});
  });
  await launch(page, "/#verk-setup=" + "a".repeat(64));
  await page.getByRole("button",{name:"Connect an existing workspace"}).click();
  await expect(page.getByLabel("PostgreSQL URL")).toHaveValue("");
  await expect(page.getByLabel("Remember my workspace across devices")).not.toBeChecked();
});

test("disposable preview hands work off between agents without a workspace", async ({ page }) => {
  const calls: string[] = [];
  await page.route("**/api/setup/**", route => {
    calls.push(route.request().method());
    return route.fulfill({ json: { saved: false } });
  });
  await launch(page, "/#verk-setup=" + "d".repeat(64));
  const preview = page.getByRole("button", {name: /Try a sample workspace/});
  await preview.click();
  await checkSetup(page);
  const handoff = page.getByRole("button", {name: "Simulate handoff"});
  await handoff.click();
  const submit = page.getByRole("button", {name: "Simulate submission"});
  await submit.click();
  const feedback = page.getByLabel("Feedback for the next run");
  await feedback.fill("Cover 4xx responses");
  await page.getByRole("button", {name: /Orbit/}).click();
  await page.getByRole("button", {name: /Ship Notes/}).click();
  await expect(feedback).toHaveValue("Cover 4xx responses");
  await page.getByRole("button", {name: "Request changes"}).click();
  await page.getByRole("combobox", {name: "Agent"}).selectOption("Claude Code");
  await handoff.click();
  await expect(page.getByText(/Cover 4xx responses/)).toBeVisible();
  await submit.click();
  await expect(page.getByText(/Claude Code · Example report/)).toBeVisible();
  await expect(page.getByText(/Added a regression test for 4xx responses/)).toBeVisible();
  await expect(page.getByText(/no dedicated regression test/)).toHaveCount(0);
  await checkSetup(page);
  await page.getByRole("button", {name: "Accept result"}).click();
  await page.getByRole("button", {name: "Exit to setup"}).click();
  await preview.click();
  await expect(handoff).toBeVisible();
  expect(calls.every(method => method === "GET")).toBe(true);
});

test("pre-login task drafts stay in memory without native credential or agent access", async ({page})=>{
  const ticket="b".repeat(64);
  await page.route("**/api/setup/status",route=>route.fulfill({json:{ready:false}}));
  await page.addInitScript(()=>{
    Object.defineProperty(window,"__TAURI_INTERNALS__",{value:{
      transformCallback:()=>1,unregisterCallback:()=>{},metadata:{currentWindow:{label:"main"},currentWebview:{label:"main"}},
      invoke:async (command:string)=>{
        if(command.startsWith("device_")) throw Error("Unexpected native device access");
        return null;
      },
    }});
  });
  await launch(page, "/#verk-setup="+ticket);
  const open=page.getByRole("button",{name:/Plan a temporary task/});
  await expect(open).toBeVisible();
  await open.click();
  await page.getByLabel("Product",{exact:true}).fill("Payments");
  await page.getByLabel("Task title").fill("Retry webhook");
  await page.getByLabel("Decisions").fill("Use idempotency keys");
  await page.getByRole("button",{name:"Save task"}).click();
  await expect(page.getByText(/Kept in this window/)).toBeVisible();
  await checkSetup(page);
  await page.getByRole("button",{name:"Connect a workspace"}).click();
  await open.click();
  await expect(page.getByLabel("Decisions")).toHaveValue("Use idempotency keys");
  await expect(page.getByRole("button",{name:"Run on this device"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Run history"})).toHaveCount(0);
});

test("cancelled sign-in discards its attempt without opening a workspace", async ({ page }) => {
  const changes: unknown[] = [];
  await page.addInitScript(() => { window.open = () => null; });
  await page.route("**/api/setup/**", route => {
    const req = route.request();
    if (req.url().endsWith("/google")) return route.fulfill({json:{url:"https://accounts.google.com/",attempt:"pending"}});
    if (req.url().endsWith("/status")) return route.fulfill({json:{ready:false}});
    changes.push(req.postDataJSON());
    return route.fulfill({status:204});
  });
  await launch(page, "/#verk-setup=" + "c".repeat(64));
  await page.getByRole("button", {name:"Continue with Google"}).click();
  await page.getByRole("button", {name:"Cancel sign-in"}).click();
  await expect(page.getByRole("button", {name:"Continue with Google"})).toBeVisible();
  await expect.poll(() => changes).toEqual([{action:"cancel",attempt:"pending"}]);
});

test("recovery export passes only a freshly verified attempt to native code", async ({ page }) => {
  let started = false;
  const exports: unknown[] = [];
  await page.exposeFunction("recordExport", (args: unknown) => exports.push(args));
  await page.addInitScript(() => {
    const hooks = window as unknown as {recordExport:(args:unknown)=>Promise<number>};
    Object.defineProperty(window,"__TAURI_INTERNALS__",{value:{
      transformCallback:()=>1,unregisterCallback:()=>{},metadata:{currentWindow:{label:"main"},currentWebview:{label:"main"}},
      invoke:async (command:string,args:unknown)=>{
        if(command==="export_recovery_key"){ await hooks.recordExport(args); return true; }
        return null;
      },
    }});
  });
  await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
  await page.route("**/api/account/sessions", route => route.fulfill({json:{sessions:[]}}));
  await page.route("**/api/setup/**", route => {
    const req = route.request();
    if (req.url().endsWith("/infrastructure")) return route.fulfill({json:{bucket:"s3://files",bytes:0,version:"17",latency:8}});
    if (req.url().endsWith("/google")) {
      started = true;
      return route.fulfill({json:{url:"https://accounts.google.com/",attempt:"verified-export"}});
    }
    return route.fulfill({json:{ready:true,verified:started}});
  });
  await launch(page, "/t/demo/account#verk-setup=" + "e".repeat(64));
  page.on("dialog", dialog => dialog.accept());
  expect(exports).toHaveLength(0);
  await page.getByRole("button",{name:"Export recovery key"}).click();
  await expect(page.getByText(/Recovery key exported/)).toBeVisible();
  expect(exports).toEqual([{attempt:"verified-export"}]);
});

test("offline file recovery requires explicit consent before repairing Drive", async ({page}) => {
  let connections = 0;
  await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
  await page.route("**/api/setup/**", route => {
    const req = route.request();
    if (req.url().endsWith("/restore")) return route.fulfill({json:{email:owner.user.email}});
    if (req.url().endsWith("/connect")) {
      connections++;
      expect(req.postDataJSON()).toMatchObject({
        recoveryKey:"a".repeat(64), remember:true, restoreDriveKey:true,
      });
      return route.fulfill({json:{ready:true,remembered:true}});
    }
    return route.fulfill({json:{email:owner.user.email}});
  });
  await launch(page, "/#verk-setup=" + "a".repeat(64));
  await page.getByLabel("PostgreSQL URL").fill("postgresql://example.test/verk");
  await page.getByLabel("S3 storage URL").fill("s3://test-files");
  await page.getByText("Recover with an offline key").click();
  const file = page.getByLabel("Open an exported key file");
  await file.setInputFiles({name:"bad.txt",mimeType:"text/plain",buffer:Buffer.from("wrong")});
  await expect(page.getByRole("alert")).toContainText("original text file");
  await file.setInputFiles({name:"key.txt",mimeType:"text/plain",buffer:Buffer.from("a".repeat(64)+"\n")});
  await expect(page.getByLabel("Recovery key",{exact:true})).toHaveValue("a".repeat(64));
  await expect(page.getByText(/Recovery key loaded/)).toBeVisible();
  const consent = page.getByLabel(/Save the verified recovery key/);
  await expect(consent).toHaveCount(0);
  await page.getByLabel("Remember my workspace across devices").check();
  await expect(consent).not.toBeChecked();
  await page.getByRole("button",{name:"Connect workspace"}).click();
  expect(connections).toBe(0);
  await consent.check();
  await page.getByRole("button",{name:"Connect workspace"}).click();
  await expect(page).toHaveURL(/\/t\/demo\/today$/);
  expect(connections).toBe(1);
});

test("restore lists new native backups without reopening the form", async ({page}) => {
  const archive = "verk-desktop-1798613142035.verkbackup";
  const older = "verk-desktop-1798613042035.verkbackup";
  let removed = false;
  let created = false;
  let fail = false;
  const actions: string[] = [];
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.exposeFunction("fixtureBackup", async () => {
    await pending;
    created = true;
    return {path: "/private/" + archive};
  });
  await page.addInitScript(() => {
    const hooks = window as unknown as {fixtureBackup:()=>Promise<{path:string}>};
    Object.defineProperty(window, "__TAURI_INTERNALS__", {value:{
      transformCallback:()=>1, unregisterCallback:()=>{}, metadata:{currentWindow:{label:"main"},currentWebview:{label:"main"}},
      invoke:async (command:string)=>command === "trigger_local_backup" ? hooks.fixtureBackup() : null,
    }});
  });
  await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
  await page.route("**/api/account/sessions", route => route.fulfill({json:{sessions:[]}}));
  await page.route("**/api/setup/**", route => {
    const req = route.request();
    if (req.url().endsWith("/infrastructure")) return route.fulfill({json:{bucket:"s3://original",bytes:663,files:1,version:"17",latency:8}});
    if (req.url().endsWith("/transfer")) {
      if (req.method() !== "GET") actions.push(req.method());
      if (fail) return route.fulfill({status:503,json:{error:"Unavailable"}});
      return route.fulfill({json:{archives:created ? (removed ? [older] : [older, archive]) : [],transfer:null}});
    }
    return route.fulfill({json:{ready:true}});
  });
  await launch(page, "/t/demo/account#verk-setup=" + "e".repeat(64));
  await expect(page.getByText("1 file · 663 bytes")).toBeVisible();
  await page.getByRole("button",{name:"Move or restore…"}).click();
  await page.getByLabel("What would you like to move?").selectOption("restore");
  await expect(page.getByText(/No compatible backups found/)).toBeVisible();
  const copy = page.getByRole("button",{name:"Verify with Google and copy"});
  const create = page.getByRole("button",{name:"Create backup"});
  const refresh = page.getByRole("button",{name:"Refresh backups"});
  const select = page.getByLabel("Local encrypted backup");
  await expect(copy).toBeDisabled();
  await create.click();
  await expect(create).toBeDisabled();
  await expect(copy).toBeDisabled();
  finish();
  await expect(page.getByText(/Saved to .*verk-desktop-1798613142035/)).toBeVisible();
  await expect(select).toBeEnabled();
  await expect(select).toHaveValue("");
  await expect(select.locator("option").nth(1)).toContainText("Manual · " + archive);
  await expect(copy).toBeDisabled();
  await select.selectOption(archive);
  fail = true;
  await refresh.click();
  await expect(page.getByText(/Could not load backups/)).toBeVisible();
  await expect(copy).toBeDisabled();
  fail = false;
  await refresh.click();
  await expect(copy).toBeEnabled();
  await expect(select).toHaveValue(archive);
  await checkSetup(page);
  removed = true;
  await refresh.click();
  await expect(select).toHaveValue("");
  await expect(copy).toBeDisabled();
  expect(actions).toEqual([]);
});

for (const mode of ["database", "files", "both", "restore"]) {
  test("workspace transfer review and consent · " + mode, async ({page}) => {
    let verified = false;
    let phase = "";
    await page.addInitScript(() => { window.open = () => null; });
    await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
    await page.route("**/api/account/sessions", route => route.fulfill({json:{sessions:[]}}));
    await page.route("**/api/setup/**", route => {
      const req = route.request();
      if (req.url().endsWith("/infrastructure")) return route.fulfill({json:{bucket:"s3://original",bytes:200,files:1,databaseBytes:4000,version:"17",latency:8}});
      if (req.url().endsWith("/google")) {
        verified = true;
        return route.fulfill({json:{url:"https://accounts.google.com/",attempt:"fresh"}});
      }
      if (req.url().endsWith("/transfer")) {
        expect(req.headers()["x-verk-setup"]).toBe("a".repeat(64));
        if (req.method() === "POST") {
          const input = req.postDataJSON();
          if (input.action === "start") {
            expect(input.attempt).toBe("fresh");
            expect(input.plan.remember).toBe(mode === "both");
            expect(input.plan.databaseUrl).toBe(mode === "files" ? undefined : "postgresql://example.test/db");
            expect(input.plan.storage?.bucket).toBe(mode === "database" ? undefined : "target");
            expect(input.plan.archive).toBe(mode === "restore" ? "verk-old.verkbackup" : undefined);
            phase = "review";
          } else {
            expect(input.id).toBe("transfer-id");
            expect(phase).toBe("review");
            phase = input.action === "cancel" ? "failed" : "complete";
          }
        }
        return route.fulfill({json:{archives:["verk-old.verkbackup"],transfer:phase ? {id:"transfer-id",phase,remembered:mode==="both"?true:null,done:0,total:0}:null}});
      }
      return route.fulfill({json:{ready:true,verified}});
    });
    await launch(page, "/t/demo/account#verk-setup=" + "a".repeat(64));
    await page.getByRole("button",{name:"Move or restore…"}).click();
    await page.getByLabel("What would you like to move?").selectOption(mode);
    if (mode === "restore") await page.getByLabel("Local encrypted backup").selectOption("verk-old.verkbackup");
    if (mode !== "files") await page.getByLabel("Destination PostgreSQL URL").fill("postgresql://example.test/db");
    if (mode !== "database") {
      await page.getByLabel("Bucket name", {exact:true}).fill("s3://target");
      await page.getByLabel("Region",{exact:true}).fill("auto");
      await page.getByLabel("S3 endpoint").fill("https://example.test");
      await page.getByLabel("Destination access key ID").fill("fake-access");
      await page.getByLabel("Destination secret access key").fill("fake-secret");
    }
    const remember = page.getByLabel("Update my saved Google Drive connection");
    await expect(remember).not.toBeChecked();
    if (mode === "both") await remember.check();
    await page.getByRole("button",{name:"Verify with Google and copy"}).click();
    await expect(page.getByText("Verified and ready to switch")).toBeVisible();
    expect(await page.evaluate(() => JSON.stringify([localStorage,sessionStorage]))).not.toContain("fake-secret");
    await page.getByRole("button",{name:mode === "restore" ? "Cancel transfer" : "Activate destination"}).click();
    await expect(page.getByText(mode === "restore" ? "Transfer stopped" : "Transfer complete")).toBeVisible();
  });
}

test("start fresh skips restore, preserves other profiles and requires an empty database", async ({page}) => {
  let google = false;
  let calls = 0;
  await page.addInitScript(() => {window.open = () => null;});
  await page.route("**/api/setup/**", route => {
    const req = route.request();
    if (req.url().endsWith("/google")) {
      google = true;
      return route.fulfill({json:{url:"https://accounts.google.com/"}});
    }
    if (req.url().endsWith("/connect")) {
      ++calls;
      expect(req.postDataJSON()).toMatchObject({mode:"create", label:"Agency", remember:true});
      if (calls === 1) return route.fulfill({status:400,json:{error:"This database already has a workspace."}});
      return route.fulfill({json:{authorizeStorage:true}});
    }
    expect(req.url()).toContain("/status");
    return route.fulfill({json:google ? {email:owner.user.email} : {}});
  });
  await launch(page, "/#verk-setup=" + "a".repeat(64));
  await page.getByRole("button",{name:"Create a new workspace"}).click();
  await expect(page.getByText(/Recover with an offline key/)).toHaveCount(0);
  await page.getByLabel("Remember my workspace across devices").check();
  await page.getByLabel("Saved workspace name").fill("Agency");
  await page.getByLabel("PostgreSQL URL").fill("postgresql://example.test/taken");
  await page.getByLabel("S3 storage URL").fill("s3://files");
  await page.getByRole("button",{name:"Continue to storage"}).click();
  await expect(page.getByRole("alert")).toContainText("already has a workspace");
  await page.getByLabel("PostgreSQL URL").fill("postgresql://example.test/new");
  await page.getByRole("button",{name:"Continue to storage"}).click();
  await expect(page.getByLabel("Endpoint")).toBeVisible();
  expect(calls).toBe(2);
});

test("chooser removes only the selected entry and opens another without credentials", async ({page}) => {
  await page.setViewportSize({width:360,height:600});
  await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
  await page.route("**/api/setup/**", route => {
    const req = route.request();
    if (req.url().endsWith("/profile")) {
      expect(req.postDataJSON()).toEqual({action:"removeDuringSetup",id:"first"});
      return route.fulfill({status:204});
    }
    if (req.url().endsWith("/restore")) {
      if (!req.postDataJSON().id) return route.fulfill({json:{workspaces:[
        {id:"first",label:"Agency",available:true}, {id:"second",label:"Personal",available:true},
      ]}});
      expect(req.postDataJSON()).toEqual({id:"second"});
      return route.fulfill({json:{ready:true}});
    }
    return route.fulfill({json:{email:owner.user.email}});
  });
  await launch(page, "/#verk-setup=" + "a".repeat(64));
  await expect(page.getByRole("heading",{name:"Choose a workspace"})).toBeVisible();
  await checkSetup(page);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button",{name:"Remove saved connection for Agency"}).click();
  await expect(page.getByText("Agency")).toHaveCount(0);
  await page.getByRole("button",{name:/^Personal/}).click();
  await expect(page).toHaveURL(/\/t\/demo\/today$/);
});

for (const action of ["reset", "delete"] as const) {
  test(action + " waits for owner verification and exact typed confirmation", async ({page}) => {
    let verifying = false;
    let requests = 0;
    const phrase = action.toUpperCase() + " installation1";
    await page.addInitScript(() => {window.open = () => null;});
    await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
    await page.route("**/api/setup/**", route => {
      const req = route.request();
      if (req.url().endsWith("/infrastructure")) return route.fulfill({json:{installationId:"installation1",bytes:0}});
      if (req.url().endsWith("/google")) {
        expect(req.postDataJSON()).toEqual({purpose:action});
        verifying = true;
        return route.fulfill({json:{url:"https://accounts.google.com/",attempt:"verify-me"}});
      }
      if (req.url().endsWith("/verify-owner")) {
        expect(req.postDataJSON()).toEqual({attempt:"verify-me", action});
        return route.fulfill({json:{verified:verifying}});
      }
      if (req.url().endsWith("/workspace")) {
        requests++;
        expect(req.postDataJSON()).toEqual({action,attempt:"verify-me",confirmation:phrase});
        return route.fulfill({json:{backup:"safe.verkbackup"}});
      }
      return route.fulfill({json:{ready:true}});
    });
    await launch(page, "/t/demo/account#verk-setup=" + "a".repeat(64));
    await page.getByText("Reset or delete this workspace").click();
    await page.getByRole("button",{name:action === "reset" ? "Reset workspace" : "Delete workspace",exact:true}).click();
    await expect(page.getByLabel(/Type .* to confirm/)).toHaveCount(0);
    await page.getByRole("button",{name:"Verify owner with Google"}).click();
    const field = page.getByLabel(/Type .* to confirm/);
    await field.fill("wrong");
    const apply = page.getByRole("button",{name:/^Back up and/});
    await expect(apply).toBeDisabled();
    await field.fill(phrase);
    expect(requests).toBe(0);
    await apply.click();
    await expect(page.getByText(/safe\.verkbackup/)).toBeVisible();
    expect(requests).toBe(1);
  });
}

for (const action of ["reset", "delete"] as const) {
  test("a completed " + action + " shows backup guidance after desktop restart", async ({page}) => {
    await page.route("**/api/setup/status", route =>
      route.fulfill({json:{next:action + "-complete"}}));
    await launch(page, "/#verk-setup=" + "a".repeat(64));
    const message = page.getByRole("status").filter({hasText:"verified backup"});
    await expect(message).toContainText(action === "reset" ? "Workspace reset." : "Workspace deleted.");
    await expect(page.getByRole("button",{name:"Create a new workspace"})).toBeVisible();
    await checkSetup(page);
  });
}

for (const next of ["choose", "create"] as const) {
  test("Account returns to the requested " + next + " flow without sharing a session", async ({page}) => {
    let signedOut = false;
    let verified = false;
    await page.addInitScript(() => { window.open = () => null; });
    await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
    await page.route("**/api/setup/**", route => {
      const req = route.request();
      if (req.url().includes("/disconnect")) {
        expect(req.url()).toContain("/disconnect?next=" + next);
        signedOut = true;
        return route.fulfill({status:204});
      }
      if (req.url().endsWith("/google")) {
        verified = true;
        return route.fulfill({json:{url:"https://accounts.google.com/"}});
      }
      if (req.url().endsWith("/restore")) {
        expect(next).toBe("choose");
        expect(req.postDataJSON()).toEqual({choose:true});
        return route.fulfill({json:{workspaces:[{id:"one",label:"Only saved workspace",available:true}]}});
      }
      return route.fulfill({json:signedOut ? {next,email:verified ? owner.user.email : undefined} : {ready:true}});
    });
    await launch(page, "/t/demo/account#verk-setup=" + "a".repeat(64));
    const leave = page.getByRole("button",{name:next === "choose" ? "Switch workspace…" : "Create a new workspace…"});
    page.once("dialog", dialog => dialog.dismiss());
    await leave.click();
    expect(signedOut).toBe(false);
    page.once("dialog", dialog => dialog.accept());
    await leave.click();
    await expect(page.getByText(/Signed out\./)).toBeVisible();
    await launch(page, "/#verk-setup=" + "b".repeat(64));
    await expect(page.getByRole("heading",{name:next === "choose" ? "Switch workspace" : "Start fresh"})).toBeVisible();
    expect(verified).toBe(false);
    await page.getByRole("button",{name:"Continue with Google"}).click();
    await expect(page.getByRole("heading",{name:next === "choose" ? "Choose a workspace" : "Create a new workspace"})).toBeVisible();
  });
}

for (const cleanup of ["pending", "deleted"] as const) {
  test("restoring a workspace reports " + cleanup + " cleanup and the safe next step", async ({page}) => {
    await page.route("**/api/setup/**", route => {
      if (route.request().url().endsWith("/restore")) return route.fulfill({json:{cleanup}});
      return route.fulfill({json:{email:"owner@example.test"}});
    });
    await launch(page, "/#verk-setup=" + "a".repeat(64));
    const notice = page.getByRole("status").filter({hasText:"verified backup"});
    await expect(notice).toContainText(cleanup === "deleted" ? "deletion completed" : "Reconnect to the original workspace");
    await expect(page.getByRole("heading", {name: cleanup === "deleted" ? "Create a new workspace" : "Connect an existing workspace"})).toBeVisible();
    await expect(page.getByText(/Could not restore/)).toHaveCount(0);
    await checkSetup(page);
  });
}

for (const outcome of ["wrong account", "expired", "replaced"] as const) {
  test("delete blocks " + outcome + " owner verification despite a general sign-in", async ({page}) => {
    await page.addInitScript(() => { window.open = () => null; });
    let checked = 0;
    let submitted = false;
    await page.route("**/api/auth/me", route => route.fulfill({json:owner}));
    await page.route("**/api/setup/**", route => {
      const req = route.request();
      if (req.url().endsWith("/infrastructure")) return route.fulfill({json:{installationId:"installation1",bytes:0}});
      if (req.url().endsWith("/google")) return route.fulfill({json:{url:"https://accounts.google.com/",attempt:"active"}});
      if (req.url().endsWith("/verify-owner")) {
        expect(req.postDataJSON()).toEqual({attempt:"active", action:"delete"});
        if (outcome === "replaced" && ++checked === 1) return route.fulfill({json:{verified:true}});
        return route.fulfill({json:outcome === "wrong account" ? {ownerMismatch:true} : {failed:true}});
      }
      if (req.url().endsWith("/workspace")) submitted = true;
      return route.fulfill({json:{ready:true,verified:true}});
    });
    await launch(page, "/t/demo/account#verk-setup=" + "a".repeat(64));
    await page.getByText("Reset or delete this workspace").click();
    await page.getByRole("button",{name:"Delete workspace",exact:true}).click();
    await page.getByRole("button",{name:"Verify owner with Google"}).click();
    const input = page.getByLabel(/Type .* to confirm/);
    if (outcome === "replaced") {
      await input.fill("DELETE installation1");
      await page.getByRole("button",{name:/^Back up and/}).click();
    }
    await expect(page.getByText(outcome === "wrong account" ? /doesn’t own this workspace/ : /Verification failed or expired/)).toBeVisible();
    await expect(input).toHaveCount(0);
    expect(submitted).toBe(false);
  });
}
