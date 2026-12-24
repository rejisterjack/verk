/**
 * Workspace routes: tenancy administration, governance (proposals, approval
 * policies, service accounts, the credential vault), portfolio, phase
 * templates, and the knowledge workspace.
 */
import { jsonBody, workspaceIdRef } from "../schemas";

const idRef = (name: string) =>
  ({ name, in: "path", required: true, schema: { type: "string" } }) as const;

export const workspacePaths = {
  "/api/workspaces": {
    get: {
      operationId: "listWorkspaces",
      summary: "The caller's workspaces",
      responses: { "200": { description: "Workspaces" } },
    },
  },
  "/api/workspaces/{workspaceId}": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "getWorkspace",
      summary: "One workspace with its teams and the caller's role",
      responses: { "200": { description: "Workspace" } },
    },
  },
  "/api/workspaces/{workspaceId}/storage": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "workspaceStorageReport",
      summary:
        "Object storage against the database, and how recent the last backup is (ADMIN; `?storage=1` adds the storage report)",
      responses: { "200": { description: "Backup and storage report" } },
    },
  },
  "/api/workspaces/{workspaceId}/backups/verify": {
    parameters: [workspaceIdRef],
    post: {
      operationId: "verifyWorkspaceRestore",
      summary:
        "Read a restored target back against the manifest of the backup it came from (ADMIN; changes nothing)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Verification report" } },
    },
  },
  "/api/workspaces/{workspaceId}/members": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listWorkspaceMembers",
      summary:
        "Everyone in the workspace with their role (any workspace member may read)",
      responses: { "200": { description: "Members" } },
    },
  },
  "/api/workspaces/{workspaceId}/members/{membershipId}": {
    parameters: [workspaceIdRef, idRef("membershipId")],
    patch: {
      operationId: "changeWorkspaceRole",
      summary:
        "Change a member's workspace role (ADMIN; OWNER changes need an OWNER; the last OWNER can never be demoted)",
      requestBody: jsonBody({
        type: "object",
        required: ["role"],
        properties: { role: { type: "string" } },
      }),
      responses: { "200": { description: "Updated member" } },
    },
    delete: {
      operationId: "removeWorkspaceMember",
      summary: "Remove a member (ADMIN)",
      responses: { "204": { description: "Removed" } },
    },
  },
  "/api/workspaces/{workspaceId}/invites": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listWorkspaceInvites",
      summary: "Outstanding invites (ADMIN; the list carries email addresses)",
      responses: { "200": { description: "Invites" } },
    },
    post: {
      operationId: "inviteToWorkspace",
      summary: "Invite by email (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        required: ["email"],
        properties: { email: { type: "string" }, role: { type: "string" } },
      }),
      responses: { "201": { description: "Created invite" } },
    },
  },
  "/api/workspaces/{workspaceId}/invites/{inviteId}": {
    parameters: [workspaceIdRef, idRef("inviteId")],
    delete: {
      operationId: "revokeWorkspaceInvite",
      summary: "Revoke an invite (ADMIN)",
      responses: { "204": { description: "Revoked" } },
    },
  },
  "/api/workspaces/{workspaceId}/teams": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listWorkspaceTeams",
      summary: "The workspace's teams",
      responses: { "200": { description: "Teams" } },
    },
    post: {
      operationId: "createWorkspaceTeam",
      summary:
        "Create a team in this workspace (workspace admins; the creator becomes its OWNER)",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: { name: { type: "string" }, slug: { type: "string" } },
      }),
      responses: { "201": { description: "Created team" } },
    },
  },
  "/api/workspaces/{workspaceId}/proposals": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listChangeProposals",
      summary: "Change proposals, newest first",
      parameters: [{ name: "status", in: "query", schema: { type: "string" } }],
      responses: { "200": { description: "Proposal list" } },
    },
    post: {
      operationId: "createChangeProposal",
      summary:
        "Create a protected change proposal (service accounts change things this way); supports idempotencyKey and an originating snapshotId",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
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
  "/api/workspaces/{workspaceId}/proposals/{proposalId}": {
    parameters: [workspaceIdRef, idRef("proposalId")],
    patch: {
      operationId: "decideProposal",
      summary:
        "Approve or reject a proposal (per the workspace approval policy)",
      requestBody: jsonBody({
        type: "object",
        required: ["decision"],
        properties: {
          decision: { type: "string", enum: ["APPROVE", "REJECT"] },
          reason: { type: "string" },
        },
      }),
      responses: { "200": { description: "Updated proposal" } },
    },
  },
  "/api/workspaces/{workspaceId}/approval-policies": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listApprovalPolicies",
      summary: "The workspace's approval policies",
      responses: { "200": { description: "Policies" } },
    },
    post: {
      operationId: "createApprovalPolicy",
      summary: "Create a policy (workspace admins)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "201": { description: "Created policy" } },
    },
    patch: {
      operationId: "updateApprovalPolicy",
      summary: "Update a policy (?id=; workspace admins)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated policy" } },
    },
    delete: {
      operationId: "deleteApprovalPolicy",
      summary: "Delete a policy (?id=; workspace admins)",
      parameters: [
        { name: "id", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/workspaces/{workspaceId}/credentials": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listIntegrationCredentials",
      summary:
        "Stored integration credentials — names, providers and rotation metadata only, never a value (needs CREDENTIAL_ENCRYPTION_KEY)",
      responses: { "200": { description: "Credentials" } },
    },
    post: {
      operationId: "storeIntegrationCredential",
      summary:
        "Store or rotate a credential value (AES-256-GCM at rest; stamps rotatedAt)",
      requestBody: jsonBody({
        type: "object",
        required: ["provider", "name", "secret"],
        properties: {
          provider: { type: "string" },
          name: { type: "string" },
          secret: { type: "string" },
          teamId: { type: ["string", "null"] },
        },
      }),
      responses: { "201": { description: "Stored" } },
    },
    delete: {
      operationId: "deleteIntegrationCredential",
      summary: "Delete a credential (?id=)",
      parameters: [
        { name: "id", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/workspaces/{workspaceId}/service-accounts": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listServiceAccounts",
      summary:
        "The workspace's service accounts (scopes, team allowlist, expiry — never the credential)",
      responses: { "200": { description: "Service accounts" } },
    },
    post: {
      operationId: "createServiceAccount",
      summary:
        "Create a service account; the vksa_ credential is returned once and stored hashed",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          scopes: { type: "array", items: { type: "string" } },
          teamIds: { type: "array", items: { type: "string" } },
          expiresAt: { type: "string", format: "date-time" },
        },
      }),
      responses: {
        "201": { description: "Created account with its one-time credential" },
      },
    },
    delete: {
      operationId: "deleteServiceAccount",
      summary:
        "Delete a service account (?id=; its credential stops working at once)",
      parameters: [
        { name: "id", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/workspaces/{workspaceId}/portfolio": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "getPortfolio",
      summary:
        "Per-team rollups (WIP, throughput, cycle time, SLA, capacity, late projects, initiatives) plus workspace cross-team initiatives; aggregates only — team permissions are never widened",
      responses: { "200": { description: "Portfolio" } },
    },
  },
  "/api/workspaces/{workspaceId}/portfolio/export": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "exportPortfolio",
      summary: "The portfolio as a download",
      responses: { "200": { description: "Attachment download" } },
    },
  },
  "/api/workspaces/{workspaceId}/portfolio/initiatives": {
    parameters: [workspaceIdRef],
    post: {
      operationId: "createPortfolioInitiative",
      summary: "Create a workspace cross-team initiative",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          targetDate: { type: "string", format: "date-time" },
        },
      }),
      responses: { "201": { description: "Created initiative" } },
    },
    patch: {
      operationId: "updatePortfolioInitiative",
      summary: "Update a workspace initiative (?id=)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated initiative" } },
    },
    delete: {
      operationId: "deletePortfolioInitiative",
      summary: "Delete a workspace initiative (?id=)",
      parameters: [
        { name: "id", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/workspaces/{workspaceId}/phase-templates": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listPhaseTemplates",
      summary:
        "The workspace's phase templates (any workspace member may read)",
      responses: { "200": { description: "Templates" } },
    },
    post: {
      operationId: "createPhaseTemplate",
      summary: "Save phases as a reusable template (workspace admins)",
      requestBody: jsonBody({
        type: "object",
        required: ["name", "phases"],
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          phases: { type: "array", items: { type: "object" } },
        },
      }),
      responses: { "201": { description: "Template created" } },
    },
  },
  "/api/workspaces/{workspaceId}/phase-templates/{templateId}": {
    parameters: [workspaceIdRef, idRef("templateId")],
    patch: {
      operationId: "updatePhaseTemplate",
      summary: "Rename or edit a template (workspace admins)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated template" } },
    },
    delete: {
      operationId: "deletePhaseTemplate",
      summary: "Delete a template (workspace admins)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/workspaces/{workspaceId}/page-templates": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listPageTemplates",
      summary:
        "The workspace's page templates — the built-in set first, then its own; each carries source builtin|workspace (any workspace member)",
      responses: { "200": { description: "Templates" } },
    },
    post: {
      operationId: "createPageTemplate",
      summary:
        "Save a page template (any workspace member); names are unique per workspace",
      requestBody: jsonBody({
        type: "object",
        required: ["name", "markdown"],
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          description: { type: "string", maxLength: 200 },
          markdown: { type: "string" },
        },
      }),
      responses: {
        "201": { description: "Created template" },
        "409": { description: "A template with that name already exists" },
      },
    },
  },
  "/api/workspaces/{workspaceId}/page-templates/{templateId}": {
    parameters: [workspaceIdRef, idRef("templateId")],
    delete: {
      operationId: "deletePageTemplate",
      summary:
        "Delete a workspace template (its author or a workspace admin; built-ins cannot be deleted)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/search": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "searchKnowledge",
      summary:
        "Permission-filtered knowledge search; the ACL applies before ranking, so unauthorized pages never displace accessible results",
      parameters: [
        { name: "q", in: "query", schema: { type: "string" } },
        { name: "spaceId", in: "query", schema: { type: "string" } },
        { name: "lifecycle", in: "query", schema: { type: "string" } },
        { name: "ownerId", in: "query", schema: { type: "string" } },
        { name: "projectId", in: "query", schema: { type: "string" } },
        { name: "phaseId", in: "query", schema: { type: "string" } },
        { name: "updatedWithinDays", in: "query", schema: { type: "integer" } },
      ],
      responses: { "200": { description: "Access-filtered page results" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/settings": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "getKnowledgeSettings",
      summary:
        "Workspace knowledge settings: public sharing on/off and the share-link lifetime cap",
      responses: { "200": { description: "Settings" } },
    },
    patch: {
      operationId: "updateKnowledgeSettings",
      summary: "Change sharing settings (workspace admins)",
      requestBody: jsonBody({
        type: "object",
        properties: {
          knowledgeSharesEnabled: { type: "boolean" },
          knowledgeMaxShareDays: { type: ["integer", "null"] },
        },
      }),
      responses: { "200": { description: "Updated settings" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/subjects": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "searchKnowledgeSubjects",
      summary:
        "Search grantable subjects (users, teams, service accounts) for access pickers",
      parameters: [{ name: "q", in: "query", schema: { type: "string" } }],
      responses: { "200": { description: "Subjects" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/exports/{jobId}": {
    parameters: [workspaceIdRef, idRef("jobId")],
    get: {
      operationId: "downloadKnowledgeExport",
      summary:
        "Authorized download for an async space export (only the requester; the stored blob URL is never exposed; ends when the completed job is pruned)",
      responses: {
        "200": { description: "The archive" },
        "302": { description: "Authorized redirect to the stored bytes" },
      },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/spaces": {
    parameters: [workspaceIdRef],
    get: {
      operationId: "listKnowledgeSpaces",
      summary:
        "Spaces in the workspace, filtered to what the caller can access",
      responses: { "200": { description: "Spaces" } },
    },
    post: {
      operationId: "createKnowledgeSpace",
      summary: "Create a space (workspace admins)",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          visibility: { type: "string", enum: ["WORKSPACE", "RESTRICTED"] },
          defaultCapability: {
            type: "string",
            enum: ["VIEW", "COMMENT", "EDIT", "MANAGE"],
          },
        },
      }),
      responses: { "201": { description: "Created space" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}": {
    parameters: [workspaceIdRef, idRef("spaceId")],
    get: {
      operationId: "getKnowledgeSpace",
      summary: "One space",
      responses: { "200": { description: "Space" } },
    },
    patch: {
      operationId: "updateKnowledgeSpace",
      summary: "Rename, re-describe or change visibility (MANAGE)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated space" } },
    },
    delete: {
      operationId: "deleteKnowledgeSpace",
      summary: "Delete a space (MANAGE)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}/access": {
    parameters: [workspaceIdRef, idRef("spaceId")],
    get: {
      operationId: "explainSpaceAccess",
      summary:
        "Why does a subject have access to this space? Everyone sees their own explanation; ?userId= previews need MANAGE",
      parameters: [{ name: "userId", in: "query", schema: { type: "string" } }],
      responses: { "200": { description: "Access explanation" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}/export": {
    parameters: [workspaceIdRef, idRef("spaceId")],
    get: {
      operationId: "exportKnowledgeSpace",
      summary: "Deterministic Markdown ZIP of the pages the caller may view",
      responses: {
        "200": {
          description: "Markdown ZIP bundle",
          content: { "application/zip": {} },
        },
        "202": {
          description:
            "Large space: queued as a background job; poll GET .../knowledge/exports/{jobId}",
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
  "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}/grants": {
    parameters: [workspaceIdRef, idRef("spaceId")],
    get: {
      operationId: "listSpaceGrants",
      summary: "The space's grants with resolved subject labels (MANAGE)",
      responses: { "200": { description: "Grants" } },
    },
    post: {
      operationId: "addSpaceGrant",
      summary: "Add a grant (MANAGE)",
      requestBody: jsonBody({
        type: "object",
        required: ["subjectType", "subjectId", "capability"],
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
      }),
      responses: { "201": { description: "Grant added" } },
    },
    delete: {
      operationId: "removeSpaceGrant",
      summary: "Remove a grant (?id=; MANAGE)",
      parameters: [
        { name: "id", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { "204": { description: "Removed" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}/import": {
    parameters: [workspaceIdRef, idRef("spaceId")],
    post: {
      operationId: "importKnowledgeSpace",
      summary:
        "Import a Markdown ZIP bundle; ?dryRun=1 validates and previews without changing anything, a plain POST creates the pages as drafts (EDIT)",
      parameters: [{ name: "dryRun", in: "query", schema: { type: "string" } }],
      requestBody: {
        required: true,
        content: {
          "application/zip": { schema: { type: "string", format: "binary" } },
        },
      },
      responses: { "201": { description: "Imported pages" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}/pages": {
    parameters: [workspaceIdRef, idRef("spaceId")],
    get: {
      operationId: "listSpacePages",
      summary: "The space's page tree, filtered to what the caller may view",
      responses: { "200": { description: "Pages" } },
    },
    post: {
      operationId: "createSpacePage",
      summary: "Create a page in the space (requires EDIT on the space)",
      requestBody: jsonBody({
        type: "object",
        required: ["title"],
        properties: {
          title: { type: "string" },
          body: { type: "string" },
          parentId: { type: ["string", "null"] },
        },
      }),
      responses: { "201": { description: "Created page" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}": {
    parameters: [workspaceIdRef, idRef("pageId")],
    get: {
      operationId: "getKnowledgePage",
      summary:
        "Page detail: canonical Markdown, revisions, backlinks, access; 404 for missing and inaccessible alike",
      responses: {
        "200": { description: "Page" },
        "404": { description: "Not found or not accessible (same answer)" },
      },
    },
    patch: {
      operationId: "saveKnowledgePage",
      summary:
        "Save a page; the server three-way merges against baseMarkdown; service accounts change knowledge through proposals (403 PROPOSAL_REQUIRED)",
      requestBody: jsonBody({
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
      }),
      responses: {
        "200": { description: "Saved page" },
        "403": {
          description:
            "PROPOSAL_REQUIRED — a service account must propose instead",
        },
        "412": { description: "STALE_REVISION — revision precondition failed" },
        "409": { description: "CONFLICT — true same-line merge conflict" },
        "429": { description: "Rate limited (60 saves/min per user)" },
      },
    },
    delete: {
      operationId: "archiveKnowledgePage",
      summary: "Archive (soft delete; history kept)",
      responses: { "204": { description: "Archived" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/access": {
    parameters: [workspaceIdRef, idRef("pageId")],
    get: {
      operationId: "explainPageAccess",
      summary:
        "Why does a subject have access to this page? ?userId= previews need MANAGE",
      parameters: [{ name: "userId", in: "query", schema: { type: "string" } }],
      responses: { "200": { description: "Access explanation" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/assets": {
    parameters: [workspaceIdRef, idRef("pageId")],
    get: {
      operationId: "listPageAssets",
      summary: "Asset metadata (VIEW); raw storage URLs never leave the server",
      responses: { "200": { description: "Assets" } },
    },
    post: {
      operationId: "uploadPageAsset",
      summary:
        "Upload an asset (bytes in private storage; authorized download URL; 10 MB per file)",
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
        "201": { description: "Asset" },
        "413": { description: "Over the 10 MB per-file limit" },
      },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/assets/{assetId}/content":
    {
      parameters: [workspaceIdRef, idRef("pageId"), idRef("assetId")],
      get: {
        operationId: "downloadPageAsset",
        summary:
          "Authorized download: VIEW on the page, then a redirect to the stored bytes (?download=1 for an attachment)",
        responses: {
          "200": { description: "The bytes" },
          "302": { description: "Authorized redirect" },
        },
      },
      delete: {
        operationId: "deletePageAsset",
        summary: "Delete an asset (EDIT)",
        responses: { "204": { description: "Deleted" } },
      },
    },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/collab-token": {
    parameters: [workspaceIdRef, idRef("pageId")],
    get: {
      operationId: "collabToken",
      summary:
        "Short-lived collaboration credential for one page (EDIT required); absent when realtime collaboration is off",
      responses: { "200": { description: "Token" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/comments/{commentId}/resolve":
    {
      parameters: [workspaceIdRef, idRef("pageId"), idRef("commentId")],
      post: {
        operationId: "resolvePageComment",
        summary:
          "Resolve or reopen a comment thread (session only; service accounts get PROPOSAL_REQUIRED)",
        requestBody: jsonBody({
          type: "object",
          required: ["resolved"],
          properties: { resolved: { type: "boolean" } },
        }),
        responses: { "200": { description: "Updated thread" } },
      },
    },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/export": {
    parameters: [workspaceIdRef, idRef("pageId")],
    get: {
      operationId: "exportKnowledgePage",
      summary: "Single-page Markdown with bundle-compatible frontmatter (VIEW)",
      responses: {
        "200": {
          description: "Markdown",
          content: { "text/markdown": { schema: { type: "string" } } },
        },
      },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/grants": {
    parameters: [workspaceIdRef, idRef("pageId")],
    get: {
      operationId: "listPageGrants",
      summary: "The page's direct grants with resolved subject labels (MANAGE)",
      responses: { "200": { description: "Grants" } },
    },
    post: {
      operationId: "addPageGrant",
      summary: "Add a direct page grant (MANAGE)",
      requestBody: jsonBody({
        type: "object",
        required: ["subjectType", "subjectId", "capability"],
        properties: {
          subjectType: { type: "string" },
          subjectId: { type: "string" },
          capability: {
            type: "string",
            enum: ["VIEW", "COMMENT", "EDIT", "MANAGE"],
          },
          expiresAt: { type: "string", format: "date-time" },
        },
      }),
      responses: { "201": { description: "Grant added" } },
    },
    delete: {
      operationId: "removePageGrant",
      summary: "Remove a page grant (?id=; MANAGE)",
      parameters: [
        { name: "id", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { "204": { description: "Removed" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/reviews": {
    parameters: [workspaceIdRef, idRef("pageId")],
    get: {
      operationId: "listPageReviews",
      summary:
        "The page's review history, pinned to exact revisions; superseded reviews are flagged, never silently dropped",
      responses: { "200": { description: "Reviews" } },
    },
    post: {
      operationId: "requestPageReview",
      summary: "Open a review against the current revision",
      requestBody: jsonBody({
        type: "object",
        required: ["reviewerIds"],
        properties: {
          reviewerIds: { type: "array", items: { type: "string" } },
        },
      }),
      responses: {
        "201": { description: "Review opened" },
        "409": { description: "REVIEW_OPEN — a review is already pending" },
      },
    },
    patch: {
      operationId: "decidePageReview",
      summary:
        "Approve or reject a review (session only; service accounts get PROPOSAL_REQUIRED)",
      requestBody: jsonBody({
        type: "object",
        required: ["decision"],
        properties: {
          decision: { type: "string", enum: ["APPROVE", "REJECT"] },
          revisionId: { type: "string" },
        },
      }),
      responses: { "200": { description: "Updated review" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/revisions": {
    parameters: [workspaceIdRef, idRef("pageId")],
    get: {
      operationId: "listPageRevisions",
      summary:
        "The page's revisions, newest first (what agents and history compare against)",
      responses: { "200": { description: "Revisions" } },
    },
  },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/revisions/{revisionId}/restore":
    {
      parameters: [workspaceIdRef, idRef("pageId"), idRef("revisionId")],
      post: {
        operationId: "restorePageRevision",
        summary:
          "Restore a revision as a new RESTORE revision (history stays append-only; session only)",
        responses: { "201": { description: "The new revision" } },
      },
    },
  "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/share-links": {
    parameters: [workspaceIdRef, idRef("pageId")],
    get: {
      operationId: "listShareLinks",
      summary:
        "The page's share links (MANAGE; full tokens are never stored or returned again)",
      responses: { "200": { description: "Share links" } },
    },
    post: {
      operationId: "createShareLink",
      summary:
        "Create a link; the token is shown once and stored hashed; passcodes are bcrypt-hashed and travel only via POST",
      requestBody: jsonBody({
        type: "object",
        properties: {
          scope: { type: "string", enum: ["VIEW", "COMMENT"] },
          passcode: { type: "string" },
          expiresAt: { type: "string", format: "date-time" },
        },
      }),
      responses: {
        "201": { description: "Created link" },
        "403": {
          description:
            "FORBIDDEN — workspace sharing disabled (admin toggle + deployment flag)",
        },
      },
    },
    delete: {
      operationId: "revokeShareLink",
      summary: "Revoke a link (MANAGE)",
      requestBody: jsonBody({
        type: "object",
        required: ["id"],
        properties: { id: { type: "string" } },
      }),
      responses: { "204": { description: "Revoked" } },
    },
  },
} as const;