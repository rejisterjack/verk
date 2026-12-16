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
  `http://localhost:23817`), the team id, and an API key, and stores them in user
  settings as `verk.baseUrl`, `verk.teamId`, and `verk.apiKey`.
- **Verk: Create issue** — prompts for a title, creates the issue on the
  configured team through `POST /api/teams/{teamId}/issues`, and opens it in
  the browser. If the extension is not configured yet, it runs sign-in first.

## Notes

- Use a dedicated `MEMBER` (or above) team API key. The key is stored in the
  VS Code user settings file in plain text — treat it like a password, and
  revoke it (Settings → API keys) when the machine changes hands.
- The extension uses the same REST API as every other client; the
  machine-readable catalog is at `GET /api/openapi` on your Verk host.
- It intentionally does one small thing. For a fuller agent experience, connect
  the MCP server instead (see `docs/agent-quickstart.md`).
