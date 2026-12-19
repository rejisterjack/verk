import { createHash, randomBytes } from "node:crypto";

import { expect, test } from "@playwright/test";

import { E2E_TEAM_NAME, signIn } from "./helpers/auth";

/**
 * Connecting an MCP host the way a person does: give it the server URL, let it
 * register itself, sign in on the consent screen, and use the token it gets —
 * then refresh it and revoke it. No key is created and no admin is involved.
 */

const CLIENT_NAME = "E2E OAuth client";
/** A loopback redirect nothing listens on: the spec answers it itself. */
const REDIRECT_URI = "http://127.0.0.1:47831/callback";

/** RFC 7636: the verifier the host keeps, and the challenge it sends. */
function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  return { verifier, challenge };
}

/** One legacy JSON-RPC call, the way scripts/mcp-smoke.ts sends them. */
async function mcp(base: string, token: string, path = "/api/mcp") {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  const text = await response.text();
  const data = text.trim().startsWith("{")
    ? text
    : (text.split("\n").find((line) => line.startsWith("data:")) ?? "data:{}").slice(5);
  const json = JSON.parse(data) as { result?: { tools?: { name: string }[] } };

  return {
    status: response.status,
    names: (json.result?.tools ?? []).map((tool) => tool.name),
  };
}

test("an MCP host connects with the URL alone, then refreshes and revokes", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(150_000);
  const base = baseURL ?? "http://localhost:23817";

  // 1. The host registers itself, with the payload a desktop MCP client sends.
  const registered = await page.request.post(`${base}/api/oauth/register`, {
    data: {
      client_name: CLIENT_NAME,
      redirect_uris: [REDIRECT_URI],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
  });

  expect(registered.status()).toBe(201);
  const client = (await registered.json()) as { client_id: string };

  // 2. … and sends the person to the consent screen.
  const { verifier, challenge } = pkce();
  const authorize = new URL("/oauth/authorize", base);

  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: REDIRECT_URI,
    scope: "read write",
    state: "e2e-state",
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();

  await signIn(page);
  await page.route(`${REDIRECT_URI}**`, (route) =>
    route.fulfill({ status: 200, body: "callback" }),
  );
  await page.goto(authorize.toString());

  // The person sees who is asking, that nobody reviewed it, and chooses the
  // team and the access.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    `Authorize ${CLIENT_NAME}`,
  );
  await expect(page.getByText(/registered itself/)).toBeVisible();
  const teams = await page.locator("#authorize-team option").allTextContents();

  expect(teams).toContain(E2E_TEAM_NAME);
  await expect(page.getByLabel("Read and write")).toBeVisible();
  await expect(page.getByLabel("Read only")).toBeVisible();

  // 3. Allow: the code goes back to the host, with the state it sent.
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await page.waitForURL((url) => url.href.startsWith(REDIRECT_URI));
  const callback = new URL(page.url());
  const code = callback.searchParams.get("code");

  expect(callback.searchParams.get("state")).toBe("e2e-state");
  expect(code).toMatch(/^verk_code_/);

  // 4. The host exchanges it, once.
  const exchange = () =>
    page.request.post(`${base}/api/oauth/token`, {
      form: {
        grant_type: "authorization_code",
        client_id: client.client_id,
        code: code ?? "",
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
      },
    });
  const exchanged = await exchange();

  expect(exchanged.status()).toBe(200);
  const token = (await exchanged.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    scope: string;
  };

  expect(token.scope).toBe("write");
  expect(token.expires_in).toBe(604_800);
  expect(token.refresh_token).toMatch(/^vkr_/);
  expect((await exchange()).status()).toBe(400);

  // 5. … and the token works on the MCP server as the person. The read-only
  // endpoint takes it too, without the write tools.
  const full = await mcp(base, token.access_token);

  expect(full.status).toBe(200);
  expect(full.names).toContain("create_issue");
  const readOnly = await mcp(base, token.access_token, "/api/mcp/readonly");

  expect(readOnly.status).toBe(200);
  expect(readOnly.names).toContain("list_issues");
  expect(readOnly.names).not.toContain("create_issue");

  // 6. Refresh narrows the grant to read and rotates both credentials.
  const refreshed = await page.request.post(`${base}/api/oauth/token`, {
    form: {
      grant_type: "refresh_token",
      client_id: client.client_id,
      refresh_token: token.refresh_token,
      scope: "read",
    },
  });

  expect(refreshed.status()).toBe(200);
  const next = (await refreshed.json()) as {
    access_token: string;
    refresh_token: string;
    scope: string;
  };

  expect(next.scope).toBe("read");
  expect(next.access_token).not.toBe(token.access_token);
  expect((await mcp(base, token.access_token)).status).toBe(401);
  expect((await mcp(base, next.access_token)).status).toBe(200);

  // 7. The person sees the connection and ends it.
  await page.goto("/account#connected-apps");
  await expect(
    page.getByRole("heading", { name: "Connected apps" }),
  ).toBeVisible();

  const rows = page.getByText(CLIENT_NAME, { exact: true });

  // The list loads from /api/account/connected-apps after the page renders.
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();

  expect(before).toBeGreaterThan(0);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Revoke", exact: true }).first().click();
  await expect(rows).toHaveCount(before - 1);
  expect((await mcp(base, next.access_token)).status).toBe(401);

  const dead = await page.request.post(`${base}/api/oauth/token`, {
    form: {
      grant_type: "refresh_token",
      client_id: client.client_id,
      refresh_token: next.refresh_token,
    },
  });

  expect(dead.status()).toBe(400);
});