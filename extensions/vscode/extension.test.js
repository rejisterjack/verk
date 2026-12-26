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
        get: (key) => values[key],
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
  const h = harness({ apiKey: "legacy-secret" });
  await createExtension(h.vscode).migrateLegacySecret(h.context);
  assert.equal(h.secrets.get(SECRET_KEY), "legacy-secret");
  assert.equal(h.values.apiKey, undefined);
});

test("create issue unwraps the response and opens only the configured origin", async () => {
  const h = harness({ baseUrl: "https://verk.example", teamId: "team/id" });
  h.secrets.set(SECRET_KEY, "secret");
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
  assert.deepEqual(h.opened, ["https://verk.example/resolve/issue/ENG-42"]);
});
