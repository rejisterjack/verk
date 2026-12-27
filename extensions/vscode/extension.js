const SECRET_KEY = "verk.apiKey";
const SERVER_KEY = "verk.credentialServer";

// A repository's workspace settings must never choose where to send a personal API key.
function userSetting(config, name) {
  return String(config.inspect(name)?.globalValue ?? "");
}

async function remember(context, base, key) {
  // Invalidate the previous binding before replacing either half of the pair.
  await context.secrets.delete(SERVER_KEY);
  await context.secrets.store(SECRET_KEY, key);
  await context.secrets.store(SERVER_KEY, base);
}

function normalizeBaseUrl(value) {
  const url = new URL(String(value).trim());
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Verk URL must use HTTPS, except for an explicit loopback address.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Verk URL must not contain credentials, query parameters, or a fragment.");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

function createExtension(vscode) {
  async function signIn(context) {
    const baseInput = await vscode.window.showInputBox({
      prompt: "Verk URL",
      value: "http://127.0.0.1:23817",
    });
    if (!baseInput) return false;
    let base;
    try {
      base = normalizeBaseUrl(baseInput);
    } catch (error) {
      vscode.window.showErrorMessage(error.message);
      return false;
    }
    const teamId = await vscode.window.showInputBox({ prompt: "Team id" });
    const key = await vscode.window.showInputBox({ prompt: "API key", password: true });
    if (!teamId || !key) return false;

    try {
      const response = await fetch(`${base}/api/auth/me`, {
        redirect: "error",
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!response.ok) {
        vscode.window.showErrorMessage(`Verk rejected these credentials (${response.status}).`);
        return false;
      }
    } catch {
      vscode.window.showErrorMessage("Verk could not be reached at that URL.");
      return false;
    }

    const config = vscode.workspace.getConfiguration("verk");
    await config.update("baseUrl", base, true);
    await config.update("teamId", teamId, true);
    await remember(context, base, key);
    await config.update("apiKey", undefined, true);
    vscode.window.showInformationMessage("Verk is signed in on this machine.");
    return true;
  }

  async function migrateLegacySecret(context) {
    const config = vscode.workspace.getConfiguration("verk");
    const legacy = userSetting(config, "apiKey");
    const existing = await context.secrets.get(SECRET_KEY);
    if (!existing && !legacy) return;
    if (!(await context.secrets.get(SERVER_KEY))) {
      const origin = userSetting(config, "baseUrl");
      if (!origin) return;
      try {
        await remember(context, normalizeBaseUrl(origin), existing || legacy);
      } catch {
        vscode.window.showErrorMessage("Verk could not migrate this credential. Sign in again.");
        return;
      }
    }
    if (legacy && await context.secrets.get(SECRET_KEY)) {
      await config.update("apiKey", undefined, true);
    }
  }

  async function binding(context) {
    const config = vscode.workspace.getConfiguration("verk");
    const teamId = userSetting(config, "teamId");
    const apiKey = await context.secrets.get(SECRET_KEY);
    const server = await context.secrets.get(SERVER_KEY);
    if (!teamId || !apiKey || !server) return null;
    try {
      const base = normalizeBaseUrl(userSetting(config, "baseUrl"));
      return base === server ? { base, teamId, apiKey } : null;
    } catch {
      return null;
    }
  }

  async function createIssue(context) {
    let credentials = await binding(context);
    if (!credentials) {
      if (!(await signIn(context))) return;
      credentials = await binding(context);
      if (!credentials) return;
    }
    const { base, teamId, apiKey } = credentials;
    const title = await vscode.window.showInputBox({ prompt: "Issue title" });
    if (!title) return;

    try {
      const response = await fetch(`${base}/api/teams/${encodeURIComponent(teamId)}/issues`, {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title }),
      });
      if (!response.ok) {
        if (response.status === 401) {
          if (await context.secrets.get(SECRET_KEY) === apiKey) {
            await context.secrets.delete(SECRET_KEY);
            await context.secrets.delete(SERVER_KEY);
          }
          vscode.window.showErrorMessage("Verk no longer accepts this key. Sign in again.");
          return;
        }
        vscode.window.showErrorMessage(`Verk could not create the issue (${response.status}).`);
        return;
      }
      const payload = await response.json();
      const issue = payload.issue;
      if (!issue?.id || (issue.teamId && issue.teamId !== teamId)) {
        throw new Error("Verk returned an invalid issue response.");
      }
      const route = "/t/" + encodeURIComponent(teamId) + "/issues?issue=" + encodeURIComponent(issue.id);
      await vscode.env.openExternal(vscode.Uri.parse(`${base}${route}`));
    } catch {
      vscode.window.showErrorMessage("Verk could not create or open the requested issue.");
    }
  }

  async function activate(context) {
    await migrateLegacySecret(context);
    context.subscriptions.push(
      vscode.commands.registerCommand("verk.signIn", () => signIn(context)),
      vscode.commands.registerCommand("verk.createIssue", () => createIssue(context)),
    );
  }

  return { activate, signIn, createIssue, migrateLegacySecret };
}

function activate(context) {
  return createExtension(require("vscode")).activate(context);
}

module.exports = { activate, createExtension, normalizeBaseUrl, SECRET_KEY };
