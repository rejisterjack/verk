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
    // ---- Knowledge workspace ------------------------------------------------
    "/api/workspaces/{workspaceId}/knowledge/search": {
      get: {
        operationId: "searchKnowledge",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          { name: "q", in: "query", schema: { type: "string" } },
          { name: "spaceId", in: "query", schema: { type: "string" } },
          { name: "lifecycle", in: "query", schema: { type: "string" } },
        ],
        responses: {
          "200": {
            description:
              "Access-filtered page results (the ACL applies before ranking)",
          },
        },
      },
    },
    "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}": {
      get: {
        operationId: "getKnowledgePage",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description:
              "Page detail: canonical Markdown, revisions, backlinks, access",
          },
          "404": { description: "Not found or not accessible (same answer)" },
        },
      },
      patch: {
        operationId: "saveKnowledgePage",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  body: { type: "string" },
                  baseMarkdown: { type: "string" },
                  revision: { type: "integer" },
                  force: { type: "boolean" },
                  parentId: {
                    type: ["string", "null"],
                    description: "Set to move the page in the tree",
                  },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description:
              "Saved page (server three-way merged against baseMarkdown)",
          },
          "412": {
            description: "STALE_REVISION — revision precondition failed",
          },
          "409": { description: "CONFLICT — true same-line merge conflict" },
          "429": { description: "Rate limited (60 saves/min per user)" },
        },
      },
      delete: {
        operationId: "archiveKnowledgePage",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "204": { description: "Archived (soft delete; history kept)" },
        },
      },
    },
    "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/export": {
      get: {
        operationId: "exportKnowledgePage",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description:
              "Single-page Markdown with bundle-compatible frontmatter",
            content: { "text/markdown": { schema: { type: "string" } } },
          },
        },
      },
    },
    "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}/export": {
      get: {
        operationId: "exportKnowledgeSpace",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "spaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Deterministic Markdown ZIP bundle",
            content: { "application/zip": {} },
          },
          "202": {
            description:
              "Large space: queued as a background job; poll GET …/knowledge/exports/{jobId}",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    jobId: { type: "string" },
                    status: { type: "string" },
                    pages: { type: "integer" },
                  },
                },
              },
            },
          },
        },
      },
    },
    // ---- Phase gates and agent context ---------------------------------------
    "/api/teams/{teamId}/projects/{projectId}/phases/{phaseId}": {
      get: {
        operationId: "getPhaseReport",
        parameters: [
          {
            name: "teamId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "projectId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "phaseId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description:
              "Gate evaluation, baseline drift, approvals and requirement stats",
          },
        },
      },
      post: {
        operationId: "phaseAction",
        parameters: [
          {
            name: "teamId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "projectId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "phaseId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  action: {
                    type: "string",
                    enum: [
                      "transition",
                      "approval",
                      "satisfy",
                      "addRequirement",
                      "removeRequirement",
                    ],
                  },
                },
                additionalProperties: true,
              },
            },
          },
        },
        responses: {
          "200": { description: "Action applied" },
          "409": {
            description:
              "GATE_BLOCKED — blockers listed; override needs admin + reason",
          },
        },
      },
    },
    "/api/teams/{teamId}/agent/context": {
      post: {
        operationId: "requestContextPack",
        parameters: [
          {
            name: "teamId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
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
              },
            },
          },
        },
        responses: {
          "201": {
            description:
              "Immutable context snapshot: Markdown pack + manifest + content hash",
          },
          "422": {
            description:
              "CONTEXT_BUDGET_EXCEEDED — required sources exceed the budget (never silently dropped)",
          },
          "429": { description: "Rate limited (10 builds/min per caller)" },
        },
      },
    },
    // ---- Knowledge governance: spaces, grants, shares, reviews ------------------
    "/api/workspaces/{workspaceId}/knowledge/spaces": {
      get: {
        operationId: "listKnowledgeSpaces",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "Spaces the caller can see" } },
      },
      post: {
        operationId: "createKnowledgeSpace",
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
              schema: {
                type: "object",
                required: ["name"],
                properties: {
                  name: { type: "string" },
                  description: { type: "string" },
                  visibility: {
                    type: "string",
                    enum: ["WORKSPACE", "RESTRICTED"],
                  },
                  defaultCapability: {
                    type: "string",
                    enum: ["VIEW", "COMMENT", "EDIT", "MANAGE"],
                  },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Created space" } },
      },
    },
    "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}/grants": {
      get: {
        operationId: "listSpaceGrants",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "spaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "Space grants (MANAGE)" } },
      },
      post: {
        operationId: "addSpaceGrant",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "spaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  subjectType: {
                    type: "string",
                    enum: ["USER", "TEAM", "PROJECT_GUEST", "SERVICE_ACCOUNT"],
                  },
                  subjectId: { type: "string" },
                  capability: {
                    type: "string",
                    enum: ["VIEW", "COMMENT", "EDIT", "MANAGE"],
                  },
                  expiresAt: { type: "string", format: "date-time" },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Grant added" } },
      },
    },
    "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/share-links": {
      post: {
        operationId: "createShareLink",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  scope: { type: "string", enum: ["VIEW", "COMMENT"] },
                  passcode: { type: "string" },
                  expiresAt: { type: "string", format: "date-time" },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description:
              "Created link; the token is shown once and stored hashed",
          },
          "403": {
            description:
              "FORBIDDEN — workspace sharing disabled (admin toggle + deployment flag)",
          },
        },
      },
      delete: {
        operationId: "revokeShareLink",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { id: { type: "string" } },
              },
            },
          },
        },
        responses: { "204": { description: "Revoked" } },
      },
    },
    "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/reviews": {
      get: {
        operationId: "listPageReviews",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "Reviews (pinned to exact revisions)" },
        },
      },
      post: {
        operationId: "requestPageReview",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["reviewerIds"],
                properties: {
                  reviewerIds: { type: "array", items: { type: "string" } },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "Review opened against the current revision" },
          "409": { description: "REVIEW_OPEN — a review is already pending" },
        },
      },
    },
    "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/assets": {
      get: {
        operationId: "listPageAssets",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "Asset metadata (VIEW)" } },
      },
      post: {
        operationId: "uploadPageAsset",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "pageId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                properties: { file: { type: "string", format: "binary" } },
              },
            },
          },
        },
        responses: {
          "201": {
            description:
              "Asset (bytes in private storage; authorized download URL)",
          },
          "413": { description: "Over the 10 MB per-file limit" },
        },
      },
    },
    "/api/workspaces/{workspaceId}/phase-templates": {
      get: {
        operationId: "listPhaseTemplates",
        parameters: [
          {
            name: "workspaceId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "Workspace phase templates" } },
      },
      post: {
        operationId: "createPhaseTemplate",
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
              schema: {
                type: "object",
                required: ["name", "phases"],
                properties: {
                  name: { type: "string" },
                  description: { type: "string" },
                  phases: { type: "array", items: { type: "object" } },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "Template created (workspace admins only)" },
        },
      },
    },
    "/api/teams/{teamId}/projects/{projectId}/phases/from-template": {
      post: {
        operationId: "instantiatePhaseTemplate",
        parameters: [
          {
            name: "teamId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "projectId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { templateId: { type: "string" } },
              },
            },
          },
        },
        responses: {
          "201": { description: "Phases created from the template" },
        },
      },
    },
  },
} as const;
