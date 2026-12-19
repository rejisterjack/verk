/**
 * Admin-only team operations: automations, webhooks, the Zapier-style hook
 * surface, the audit log, diagnostics, and search-index administration.
 * Every route here requires an ADMIN key (or an admin session).
 */
import { jsonBody, teamIdRef } from "../schemas";

const idRef = (name: string) =>
  ({ name, in: "path", required: true, schema: { type: "string" } }) as const;

export const adminPaths = {
  "/api/teams/{teamId}/automations": {
    parameters: [teamIdRef],
    get: {
      operationId: "listAutomations",
      summary: "The team's automation rules (ADMIN)",
      responses: { "200": { description: "Automations" } },
    },
    post: {
      operationId: "createAutomation",
      summary:
        "Create an automation: trigger + conditions + up to five actions (ADMIN; max 50 per team)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "201": { description: "Created automation" } },
    },
  },
  "/api/teams/{teamId}/automations/{automationId}": {
    parameters: [teamIdRef, idRef("automationId")],
    patch: {
      operationId: "setAutomationEnabled",
      summary: "Enable or disable a rule (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        required: ["enabled"],
        properties: { enabled: { type: "boolean" } },
      }),
      responses: { "200": { description: "Updated automation" } },
    },
    delete: {
      operationId: "deleteAutomation",
      summary: "Delete a rule (ADMIN)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/webhooks": {
    parameters: [teamIdRef],
    get: {
      operationId: "listWebhooks",
      summary: "The team's outbound webhooks (ADMIN)",
      responses: { "200": { description: "Webhooks" } },
    },
    post: {
      operationId: "createWebhook",
      summary: "Create a webhook; the signing secret is returned once (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        required: ["url"],
        properties: {
          url: { type: "string" },
          events: { type: "array", items: { type: "string" } },
          resourceTypes: {
            type: "array",
            items: {
              type: "string",
              enum: ["Issue", "Comment", "Project", "Attachment", "Cycle"],
            },
          },
          enabled: { type: "boolean" },
          label: { type: "string" },
          format: { type: "string", enum: ["verk", "linear"] },
        },
      }),
      responses: {
        "201": { description: "Created webhook with its one-time secret" },
      },
    },
  },
  "/api/teams/{teamId}/webhooks/{webhookId}": {
    parameters: [teamIdRef, idRef("webhookId")],
    patch: {
      operationId: "setWebhookDisabled",
      summary:
        "Enable delivery, edit a label or replace the subscription (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        properties: {
          disabled: { type: "boolean" },
          enabled: { type: "boolean" },
          label: { type: ["string", "null"] },
          events: { type: "array", items: { type: "string" } },
          resourceTypes: {
            type: "array",
            items: {
              type: "string",
              enum: ["Issue", "Comment", "Project", "Attachment", "Cycle"],
            },
          },
        },
      }),
      responses: { "200": { description: "Updated webhook" } },
    },
    delete: {
      operationId: "deleteWebhook",
      summary: "Delete a webhook (ADMIN)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/hooks": {
    parameters: [teamIdRef],
    get: {
      operationId: "hookCatalog",
      summary:
        "The event catalog plus one sample payload per event, for testing a trigger (ADMIN)",
      responses: { "200": { description: "{ events, samples }" } },
    },
    post: {
      operationId: "subscribeHook",
      summary:
        "Zapier-style subscribe: { targetUrl, event } -> { id, secret } (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        required: ["targetUrl", "event"],
        properties: {
          targetUrl: { type: "string" },
          event: { type: "string" },
        },
      }),
      responses: { "201": { description: "{ id, secret }" } },
    },
    delete: {
      operationId: "unsubscribeHook",
      summary: "Unsubscribe (?id=) (ADMIN)",
      parameters: [
        { name: "id", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { "204": { description: "Unsubscribed" } },
    },
  },
  "/api/teams/{teamId}/audit": {
    parameters: [teamIdRef],
    get: {
      operationId: "listAuditLog",
      summary:
        "Who changed what: roles, members, invites, keys, webhooks, settings, exports (admins and owners; newest first, cursor pages back in time)",
      parameters: [
        { name: "action", in: "query", schema: { type: "string" } },
        { name: "actorId", in: "query", schema: { type: "string" } },
        { name: "from", in: "query", schema: { type: "string" } },
        { name: "to", in: "query", schema: { type: "string" } },
        { name: "cursor", in: "query", schema: { type: "string" } },
        { name: "take", in: "query", schema: { type: "integer" } },
      ],
      responses: { "200": { description: "Audit entries and nextCursor" } },
    },
  },
  "/api/teams/{teamId}/audit/export": {
    parameters: [teamIdRef],
    get: {
      operationId: "exportAuditCsv",
      summary: "The audit log as CSV (ADMIN; the download itself is audited)",
      responses: { "200": { description: "CSV attachment" } },
    },
  },
  "/api/teams/{teamId}/diagnostics": {
    parameters: [teamIdRef],
    get: {
      operationId: "getDiagnostics",
      summary:
        "Queue, domain-event, webhook-delivery, database and configuration health (admins and owners; never a credential value)",
      responses: { "200": { description: "Diagnostics" } },
    },
  },
  "/api/teams/{teamId}/search/reindex": {
    parameters: [teamIdRef],
    get: {
      operationId: "searchIndexStatus",
      summary: "Index health: counts by kind, oldest row, pending jobs (ADMIN)",
      responses: { "200": { description: "Index status" } },
    },
    post: {
      operationId: "reindexTeam",
      summary: "Queue a full reindex of the team (ADMIN)",
      responses: { "202": { description: "Reindex queued" } },
    },
  },
} as const;
