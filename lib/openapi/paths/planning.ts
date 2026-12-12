/**
 * Planning routes: cycles, projects, phases, releases, initiatives, labels,
 * workflow statuses, members, saved views, and the legacy documents surface.
 */
import { jsonBody, teamIdRef } from "../schemas";

const projectIdRef = {
  name: "projectId",
  in: "path",
  required: true,
  schema: { type: "string" },
} as const;
const phaseIdRef = {
  name: "phaseId",
  in: "path",
  required: true,
  schema: { type: "string" },
} as const;

export const planningPaths = {
  "/api/teams/{teamId}/cycles": {
    parameters: [teamIdRef],
    get: {
      operationId: "listCycles",
      summary: "The team's cycles",
      responses: { "200": { description: "Cycles" } },
    },
    post: {
      operationId: "createCycle",
      summary: "Create a cycle (members and above)",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          startDate: { type: "string", format: "date-time" },
          endDate: { type: "string", format: "date-time" },
        },
      }),
      responses: { "201": { description: "Created cycle" } },
    },
  },
  "/api/teams/{teamId}/projects": {
    parameters: [teamIdRef],
    get: {
      operationId: "listProjects",
      summary: "The team's projects (with rolled-up progress and health)",
      responses: { "200": { description: "Projects" } },
    },
    post: {
      operationId: "createProject",
      summary:
        "Create a project with optional startDate/targetDate (start after target is rejected)",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          startDate: { type: "string", format: "date-time" },
          targetDate: { type: "string", format: "date-time" },
        },
      }),
      responses: { "201": { description: "Created project" } },
    },
  },
  "/api/teams/{teamId}/projects/{projectId}/updates": {
    parameters: [teamIdRef, projectIdRef],
    get: {
      operationId: "listProjectUpdates",
      summary: "The project's status updates",
      responses: { "200": { description: "Updates" } },
    },
    post: {
      operationId: "addProjectUpdate",
      summary: "Post a project update",
      requestBody: jsonBody({
        type: "object",
        required: ["body"],
        properties: { body: { type: "string" }, health: { type: "string" } },
      }),
      responses: { "201": { description: "Created update" } },
    },
  },
  "/api/teams/{teamId}/projects/{projectId}/phases": {
    parameters: [teamIdRef, projectIdRef],
    get: {
      operationId: "listPhases",
      summary:
        "The project's ordered phases with requirement stats (404 while VERK_PHASES is off)",
      responses: { "200": { description: "Phases" } },
    },
    post: {
      operationId: "createPhase",
      summary: "Create a phase (members and above)",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          goal: { type: "string" },
          startDate: { type: "string", format: "date-time" },
          endDate: { type: "string", format: "date-time" },
        },
      }),
      responses: { "201": { description: "Created phase" } },
    },
  },
  "/api/teams/{teamId}/projects/{projectId}/phases/analytics": {
    parameters: [teamIdRef, projectIdRef],
    get: {
      operationId: "phaseAnalytics",
      summary:
        "Scope, overdue, readiness, approvals, drift and milestones per phase",
      responses: { "200": { description: "Phase analytics" } },
    },
  },
  "/api/teams/{teamId}/projects/{projectId}/phases/from-template": {
    parameters: [teamIdRef, projectIdRef],
    post: {
      operationId: "instantiatePhaseTemplate",
      summary:
        "Copy a workspace phase template into this project as independent phases (members and above)",
      requestBody: jsonBody({
        type: "object",
        properties: { templateId: { type: "string" } },
      }),
      responses: { "201": { description: "Phases created from the template" } },
    },
  },
  "/api/teams/{teamId}/projects/{projectId}/phases/{phaseId}": {
    parameters: [teamIdRef, projectIdRef, phaseIdRef],
    get: {
      operationId: "getPhaseReport",
      summary:
        "Gate evaluation, baseline drift, approvals and requirement stats",
      responses: { "200": { description: "Phase report" } },
    },
    patch: {
      operationId: "updatePhase",
      summary: "Edit goal, dates or order (members and above)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated phase" } },
    },
    post: {
      operationId: "phaseAction",
      summary:
        "transition / approval / satisfy / addRequirement / removeRequirement; gates evaluate up front, override needs admin + reason",
      requestBody: jsonBody({
        type: "object",
        required: ["action"],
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
      }),
      responses: {
        "200": { description: "Action applied" },
        "409": {
          description:
            "GATE_BLOCKED — blockers listed; override needs admin + reason",
        },
      },
    },
    delete: {
      operationId: "deletePhase",
      summary: "Delete a phase (admin-only danger zone)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/releases": {
    parameters: [teamIdRef],
    get: {
      operationId: "listReleases",
      summary: "The team's pipelines, ordered stages and releases",
      responses: { "200": { description: "Releases" } },
    },
    post: {
      operationId: "createRelease",
      summary: "Create a release (members and above)",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          pipelineStageId: { type: "string" },
        },
      }),
      responses: { "201": { description: "Created release" } },
    },
    put: {
      operationId: "updateReleaseCollection",
      summary: "Collection update (reorder stages or rename a pipeline)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated" } },
    },
  },
  "/api/teams/{teamId}/releases/{releaseId}": {
    parameters: [
      teamIdRef,
      {
        name: "releaseId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    delete: {
      operationId: "deleteRelease",
      summary:
        "Delete a release; issue links cascade, issues stay (members and above)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/initiatives": {
    parameters: [teamIdRef],
    get: {
      operationId: "listInitiatives",
      summary:
        "The team's initiatives (nesting, rolled-up projects, health, key results)",
      responses: { "200": { description: "Initiatives" } },
    },
    post: {
      operationId: "createInitiative",
      summary: "Create an initiative (members and above)",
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
      operationId: "updateInitiative",
      summary: "Update an initiative (?id=; members and above)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated initiative" } },
    },
    delete: {
      operationId: "deleteInitiative",
      summary: "Delete an initiative (?id=; members and above)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/labels": {
    parameters: [teamIdRef],
    get: {
      operationId: "listLabels",
      summary: "The team's labels (with optional groups)",
      responses: { "200": { description: "Labels" } },
    },
    post: {
      operationId: "createLabel",
      summary: "Create a label (members and above)",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          color: { type: "string" },
          group: { type: "string" },
        },
      }),
      responses: { "201": { description: "Created label" } },
    },
    patch: {
      operationId: "updateLabel",
      summary: "Rename, recolor or regroup a label (?id=)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated label" } },
    },
    delete: {
      operationId: "deleteLabel",
      summary: "Delete a label (?id=)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/statuses": {
    parameters: [teamIdRef],
    get: {
      operationId: "listStatuses",
      summary:
        "The team's workflow statuses in board order, each with its type and color",
      responses: { "200": { description: "Statuses" } },
    },
    post: {
      operationId: "createStatus",
      summary: "Add a workflow status (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        required: ["name", "type"],
        properties: {
          name: { type: "string" },
          type: { type: "string" },
          color: { type: "string" },
        },
      }),
      responses: { "201": { description: "Created status" } },
    },
    put: {
      operationId: "reorderStatuses",
      summary: "Reorder statuses within a type (ADMIN)",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated order" } },
    },
  },
  "/api/teams/{teamId}/statuses/{statusId}": {
    parameters: [
      teamIdRef,
      {
        name: "statusId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    patch: {
      operationId: "updateStatus",
      summary: "Rename or recolor (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        properties: { name: { type: "string" }, color: { type: "string" } },
      }),
      responses: { "200": { description: "Updated status" } },
    },
    delete: {
      operationId: "deleteStatus",
      summary:
        "Delete by moving its issues to another status of the same type (ADMIN)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/members": {
    parameters: [teamIdRef],
    get: {
      operationId: "listMembers",
      summary: "The team's members with roles",
      responses: { "200": { description: "Members" } },
    },
  },
  "/api/teams/{teamId}/views": {
    parameters: [teamIdRef],
    get: {
      operationId: "listViews",
      summary: "Saved views (layout + filter)",
      responses: { "200": { description: "Views" } },
    },
    post: {
      operationId: "createView",
      summary: "Save a view (members and above)",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          filter: { type: "string" },
          layout: { type: "object", additionalProperties: true },
        },
      }),
      responses: { "201": { description: "Created view" } },
    },
  },
  "/api/teams/{teamId}/views/{viewId}": {
    parameters: [
      teamIdRef,
      {
        name: "viewId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    patch: {
      operationId: "updateView",
      summary: "Rename, edit or pin a view",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "200": { description: "Updated view" } },
    },
    delete: {
      operationId: "deleteView",
      summary: "Delete a view",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/documents": {
    parameters: [teamIdRef],
    get: {
      operationId: "listTeamDocuments",
      summary:
        "The team's documents (also cached for offline reading); filtered through the knowledge policy",
      responses: { "200": { description: "Documents" } },
    },
    post: {
      operationId: "createTeamDocument",
      summary: "Create a document (members and above)",
      requestBody: jsonBody({
        type: "object",
        required: ["title"],
        properties: { title: { type: "string" }, body: { type: "string" } },
      }),
      responses: { "201": { description: "Created document" } },
    },
  },
  "/api/teams/{teamId}/documents/{documentId}": {
    parameters: [
      teamIdRef,
      {
        name: "documentId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    get: {
      operationId: "getTeamDocument",
      summary: "One document (knowledge policy applies)",
      responses: { "200": { description: "Document" } },
    },
    put: {
      operationId: "saveTeamDocument",
      summary:
        "Save with baseBody for a server three-way merge; 409 only on a true same-line conflict — the offline outbox's documentSave op targets this",
      requestBody: jsonBody({
        type: "object",
        required: ["body", "baseBody"],
        properties: { body: { type: "string" }, baseBody: { type: "string" } },
      }),
      responses: {
        "200": { description: "Saved document" },
        "409": { description: "CONFLICT — the current row is in the body" },
      },
    },
    delete: {
      operationId: "deleteTeamDocument",
      summary: "Delete a document",
      requestBody: jsonBody({
        type: "object",
        properties: { baseBody: { type: "string" } },
      }),
      responses: { "204": { description: "Deleted" } },
    },
  },
} as const;
