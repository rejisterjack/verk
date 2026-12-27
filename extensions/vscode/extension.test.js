const assert = require("node:assert/strict");
const test = require("node:test");
const { createExtension, normalizeBaseUrl, SECRET_KEY } = require("./extension");

function harness(initial = {}) {
  const values = { ...initial };
  const secrets = new Map();
  const messages = [];
  const opened = [];
  const vscode = {
    window: {
      showInputBox: async () => undefined,
      showErrorMessage: (message) => messages.push(message),
      showInformationMessage: (message) => messages.push(message),
    },
    workspace: {
      getConfiguration: () => ({
        inspect: (key) => ({ globalValue: values[key] }),
        update: async (key, value) => {
          if (value === undefined) delete values[key]; else values[key] = value;
        },
      }),
    },
    commands: { registerCommand: () => ({ dispose() {} }) },
    env: { openExternal: async (uri) => opened.push(uri.value) },
    Uri: { parse: (value) => ({ value }) },
  };
  const context = {
    secrets: {
      get: async (key) => secrets.get(key),
      delete: async (key) => secrets.delete(key),
      store: async (key, value) => secrets.set(key, value),
    },
    subscriptions: [],
  };
  return { vscode, context, values, secrets, messages, opened };
}

test("base URL requires HTTPS except loopback", () => {
  assert.equal(normalizeBaseUrl("http://127.0.0.1:23817/"), "http://127.0.0.1:23817");
  assert.equal(normalizeBaseUrl("https://verk.example/"), "https://verk.example");
  assert.throws(() => normalizeBaseUrl("http://verk.example"), /HTTPS/);
  assert.throws(() => normalizeBaseUrl("https://user:pass@verk.example"), /credentials/);
});

test("legacy plaintext key migrates to SecretStorage", async () => {
  const h = harness({ baseUrl: "https://verk.example", apiKey: "legacy-secret" });
  await createExtension(h.vscode).migrateLegacySecret(h.context);
  assert.equal(h.secrets.get(SECRET_KEY), "legacy-secret");
  assert.equal(h.values.apiKey, undefined);
});

test("create issue unwraps the response and opens only the configured origin", async () => {
  const h = harness({ baseUrl: "https://verk.example", teamId: "team/id" });
  h.secrets.set(SECRET_KEY, "secret");
  await createExtension(h.vscode).migrateLegacySecret(h.context);
  h.vscode.window.showInputBox = async () => "Created from VS Code";
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    assert.equal(url, "https://verk.example/api/teams/team%2Fid/issues");
    assert.equal(init.headers.Authorization, "Bearer secret");
    return { ok: true, json: async () => ({ issue: { id: "i1", identifier: "ENG-42" } }) };
  };
  try {
    await createExtension(h.vscode).createIssue(h.context);
  } finally {
    global.fetch = originalFetch;
  }
  assert.deepEqual(h.opened, ["https://verk.example/t/team%2Fid/issues?issue=i1"]);
});

test("workspace overrides cannot redirect a key and a revoked key is forgotten", async () => {
  const h = harness({ baseUrl: "https://verk.example", teamId: "team", apiKey: "legacy-secret" });
  const extension = createExtension(h.vscode);
  await extension.migrateLegacySecret(h.context);
  h.values.apiKey = "stale-secret";
  await extension.migrateLegacySecret(h.context);
  assert.equal(h.values.apiKey, undefined);
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push([url, init.headers.Authorization, init.redirect]);
    return { ok: false, status: 401 };
  };
  try {
    h.vscode.window.showInputBox = async ({prompt}) => prompt === "Issue title" ? "Test" : undefined;
    h.values.baseUrl = "https://other.example";
    await extension.createIssue(h.context);
    assert.deepEqual(calls, []);
    h.values.baseUrl = "https://verk.example";
    await extension.createIssue(h.context);
    await extension.createIssue(h.context);
    assert.deepEqual(calls, [["https://verk.example/api/teams/team/issues", "Bearer legacy-secret", "error"]]);
    assert.equal(h.secrets.has(SECRET_KEY), false);
    assert.deepEqual(h.opened, []);
    assert.match(h.messages.at(-1), /Sign in again/);
  } finally {
    global.fetch = original;
  }
});
