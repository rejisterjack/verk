/**
 * Core routes outside the team surface: health, the issue-only prompt agent,
 * the OAuth token exchange, and the signed-in person's account endpoints
 * (session cookie, not an API key).
 */
import { jsonBody, teamIdRef } from "../schemas";

export const corePaths = {
  "/api/health": {
    get: {
      operationId: "getHealth",
      summary:
        "Liveness plus a database round trip; echoes a well-formed x-request-id",
      security: [],
      responses: {
        "200": { description: "Deployment health" },
        "503": { description: "Database unreachable" },
      },
    },
  },
  "/api/files/{...key}": {
    get: {
      operationId: "getAttachmentFile",
      summary:
        "An attachment's bytes when storage is S3-compatible: the key is verk/{teamId}/… and needs the team's session or API key plus visibility of the issue (?download=1 to save it). Document assets and exports stream only through their own authorized routes",
      security: [{ bearerAuth: [] }, {}],
      parameters: [
        {
          name: "key",
          in: "path",
          required: true,
          description: "The storage key, slash-separated",
          schema: { type: "array", items: { type: "string" } },
          style: "simple",
          explode: false,
        },
      ],
      responses: {
        "200": {
          description: "The file",
          content: {
            "application/octet-stream": {
              schema: { type: "string", format: "binary" },
            },
          },
        },
        "404": {
          description: "No such attachment, or not visible to the caller",
        },
      },
    },
  },
  "/api/agent": {
    post: {
      operationId: "promptAgent",
      summary:
        "The smaller issue-only agent: { teamId, prompt } creates or updates issues with the key's own role; needs AI_API_KEY; GUEST keys are refused",
      requestBody: jsonBody({
        type: "object",
        required: ["teamId", "prompt"],
        properties: { teamId: { type: "string" }, prompt: { type: "string" } },
      }),
      responses: {
        "200": { description: "The action the agent took" },
        "400": { description: "Bad input" },
        "502": { description: "Unusable model reply" },
        "504": { description: "Model took longer than 15 seconds" },
      },
    },
  },
  "/api/oauth/token": {
    post: {
      operationId: "oauthToken",
      summary:
        "OAuth authorization-code exchange with PKCE (application/x-www-form-urlencoded); issued tokens are ordinary scoped API keys tied to the app",
      security: [],
      requestBody: {
        required: true,
        content: {
          "application/x-www-form-urlencoded": {
            schema: {
              type: "object",
              required: [
                "grant_type",
                "client_id",
                "code",
                "redirect_uri",
                "code_verifier",
              ],
              properties: {
                grant_type: { type: "string" },
                client_id: { type: "string" },
                client_secret: { type: "string" },
                code: { type: "string" },
                redirect_uri: { type: "string" },
                code_verifier: { type: "string" },
              },
            },
          },
        },
      },
      responses: {
        "200": { description: "{ access_token, token_type, scope, team_id }" },
      },
    },
  },
  "/api/account/export": {
    get: {
      operationId: "exportAccountData",
      summary:
        "Everything Verk holds about the signed-in person, as JSON (no secrets; rate limited)",
      security: [],
      responses: { "200": { description: "Account data" } },
    },
  },
  "/api/account/sessions": {
    get: {
      operationId: "listAccountSessions",
      summary: "The signed-in person's active devices, newest activity first",
      security: [],
      responses: { "200": { description: "Sessions and currentSessionId" } },
    },
  },
  "/api/account/sessions/{sessionId}": {
    parameters: [
      {
        name: "sessionId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    delete: {
      operationId: "revokeSession",
      summary: "Revoke one of the caller's own sessions",
      security: [],
      responses: { "200": { description: "Revoked" } },
    },
  },
  "/api/account/sessions/revoke-all": {
    post: {
      operationId: "revokeAllSessions",
      summary: "Sign out everywhere, including the current device",
      security: [],
      responses: { "200": { description: "How many sessions ended" } },
    },
  },
  "/api/teams/{teamId}/agent/claims": {
    parameters: [teamIdRef],
    get: {
      operationId: "listAgentClaims",
      summary:
        "Everyone's current claims in the team, so an agent can see what is taken (members and above)",
      responses: { "200": { description: "Claims" } },
    },
    post: {
      operationId: "claimIssue",
      summary:
        "Take a 30-minute lease (up to 4 hours): the agent becomes assignee and the issue moves to In progress; compare-and-set, max 5 claims",
      requestBody: jsonBody({
        type: "object",
        required: ["issueId"],
        properties: {
          issueId: { type: "string" },
          leaseMinutes: { type: "integer" },
        },
      }),
      responses: { "201": { description: "Claim" } },
    },
  },
  "/api/teams/{teamId}/agent/next": {
    parameters: [teamIdRef],
    get: {
      operationId: "nextIssues",
      summary:
        "The open, unblocked issues this key's user could pick up next, best first (read-only)",
      parameters: [{ name: "limit", in: "query", schema: { type: "integer" } }],
      responses: { "200": { description: "Issues" } },
    },
  },
  "/api/teams/{teamId}/agent/context": {
    parameters: [teamIdRef],
    post: {
      operationId: "requestContextPack",
      summary:
        "Build a context snapshot for any target; an over-budget pack fails with CONTEXT_BUDGET_EXCEEDED, nothing is silently omitted",
      requestBody: jsonBody({
        type: "object",
        required: ["kind", "targetId"],
        properties: {
          kind: {
            type: "string",
            enum: ["issue", "feature", "phase", "project", "workspace"],
          },
          targetId: { type: "string" },
          tokenBudget: { type: "integer", maximum: 200000 },
          allowDrafts: { type: "boolean" },
        },
      }),
      responses: {
        "201": {
          description:
            "Immutable snapshot: Markdown pack + manifest + content hash",
        },
        "422": {
          description: "CONTEXT_BUDGET_EXCEEDED, naming the oversized items",
        },
        "429": { description: "Rate limited (10 builds/min per caller)" },
      },
    },
  },
  "/api/teams/{teamId}/agent/context/{snapshotId}": {
    parameters: [
      teamIdRef,
      {
        name: "snapshotId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    get: {
      operationId: "getContextSnapshot",
      summary:
        "Retrieve a stored snapshot — the exact pack an agent received, never a re-render; unauthorized callers get 404",
      responses: { "200": { description: "Snapshot" } },
    },
  },
} as const;
