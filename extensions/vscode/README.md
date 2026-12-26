# Verk for VS Code

Create a Verk issue without leaving the editor: two commands, one file, no
dependencies. Not published to the marketplace — install it from this folder.

## Install from source

Option A — development host (no packaging):

1. Open this folder (`extensions/vscode`) in VS Code.
2. Press `F5` to launch an Extension Development Host with the extension loaded.

Option B — packaged:

```sh
cd extensions/vscode
bunx @vscode/vsce package
# then in VS Code: Extensions → … → Install from VSIX → verk-0.1.0.vsix
```

Requires VS Code ^1.90.0.

## Commands

- **Verk: Sign in with API key** — prompts for the Verk URL (default
  `http://127.0.0.1:23817`), the team id, and an API key. The URL and team id are
  stored in user settings; the API key is stored in VS Code SecretStorage.
- **Verk: Create issue** — prompts for a title, creates the issue on the
  configured team through `POST /api/teams/{teamId}/issues`, and opens it in
  the browser. If the extension is not configured yet, it runs sign-in first.

## Notes

- Use a dedicated `MEMBER` (or above) team API key. Treat it like a password and
  revoke it (Settings → API keys) when the machine changes hands. Older
  plaintext `verk.apiKey` settings are migrated into SecretStorage and removed.
- The extension uses the same REST API as every other client; the
  machine-readable catalog is at `GET /api/openapi` on your Verk host.
- It intentionally does one small thing. For a fuller agent experience, connect
  the MCP server instead (see `docs/agent-quickstart.md`).
