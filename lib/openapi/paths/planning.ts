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
const cycleIdRef = {
  name: "cycleId",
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

const param = (name: string) => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string" },
});
const str = { type: "string" },
  flag = { type: "boolean" },
  int = { type: "integer" },
  ids = { type: "array", items: str };
const nullableId = { type: ["string", "null"] };
const projectProperties = {
  name: str,
  summary: str,
  leadId: nullableId,
  startDate: nullableId,
  targetDate: nullableId,
  status: str,
  /** The workspace project status; null clears it. `status` alone still works for older clients. */
  statusId: nullableId,
  initiativeId: nullableId,
  initiativeIds: ids,
  teamIds: ids,
};
const releaseFields = {
  name: str,
  stageId: str,
  pipelineId: str,
  ownerId: nullableId,
  version: nullableId,
  description: str,
  commitSha: nullableId,
  startDate: nullableId,
  targetDate: nullableId,
  archived: flag,
  revision: int,
};
const noteFields = {
  title: str,
  content: str,
  releaseIds: ids,
  rangeFromReleaseId: str,
  rangeToReleaseId: str,
  revision: int,
  archived: flag,
};
const accountFields = {
  name: str,
  domains: ids,
  externalIds: ids,
  size: int,
  logoUrl: str,
  status: { type: "string", enum: ["active", "inactive"] },
  ownerId: nullableId,
  arr: int,
  tier: str,
};
const contactFields = {
  name: str,
  email: { type: "string", format: "email" },
  title: nullableId,
};
const requestFields = {
  body: str,
  issueNumber: int,
  issueId: nullableId,
  projectId: nullableId,
  contactId: nullableId,
  priority: {
    type: "string",
    enum: ["NONE", "LOW", "MEDIUM", "HIGH", "URGENT"],
  },
};
const updateFields = {
  body: str,
  health: { type: "string", enum: ["ON_TRACK", "AT_RISK", "OFF_TRACK"] },
};
const customerParams = [teamIdRef, param("customerId")];
const requestParams = [...customerParams, param("requestId")];
const archivedQuery = { name: "includeArchived", in: "query", schema: flag };
function operation(
  operationId: string,
  summary: string,
  properties?: Record<string, unknown>,
  required: string[] = [],
  code = 200,
) {
  return {
    operationId,
    summary,
    ...(properties
      ? {
          requestBody: jsonBody({
            type: "object",
            properties,
            ...(required.length ? { required } : {}),
          }),
        }
      : {}),
    responses: { [code]: { description: summary } },
  };
}
export const planningPaths = {
  "/api/teams/{teamId}/projects/{projectId}": {
    parameters: [teamIdRef, projectIdRef],
    get: operation("getProject", "Read a project and its visible issues"),
    patch: operation(
      "updateProject",
      "Edit the project and replace its initiative or team links",
      { ...projectProperties, revision: int },
    ),
  },
  "/api/teams/{teamId}/initiatives/{initiativeId}/updates": {
    parameters: [teamIdRef, param("initiativeId")],
    get: {
      ...operation("listInitiativeUpdates", "List initiative updates"),
      parameters: [archivedQuery],
    },
    post: operation(
      "createInitiativeUpdate",
      "Publish initiative health and capture project status",
      updateFields,
      ["body"],
      201,
    ),
    patch: operation(
      "updateInitiativeUpdate",
      "Edit, archive or restore a health update",
      { ...updateFields, id: str, expectedUpdatedAt: str, archived: flag },
      ["id"],
    ),
  },
  "/api/teams/{teamId}/customers": {
    parameters: [teamIdRef],
    get: {
      ...operation(
        "listCustomers",
        "List customer accounts and their visible requests",
      ),
      parameters: [archivedQuery],
    },
    post: operation(
      "createCustomer",
      "Create a customer account",
      accountFields,
      ["name"],
      201,
    ),
  },
  "/api/teams/{teamId}/customers/{customerId}": {
    parameters: customerParams,
    get: operation("getCustomer", "Read contacts and request history"),
    patch: operation("updateCustomer", "Edit or archive a customer account", {
      ...accountFields,
      archived: flag,
    }),
  },
  "/api/teams/{teamId}/customers/{customerId}/contacts": {
    parameters: customerParams,
    post: operation("createCustomerContact", "Add a contact", contactFields, [
      "name",
      "email",
    ]),
  },
  "/api/teams/{teamId}/customers/{customerId}/contacts/{contactId}": {
    parameters: [...customerParams, param("contactId")],
    patch: operation("updateCustomerContact", "Edit a contact", contactFields, [
      "name",
      "email",
    ]),
    delete: operation(
      "deleteCustomerContact",
      "Remove a contact",
      undefined,
      [],
      204,
    ),
  },
  "/api/teams/{teamId}/customers/{customerId}/requests": {
    parameters: customerParams,
    post: operation(
      "createCustomerRequest",
      "Add a customer request",
      requestFields,
      ["body"],
    ),
  },
  "/api/teams/{teamId}/customers/{customerId}/requests/{requestId}": {
    parameters: requestParams,
    patch: operation(
      "updateCustomerRequest",
      "Edit a request or publish a progress update",
      {
        ...requestFields,
        revision: int,
        archived: flag,
        message: str,
        publish: flag,
        status: {
          type: "string",
          enum: ["OPEN", "PLANNED", "IN_PROGRESS", "DELIVERED", "DECLINED"],
        },
      },
      ["revision"],
    ),
    delete: operation(
      "deleteCustomerRequest",
      "Remove a customer request",
      undefined,
      [],
      204,
    ),
  },
  "/api/teams/{teamId}/customers/{customerId}/requests/{requestId}/updates/{updateId}": {
    parameters:[...requestParams,param("updateId")],
    patch:operation("editCustomerProgress","Withdraw a published update or correct it with a replacement message",
      {action:{type:"string",enum:["correct","withdraw"]},revision:int,message:str,status:str},["action","revision"]),
  },
  "/api/teams/{teamId}/customers/{customerId}/requests/{requestId}/share": {
    parameters: requestParams,
    post: operation(
      "shareCustomerProgress",
      "Rotate a progress link for 1 to 90 days or pass null to revoke it",
      { days: { type: ["integer", "null"], minimum: 1, maximum: 90 } },
      ["days"],
    ),
  },
  "/api/customer-progress": {
    post: {
      ...operation(
        "readPublishedProgress",
        "Read published messages with a progress link token",
        { token: str },
        ["token"],
      ),
      security: [],
    },
  },
  "/api/teams/{teamId}/releases/pipelines/{pipelineId}": {
    parameters: [teamIdRef, param("pipelineId")],
    patch: operation(
      "configureReleasePipeline",
      "Configure delivery schedules, deployment events and rollover",
      {
        name: str,
        type: { type: "string", enum: ["continuous", "scheduled"] },
        environment: nullableId,
        defaultOwnerId: nullableId,
        intervalDays: { type: ["integer", "null"] },
        nextReleaseAt: nullableId,
        autoNotes: flag,
        production: flag,
        rollover: flag,
      },
    ),
  },
  "/api/teams/{teamId}/releases/pipelines/{pipelineId}/notes": {
    parameters: [teamIdRef, param("pipelineId")],
    post: operation(
      "createReleaseNote",
      "Write notes for a release or a continuous delivery range",
      noteFields,
      ["content"],
      201,
    ),
    patch: operation(
      "updateReleaseNote",
      "Edit a release note with replacement content or unique text matches",
      {
        ...noteFields,
        id: str,
        patch: {
          type: "array",
          items: {
            type: "object",
            required: ["find", "replace"],
            properties: { find: str, replace: str },
          },
        },
      },
      ["id"],
    ),
  },
  "/api/teams/{teamId}/cycles/{cycleId}/archive": {
    parameters: [
      teamIdRef,
      {
        name: "cycleId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    post: {
      operationId: "archiveCycle",
      summary: "Archive a cycle without unlinking issues (admin)",
      responses: { "200": { description: "Archived cycle" } },
    },
    delete: {
      operationId: "restoreCycle",
      summary: "Restore an archived cycle (admin)",
      responses: { "200": { description: "Restored cycle" } },
    },
  },
  "/api/teams/{teamId}/cycles/{cycleId}": {
    parameters: [cycleIdRef],
    get: {
      operationId: "getCycle",
      summary: "One cycle with its issues",
      responses: { "200": { description: "Cycle" } },
    },
    patch: {
      operationId: "updateCycle",
      summary:
        "Edit a cycle: name, dates, capacity, exceptional dates, or make it active (starts it today when it is still ahead)",
      requestBody: jsonBody({
        type: "object",
        properties: {
          name: { type: "string" },
          startDate: { type: "string", format: "date-time" },
          endDate: { type: "string", format: "date-time" },
          isActive: { type: "boolean" },
          capacityPoints: { type: "integer", nullable: true },
          exceptionDates: {
            type: "array",
            items: { type: "string", format: "date-time" },
          },
        },
      }),
      responses: { "200": { description: "Updated cycle" } },
    },
    delete: {
      operationId: "deleteCycle",
      summary: "Delete a cycle; its issues are kept (admin)",
      responses: { "200": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/cycles/{cycleId}/pause": {
    parameters: [cycleIdRef],
    post: {
      operationId: "pauseCycle",
      summary: "Pause the active cycle until it is resumed (members and above)",
      responses: { "200": { description: "Paused cycle" } },
    },
  },
  "/api/teams/{teamId}/cycles/{cycleId}/resume": {
    parameters: [cycleIdRef],
    post: {
      operationId: "resumeCycle",
      summary:
        "Resume a paused cycle; its end date moves out by the pause (members and above)",
      responses: { "200": { description: "Resumed cycle" } },
    },
  },
  "/api/teams/{teamId}/cycles/{cycleId}/history": {
    parameters: [cycleIdRef],
    get: {
      operationId: "cycleHistory",
      summary:
        "The scope history as recorded: scope events, the rollover decision at the cycle's boundary, and the burndown, workload and completion replayed from them",
      responses: { "200": { description: "Scope history" } },
    },
  },
  "/api/teams/{teamId}/projects/{projectId}/archive": {
    parameters: [
      teamIdRef,
      {
        name: "projectId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    post: {
      operationId: "archiveProject",
      summary: "Archive a project without unlinking issues (admin)",
      responses: { "200": { description: "Archived project" } },
    },
    delete: {
      operationId: "restoreProject",
      summary: "Restore an archived project (admin)",
      responses: { "200": { description: "Restored project" } },
    },
  },

  "/api/teams/{teamId}/cycles": {
    parameters: [teamIdRef],
    get: {
      operationId: "listCycles",
      parameters: [
        {
          name: "archived",
          in: "query",
          schema: { type: "string", enum: ["1"] },
        },
      ],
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
          isActive: { type: "boolean" },
          capacityPoints: { type: "integer", nullable: true },
          exceptionDates: {
            type: "array",
            items: { type: "string", format: "date-time" },
          },
        },
      }),
      responses: { "201": { description: "Created cycle" } },
    },
  },
  "/api/teams/{teamId}/projects": {
    parameters: [teamIdRef],
    get: {
      operationId: "listProjects",
      parameters: [
        {
          name: "archived",
          in: "query",
          schema: { type: "string", enum: ["1"] },
        },
      ],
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
        properties: projectProperties,
      }),
      responses: { "201": { description: "Created project" } },
    },
  },
  "/api/teams/{teamId}/projects/{projectId}/updates": {
    parameters: [teamIdRef, projectIdRef],
    get: {
      operationId: "listProjectUpdates",
      parameters: [
        { in: "query", name: "includeArchived", schema: { type: "boolean" } },
      ],
      summary: "The project's status updates",
      responses: { "200": { description: "Updates" } },
    },
    patch: {
      operationId: "changeProjectUpdate",
      summary: "Edit, archive or restore a project update",
      requestBody: jsonBody({
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string" },
          body: { type: "string" },
          health: { type: "string" },
          archived: { type: "boolean" },
          expectedUpdatedAt: { type: "string", format: "date-time" },
        },
      }),
      responses: {
        "200": { description: "Saved project update" },
        "409": { description: "Stale update" },
      },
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
      parameters: [
        archivedQuery,
        { name: "issueId", in: "query", schema: str },
      ],
      summary: "The team's pipelines, ordered stages and releases",
      responses: { "200": { description: "Releases" } },
    },
    post: {
      operationId: "createRelease",
      summary: "Create a release (members and above)",
      requestBody: jsonBody({
        type: "object",
        required: ["name"],
        properties: releaseFields,
      }),
      responses: { "201": { description: "Created release" } },
    },
    put: {
      operationId: "updateReleaseCollection",
      summary: "Assign or clear an issue release",
      requestBody: jsonBody({
        type: "object",
        required: ["issueId", "releaseId"],
        properties: {
          issueId: str,
          releaseId: nullableId,
          stageId: nullableId,
        },
      }),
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
    get: operation("getRelease", "Read release history and visible issues"),
    patch: operation(
      "updateRelease",
      "Change a release or archive it",
      releaseFields,
    ),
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
      parameters: [
        { in: "query", name: "groups", schema: { type: "boolean" } },
        { in: "query", name: "includeArchived", schema: { type: "boolean" } },
      ],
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
          isGroup: { type: "boolean" },
        },
      }),
      responses: { "201": { description: "Created label" } },
    },
    patch: {
      operationId: "updateLabel",
      summary:
        "Edit a label or retire or restore a label and its group members",
      requestBody: jsonBody({
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          group: { type: "string" },
          color: { type: "string" },
          retired: { type: "boolean" },
        },
      }),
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
  "/api/teams/{teamId}/project-states": {
    parameters: [teamIdRef],
    get: {
      operationId: "listProjectStates",
      parameters: [archivedQuery],
      summary:
        "The workspace's project statuses in flow order (?includeArchived=1 adds the archived ones)",
      responses: { "200": { description: "Project statuses" } },
    },
    post: {
      operationId: "createProjectState",
      summary: "Add a project status to the workspace (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        required: ["name", "type"],
        properties: {
          name: { type: "string", maxLength: 40 },
          type: {
            type: "string",
            enum: ["backlog", "planned", "started", "paused", "completed", "canceled"],
          },
          color: { type: "string" },
          description: { type: ["string", "null"], maxLength: 256 },
          indefinite: flag,
        },
      }),
      responses: {
        "201": { description: "Created status" },
        "400": { description: "A status with that name already exists" },
      },
    },
    put: {
      operationId: "reorderProjectStates",
      summary: "Reorder project statuses, keeping the types grouped (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        required: ["order"],
        properties: { order: ids },
      }),
      responses: { "204": { description: "Reordered" } },
    },
  },
  "/api/teams/{teamId}/project-states/{stateId}": {
    parameters: [teamIdRef, param("stateId")],
    patch: {
      operationId: "updateProjectState",
      summary:
        "Rename, recolor, explain or retype. A new type re-derives the category of every project in it (ADMIN)",
      requestBody: jsonBody({
        type: "object",
        properties: {
          name: { type: "string", maxLength: 40 },
          type: {
            type: "string",
            enum: ["backlog", "planned", "started", "paused", "completed", "canceled"],
          },
          color: { type: "string" },
          description: { type: ["string", "null"], maxLength: 256 },
          indefinite: flag,
        },
      }),
      responses: { "200": { description: "Updated status" } },
    },
    delete: {
      operationId: "archiveProjectState",
      summary:
        "Archive a status. ?moveTo=<stateId> takes its active projects and is required when it has any (ADMIN)",
      responses: {
        "200": { description: "{ archived, moved, moveTo }" },
        "409": { description: "Active projects use it and no replacement was given" },
      },
    },
  },
  "/api/teams/{teamId}/project-states/{stateId}/restore": {
    parameters: [teamIdRef, param("stateId")],
    post: {
      operationId: "restoreProjectState",
      summary: "Bring an archived project status back (ADMIN)",
      responses: { "200": { description: "Restored status" } },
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
      summary: "Shared team views and the caller’s private views",
      responses: { "200": { description: "Views" } },
    },
    post: {
      operationId: "createView",
      summary: "Save a view (members and above)",
      requestBody: jsonBody({
        type: "object",
        required: ["name", "filterJson"],
        properties: {
          name: { type: "string", maxLength: 80 },
          filterJson: { type: "object", additionalProperties: true },
          shared: { type: "boolean" },
          pinned: { type: "boolean" },
          layout: { type: "string", enum: ["LIST", "BOARD"] },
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
