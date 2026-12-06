export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "Verk API",
    version: "1.0.0",
    description:
      "Team-scoped issue, search, analytics, and workspace governance API.",
  },
  servers: [{ url: "/", description: "Current Verk deployment" }],
  security: [{ bearerAuth: [] }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        description:
          "Team API key (`verk_…`) or a service-account token (`vksa_…`) on proposal routes.",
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
          priority: { type: "string" },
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
            enum: ["issue.create", "issue.update", "issue.archive"],
          },
          payload: { type: "object", additionalProperties: true },
          status: {
            type: "string",
            enum: ["PENDING", "APPROVED", "REJECTED", "APPLIED", "FAILED"],
          },
        },
      },
    },
  },
  paths: {
    "/api/health": {
      get: {
        operationId: "getHealth",
        security: [],
        responses: { "200": { description: "Deployment health" } },
      },
    },
    "/api/teams/{teamId}/issues": {
      parameters: [
        {
          name: "teamId",
          in: "path",
          required: true,
          schema: { type: "string" },
        },
      ],
      get: {
        operationId: "listIssues",
        parameters: [
          {
            name: "take",
            in: "query",
            schema: { type: "integer", maximum: 100 },
          },
          { name: "cursor", in: "query", schema: { type: "string" } },
          { name: "search", in: "query", schema: { type: "string" } },
        ],
        responses: {
          "200": {
            description: "Issue page",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    issues: {
                      type: "array",
                      items: { $ref: "#/components/schemas/Issue" },
                    },
                    nextCursor: { type: ["string", "null"] },
                  },
                },
              },
            },
          },
        },
      },
      post: {
        operationId: "createIssue",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/IssueInput" },
            },
          },
        },
        responses: {
          "201": {
            description: "Created issue",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Issue" },
              },
            },
          },
        },
      },
    },
    "/api/teams/{teamId}/issues/{issueId}": {
      parameters: [
        {
          name: "teamId",
          in: "path",
          required: true,
          schema: { type: "string" },
        },
        {
          name: "issueId",
          in: "path",
          required: true,
          schema: { type: "string" },
        },
      ],
      get: {
        operationId: "getIssue",
        responses: { "200": { description: "Issue" } },
      },
      patch: {
        operationId: "updateIssue",
        parameters: [
          {
            name: "If-Match",
            in: "header",
            schema: { type: "string" },
            description: "Quoted optimistic-concurrency revision.",
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { type: "object", additionalProperties: true },
            },
          },
        },
        responses: {
          "200": { description: "Updated issue" },
          "409": { description: "Revision conflict" },
        },
      },
      delete: {
        operationId: "deleteIssue",
        responses: { "204": { description: "Deleted" } },
      },
    },
    "/api/teams/{teamId}/search": {
      get: {
        operationId: "searchTeam",
        parameters: [
          {
            name: "teamId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "q",
            in: "query",
            required: true,
            schema: { type: "string" },
          },
          { name: "cursor", in: "query", schema: { type: "string" } },
        ],
        responses: { "200": { description: "Ranked search results" } },
      },
    },
    "/api/teams/{teamId}/analytics": {
      get: {
        operationId: "getTeamAnalytics",
        parameters: [
          {
            name: "teamId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "days",
            in: "query",
            schema: { type: "integer", maximum: 365 },
          },
        ],
        responses: { "200": { description: "Historical analytics" } },
      },
    },
    "/api/workspaces/{workspaceId}/proposals": {
      get: {
        operationId: "listChangeProposals",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          { name: "status", in: "query", schema: { type: "string" } },
        ],
        responses: { "200": { description: "Proposal list" } },
      },
      post: {
        operationId: "createChangeProposal",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { type: "object", additionalProperties: true },
            },
          },
        },
        responses: {
          "201": {
            description: "Created proposal",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ChangeProposal" },
              },
            },
          },
        },
      },
    },
  },
} as const;
