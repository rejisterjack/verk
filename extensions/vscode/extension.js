const SECRET_KEY = "verk.apiKey";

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
    await context.secrets.store(SECRET_KEY, key);
    await config.update("apiKey", undefined, true);
    vscode.window.showInformationMessage("Verk is signed in on this machine.");
    return true;
  }

  async function migrateLegacySecret(context) {
    const config = vscode.workspace.getConfiguration("verk");
    const legacy = String(config.get("apiKey") || "");
    if (legacy && !(await context.secrets.get(SECRET_KEY))) {
      await context.secrets.store(SECRET_KEY, legacy);
      await config.update("apiKey", undefined, true);
    }
  }

  async function createIssue(context) {
    const config = vscode.workspace.getConfiguration("verk");
    let base = String(config.get("baseUrl") || "");
    let teamId = String(config.get("teamId") || "");
    let apiKey = String((await context.secrets.get(SECRET_KEY)) || "");

    if (!base || !teamId || !apiKey) {
      if (!(await signIn(context))) return;
      const refreshed = vscode.workspace.getConfiguration("verk");
      base = String(refreshed.get("baseUrl") || "");
      teamId = String(refreshed.get("teamId") || "");
      apiKey = String((await context.secrets.get(SECRET_KEY)) || "");
    }
    const title = await vscode.window.showInputBox({ prompt: "Issue title" });
    if (!title) return;

    try {
      const response = await fetch(`${base}/api/teams/${encodeURIComponent(teamId)}/issues`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title }),
      });
      if (!response.ok) {
        vscode.window.showErrorMessage(`Verk could not create the issue (${response.status}).`);
        return;
      }
      const payload = await response.json();
      const issue = payload.issue;
      if (!issue?.identifier && !issue?.id) throw new Error("Verk returned an invalid issue response.");
      const route = issue.identifier
        ? `/resolve/issue/${encodeURIComponent(issue.identifier)}`
        : `/t/${encodeURIComponent(teamId)}/issues/${encodeURIComponent(issue.id)}`;
      await vscode.env.openExternal(vscode.Uri.parse(`${base}${route}`));
    } catch (error) {
      vscode.window.showErrorMessage(error.message || "Verk could not be reached.");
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
