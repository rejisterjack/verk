/**
 * Shared pieces of the public OpenAPI document: security schemes, reusable
 * path parameters, and the schemas referenced from the path modules in
 * lib/openapi/paths/. The document itself is assembled in index.ts;
 * tests/unit/openapi-coverage.test.ts keeps the path list honest against app/api.
 */

export const openApiComponents = {
  securitySchemes: {
    bearerAuth: {
      type: "http",
      scheme: "bearer",
      description:
        "Team API key (verk_...) or a service-account token (vksa_...). Browser-facing routes also accept a signed-in session cookie. A key's role (GUEST/MEMBER/ADMIN) is capped by its creator's current team role.",
    },
  },
  parameters: {
    teamId: {
      name: "teamId",
      in: "path",
      required: true,
      schema: { type: "string" },
      description: "Team id",
    },
    workspaceId: {
      name: "workspaceId",
      in: "path",
      required: true,
      schema: { type: "string" },
      description: "Workspace id",
    },
    issueId: {
      name: "issueId",
      in: "path",
      required: true,
      schema: { type: "string" },
      description: "Issue id (writes use the id, not the team-local number)",
    },
  },
  schemas: {
    Error: {
      type: "object",
      required: ["error"],
      properties: {
        error: { type: "string" },
        code: { type: "string" },
        details: {},
      },
    },
    Issue: {
      type: "object",
      required: ["id", "teamId", "number", "title", "status", "priority"],
      properties: {
        id: { type: "string" },
        teamId: { type: "string" },
        number: { type: "integer" },
        title: { type: "string" },
        description: { type: "string" },
        status: {
          type: "string",
          enum: ["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"],
        },
        priority: {
          type: "string",
          enum: ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"],
        },
        priorityValue: {
          type: "integer",
          minimum: 0,
          maximum: 4,
          description:
            "Linear's priority: 0 No priority, 1 Urgent, 2 High, 3 Medium, 4 Low.",
        },
        priorityLabel: { type: "string" },
        estimate: { type: "string" },
        estimateValue: {
          type: ["integer", "null"],
          description: "The estimate as a number; null when there is none.",
        },
        revision: { type: "integer" },
        createdAt: { type: "string", format: "date-time" },
        updatedAt: { type: "string", format: "date-time" },
      },
    },
    IssueInput: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", minLength: 1, maxLength: 200 },
        description: { type: "string", maxLength: 20_000 },
        status: { type: "string" },
        priority: {
          description:
            "A name (`HIGH`), Linear's integer 0 to 4, or a label (`High`, `No priority`).",
          oneOf: [
            { type: "string" },
            { type: "integer", minimum: 0, maximum: 4 },
          ],
        },
        estimate: {
          description:
            "A stored name (`THREE`, `XL`) or a number; null or 0 clears it.",
          oneOf: [{ type: "string" }, { type: "integer" }, { type: "null" }],
        },
        assigneeId: { type: ["string", "null"] },
        cycleId: { type: ["string", "null"] },
        projectId: { type: ["string", "null"] },
        clientMutationId: { type: "string", maxLength: 80 },
      },
    },
    ChangeProposal: {
      type: "object",
      required: ["id", "workspaceId", "kind", "payload", "status"],
      properties: {
        id: { type: "string" },
        workspaceId: { type: "string" },
        teamId: { type: ["string", "null"] },
        kind: {
          type: "string",
          enum: [
            "issue.create",
            "issue.update",
            "issue.archive",
            "knowledge.createPage",
            "knowledge.updatePage",
            "knowledge.submitReview",
            "knowledge.approve",
            "knowledge.deprecate",
            "phase.updateScope",
            "phase.editRequirements",
            "phase.transition",
            "context.pin",
          ],
        },
        payload: { type: "object", additionalProperties: true },
        status: {
          type: "string",
          enum: ["PENDING", "APPROVED", "REJECTED", "APPLIED", "FAILED"],
        },
      },
    },
  },
} as const;

export const teamIdRef = { $ref: "#/components/parameters/teamId" } as const;
export const workspaceIdRef = {
  $ref: "#/components/parameters/workspaceId",
} as const;
export const issueIdRef = { $ref: "#/components/parameters/issueId" } as const;

/** A required JSON request body for an operation. */
export function jsonBody(schema: Record<string, unknown>) {
  return { required: true, content: { "application/json": { schema } } };
}
