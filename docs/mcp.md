# MCP server

The Model Context Protocol (MCP) server gives any compatible AI agent a standard,
secure way to read and change your work in Verk: issues, comments, projects,
cycles, documents and more. Connect to it natively from Cline, Claude Code,
Cursor, VS Code, Codex, Windsurf and other clients.

The server follows the authenticated remote MCP spec: your Verk deployment hosts
it and it speaks Streamable HTTP. The interactive setup uses OAuth 2.1 with
dynamic client registration, so connecting a host means giving it one URL. There
is no app to register and no key to copy. For unattended agents and CI, an API
key works as a bearer token instead (see below).

What the tools can do, the first five minutes and the rules of the road are in
[agent-quickstart.md](agent-quickstart.md). `GET /.well-known/mcp/server-card.json`
on your Verk host describes the server to an agent before it has any credential.

## Setup

### General

| Setting   | Value                                                                                                      |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| Server URL | `https://<your-verk-host>/api/mcp` (local development: `http://localhost:23817/api/mcp`)                  |
| Transport | Streamable HTTP                                                                                            |
| Sign-in   | OAuth 2.1: the client registers itself, you sign in to Verk and approve                                    |
| Scopes    | `read` (read-only) and `write` (read and change). The client asks for both, and you choose on the consent screen |

Read-write access is the default. For read-only access you have three options:

- choose **Read only** on the consent screen when the client asks you to sign in;
- connect to `https://<your-verk-host>/api/mcp/readonly`, which only ever offers read tools;
- configure the client to request the `read` scope alone.

### Choosing a team and what the app may do

The consent screen is where you decide two things:

- **Team.** A connection sees one team. Pick the one the agent should work in. To
  use a host in several teams, add it once per team.
- **Access.** *Read and write* lets it file, edit and close issues. *Read only*
  uses a guest-level key: it reads issues, comments, projects and cycles, while
  a few member-only reads (releases, documents, customers, saved views) stay
  closed.

A client that registered itself shows a notice on the consent screen, because
nobody at Verk reviewed it. Only continue if you started that connection
yourself. You can end a connection at any time under **Account → Connected apps**.

### Claude Code

```sh
claude mcp add --transport http verk https://<your-verk-host>/api/mcp
```

The first time Claude uses the server, your browser opens Verk to sign in and
approve.

### Claude Desktop

In Settings → Connectors, add a custom connector with the server URL, then sign
in when it asks.

### Codex

```sh
codex mcp add verk --url https://<your-verk-host>/api/mcp
```

Or in `~/.codex/config.toml`:

```toml
[mcp_servers.verk]
url = "https://<your-verk-host>/api/mcp"
```

Codex opens the browser to sign in the first time the server is needed
(`codex mcp login verk` does it on demand).

### Cursor

`~/.cursor/mcp.json` for all projects, or `.cursor/mcp.json` for one:

```json
{
  "mcpServers": {
    "verk": {
      "url": "https://<your-verk-host>/api/mcp"
    }
  }
}
```

Then open Cursor's MCP settings and click the sign-in button next to the server.

### VS Code

`.vscode/mcp.json` in the workspace, or the user-level equivalent:

```json
{
  "servers": {
    "verk": {
      "type": "http",
      "url": "https://<your-verk-host>/api/mcp"
    }
  }
}
```

Start the server from the Extensions view's MCP list and choose
**Authenticate**.

### Windsurf

Windsurf Settings → Cascade → MCP servers, or
`~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "verk": {
      "serverUrl": "https://<your-verk-host>/api/mcp"
    }
  }
}
```

Refresh the list; Windsurf opens the browser to sign in the first time the
server connects.

### Zed

Settings → Settings JSON (`settings.json`), through the `mcp-remote` bridge:

```json
{
  "context_servers": {
    "verk": {
      "source": "custom",
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<your-verk-host>/api/mcp"],
      "env": {}
    }
  }
}
```

### Cline

In the Cline panel, click the **MCP Servers** icon (the stacked servers in the
toolbar), open the **Remote Servers** tab, and add a server named `verk` with
the server URL and transport **Streamable HTTP**. Then click **Authenticate**
on it. In the settings file (`~/.cline/data/settings/cline_mcp_settings.json`)
the same server is:

```json
{
  "mcpServers": {
    "verk": {
      "type": "streamableHttp",
      "url": "https://<your-verk-host>/api/mcp"
    }
  }
}
```

### Any other client

A client that asks for a server URL and a transport takes this:

```json
{
  "mcpServers": {
    "verk": {
      "type": "http",
      "url": "https://<your-verk-host>/api/mcp"
    }
  }
}
```

Spell `type` as `streamableHttp` where the client asks for that. A client that
only runs local servers, or cannot sign in over OAuth, goes through
`mcp-remote`, which does both for it:

```sh
npx -y mcp-remote https://<your-verk-host>/api/mcp
```

## Unattended agents: an API key instead

A scheduled job, a CI step or a server with no browser cannot sign in. Create a
key under **Team settings → API keys** and send it as
`Authorization: Bearer verk_…`. It does not expire until it is revoked, and it
can only do what its creator may. For a machine that should hold less, use a
service account (`vksa_…`) on `/api/mcp/teams/{teamId}`. Roles, limits and the
tool inventory: [agent-quickstart.md](agent-quickstart.md).

Do not put a real key in a committed file. Keep it in the client's secret or
environment-variable facility.

## After setup

The agent receives the tools with a short guide when it connects. Things to try:

- *What is in the backlog this cycle, most urgent first?*
- *File a bug titled "Export drops the last row", label it `export`, assign it
  to me.*
- *Summarize issue ACM-12 and list what blocks it.*
- *Which issues did we close in the current cycle, and what is carrying over?*
- *Find anything similar to "login fails after password reset" before I file it.*

For the workflow guidance an agent should follow (safe tool sequences, the claim
lifecycle, document merges), install the portable skill at `.agents/skills/verk`.
It complements the connection and grants nothing by itself.

## FAQ

**Can I use an API key instead of signing in?** Yes. Any client that lets you
set a header can send `Authorization: Bearer verk_…`; see above.

**Can a connection be limited to read-only?** Three ways: choose **Read only**
on the consent screen, use `/api/mcp/readonly`, or request only the `read`
scope. The read-only endpoint exposes read tools whatever the token allows.

**Which team does a connection see?** The one chosen on the consent screen. One
connection is one team; add the server again for another team.

**Why does my client ask me to sign in again?** An access token lasts a week and
is renewed by its refresh credential for thirty days, restarted on every use. A
host that has been idle for a month, was revoked, or lost its credentials signs
in again. If it asks every time, check that the URL matches `AUTH_URL` exactly.

**How do I revoke access?** **Account → Connected apps** lists every app that
can act as you, with a revoke button. A team admin also sees the keys they were
issued under **Team settings → API keys**. A client can end its own connection
with `POST /api/oauth/revoke`.

**My client cannot sign in over OAuth.** Use `mcp-remote` (above) or an API
key.

## For operators

| Endpoint                                    | Purpose                                    |
| ------------------------------------------- | ------------------------------------------ |
| `POST /api/mcp`                             | The MCP server                             |
| `POST /api/mcp/readonly`                    | The same server, read tools only           |
| `GET /.well-known/oauth-protected-resource` | Protected Resource Metadata (RFC 9728)     |
| `GET /.well-known/oauth-authorization-server` | Authorization Server Metadata (RFC 8414) |
| `POST /api/oauth/register`                  | Dynamic client registration (RFC 7591)     |
| `GET /oauth/authorize`                      | The consent screen                         |
| `POST /api/oauth/token`                     | Code exchange and refresh (RFC 6749)       |
| `POST /api/oauth/revoke`                    | Token revocation (RFC 7009)                |

- Registration is open by design, because every MCP client relies on it, and is
  limited to 20 a minute per address
  ([reference/rate-limits.md](reference/rate-limits.md)). A registered client can
  do nothing until a person approves it on the consent screen, and one nobody
  approves is deleted after thirty days.
- Access tokens last seven days; refresh credentials thirty, restarted on every
  refresh. Both are stored only as hashes, and each request checks the token
  against the database, so revoking a connection, removing the person from the
  team or deactivating their account takes effect immediately.
- Every approval and revocation is written to the team's audit log
  ("Authorized an app to act as a member", "Revoked an app's access").
- `AUTH_URL` must be the origin clients use: the discovery documents name it as
  the issuer, and clients validate the issuer against the URL they were given.
- Tokens issued before this change (non-expiring, without a refresh credential)
  keep working until revoked. The decision and its reasons:
  [decisions/0019-mcp-oauth-dynamic-registration.md](decisions/0019-mcp-oauth-dynamic-registration.md).
