/**
 * Issue routes: the work-item surface under /api/teams/{teamId}/issues.
 * Coverage is enforced by tests/unit/openapi-coverage.test.ts.
 */
import { issueIdRef, jsonBody, teamIdRef } from "../schemas";

export const issuePaths = {
  "/api/teams/{teamId}/issues/{issueId}/triage":{
    parameters:[teamIdRef,issueIdRef],
    post:{operationId:"decideTriage",summary:"Accept, decline, snooze or mark a waiting issue as a duplicate",
      requestBody:jsonBody({type:"object",required:["action","revision"],properties:{
        action:{type:"string",enum:["accept","decline","snooze","duplicate"]},revision:{type:"integer",minimum:0},
        canonical:{type:"string",description:"Issue number or team identifier for duplicate decisions"},
        until:{type:"string",description:"1h, 1d, 1w or an ISO timestamp with zone for snooze decisions"},
      }}),
      responses:{"200":{description:"Applied decision"},"409":{description:"Queue item changed"}}},
  },
  "/api/teams/{teamId}/issues/{issueId}/move":{
    parameters:[teamIdRef,issueIdRef],
    post:{operationId:"moveIssue",summary:"Preview or confirm an issue move in an authenticated user session",
      requestBody:jsonBody({type:"object",required:["action","input"],properties:{
        action:{type:"string",enum:["preview","move"]},input:{type:"object",required:["targetTeamId"],properties:{
          targetTeamId:{type:"string"},revision:{type:"integer"},acknowledgedPlan:{type:"string",description:"Unchanged plan returned by preview"},
        }},
      }}),
      responses:{"200":{description:"Move plan or destination"},"409":{description:"Preview changed or blocked"}}},
  },
  "/api/teams/{teamId}/notifications/desktop":{
    parameters:[teamIdRef],
    get:{operationId:"desktopNotifications",summary:"Read a session's desktop notification count and cursor",
      parameters:[{in:"query",name:"at",schema:{type:"string",format:"date-time"}},{in:"query",name:"id",schema:{type:"string"}}],
      responses:{"200":{description:"Delivery count and next cursor"}}},
  },
  "/api/teams/{teamId}/issues": {
    parameters: [teamIdRef],
    get: {
      operationId: "listIssues",
      summary:
        "A page of issues; filter=<json> takes the same filter tree as saved views",
      parameters: [
        {
          name: "take",
          in: "query",
          schema: { type: "integer", maximum: 100 },
        },
        { name: "cursor", in: "query", schema: { type: "string" } },
        { name: "search", in: "query", schema: { type: "string" } },
        {
          name: "filter",
          in: "query",
          schema: { type: "string" },
          description: "JSON filter tree (groups of rules)",
        },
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
      summary: "Create an issue (members and above)",
      requestBody: jsonBody({ $ref: "#/components/schemas/IssueInput" }),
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
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "getIssue",
      summary: "One issue by id",
      responses: { "200": { description: "Issue" } },
    },
    patch: {
      operationId: "updateIssue",
      summary:
        "Update an issue; If-Match refuses to overwrite a newer revision",
      parameters: [
        {
          name: "If-Match",
          in: "header",
          schema: { type: "string" },
          description: "Quoted optimistic-concurrency revision",
        },
      ],
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: {
        "200": { description: "Updated issue" },
        "409": {
          description: "Revision conflict (the current issue is in the body)",
        },
      },
    },
    delete: {
      operationId: "deleteIssue",
      summary: "Delete an issue for good",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/issues/bulk": {
    parameters: [teamIdRef],
    post: {
      operationId: "bulkIssues",
      summary:
        "Apply one action to up to 200 issues; always 200 with per-id results",
      requestBody: jsonBody({
        type: "object",
        required: ["ids"],
        properties: {
          ids: { type: "array", items: { type: "string" }, maxItems: 200 },
          action: {
            type: "string",
            enum: ["update", "archive", "restore", "delete"],
          },
          patch: { type: "object", additionalProperties: true },
        },
      }),
      responses: {
        "200": { description: "{ ok: string[], failed: { id, error }[] }" },
      },
    },
  },
  "/api/teams/{teamId}/issues/similar": {
    parameters: [teamIdRef],
    get: {
      operationId: "similarIssues",
      summary: "Issues that look like a title, best match first",
      parameters: [
        {
          name: "title",
          in: "query",
          required: true,
          schema: { type: "string" },
        },
        { name: "exclude", in: "query", schema: { type: "string" } },
      ],
      responses: { "200": { description: "Similar issues" } },
    },
  },
  "/api/teams/{teamId}/issues/sync": {
    parameters: [teamIdRef],
    post:{operationId:"pullIssuePage",summary:"Page by server timestamp and issue ID and reconcile authorized cache keys",
      requestBody:jsonBody({type:"object",required:["since"],properties:{
        since:{type:"string",format:"date-time"},through:{type:"string",format:"date-time"},
        cachedIds:{type:"array",maxItems:500,items:{type:"string"}},
        after:{type:"object",required:["at","id"],properties:{at:{type:"string",format:"date-time"},id:{type:"string"}}},
      }}),responses:{"200":{description:"Changed issues, revoked keys and continuation cursor"}}},
    get: {
      operationId: "syncIssues",
      summary:
        "Incremental pull for offline clients (issues changed since a cursor)",
      parameters: [{ name: "since", in: "query", schema: { type: "string" } }],
      responses: {
        "200": { description: "Changed issues and the next cursor" },
      },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/activity": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "listIssueActivity",
      summary: "The issue's activity timeline",
      parameters:[
        {in:"query",name:"view",schema:{type:"string",enum:["changes","timeline"]}},
        {in:"query",name:"beforeAt",schema:{type:"string",format:"date-time"}},
        {in:"query",name:"beforeId",schema:{type:"string"}},
        {in:"query",name:"beforeKind",schema:{type:"string",enum:["discussion","change"]}},
      ],
      responses: { "200": { description: "Activity entries" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/archive": {
    parameters: [teamIdRef, issueIdRef],
    post: {
      operationId: "archiveIssue",
      summary:
        "Archive an issue (kept until somebody deletes it; restorable any time)",
      responses: { "200": { description: "Archived issue" } },
    },
    delete: {
      operationId: "restoreIssue",
      summary: "Restore an archived issue",
      responses: { "200": { description: "Restored issue" } },
    },
  },
  "/api/teams/{teamId}/issues/deleted": {
    parameters: [teamIdRef],
    get: {
      operationId: "listDeletedIssues",
      summary:
        "Recently deleted issues: the ones still inside their 30-day recovery window, with the days left to restore each (members and above)",
      responses: { "200": { description: "Deleted issues" } },
    },
  },
  "/api/teams/{teamId}/issues/deleted/{issueId}/restore": {
    parameters: [teamIdRef, issueIdRef],
    post: {
      operationId: "restoreDeletedIssue",
      summary:
        "Restore a deleted issue as it was, with its comments, files, links, relations, subscribers and sub-issues (admins, or whoever deleted it)",
      responses: { "200": { description: "Restored issue" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/schedule": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "getIssueSchedule",
      summary: "My reminders and the shared recurrence rule",
      responses: { "200": { description: "Schedule with revision numbers" } },
    },
    post: {
      operationId: "changeIssueSchedule",
      summary:
        "Manage personal reminders or the issue’s shared repeating schedule",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["action"],
              properties: {
                action: {
                  type: "string",
                  enum: [
                    "remind",
                    "reschedule",
                    "cancel",
                    "repeat",
                    "pause",
                    "resume",
                    "stop",
                  ],
                },
                id: { type: "string" },
                revision: { type: "integer", minimum: 0 },
                note: { type: "string", maxLength: 500 },
                at: { type: "string", format: "date-time" },
                endsAt: { type: "string", format: "date-time" },
                frequency: {
                  type: "string",
                  enum: ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"],
                },
                every: { type: "integer", minimum: 1, maximum: 365 },
                timeZone: { type: "string" },
              },
            },
          },
        },
      },
      responses: {
        "200": { description: "Updated schedule" },
        "400": { description: "Invalid schedule" },
        "409": { description: "Revision changed" },
      },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/attachments": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "listAttachments",
      summary: "The issue's attachments",
      responses: { "200": { description: "Attachments" } },
    },
    post: {
      operationId: "uploadAttachment",
      summary:
        "Upload (10 MB, 25 per issue; real bytes must match the type; guests cannot upload)",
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
      responses: { "201": { description: "Attachment" } },
    },
    delete: {
      operationId: "deleteAttachment",
      summary: "Delete (uploader or admin)",
      responses: { "204": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/comments": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "listComments",
      summary: "The issue's discussion",
      responses: { "200": { description: "Comments" } },
    },
    post: {
      operationId: "addComment",
      summary: "Post a comment",
      requestBody: jsonBody({
        type: "object",
        required: ["body"],
        properties: { body: { type: "string" }, parentId: { type: "string" } },
      }),
      responses: { "201": { description: "Comment" } },
    },
    patch: {
      operationId: "changeComment",
      summary: "Edit a comment or resolve or reopen a thread",
      requestBody: jsonBody({
        type: "object",
        required: ["action", "commentId"],
        properties: {
          action: { type: "string", enum: ["edit", "resolve", "reopen"] },
          commentId: { type: "string" },
          body: { type: "string" },
          resolvingCommentId: { type: "string" },
          expectedUpdatedAt: { type: "string", format: "date-time" },
        },
      }),
      responses: {
        "200": { description: "Updated comment" },
        "409": { description: "Comment changed since it was loaded" },
      },
    },
    delete: {
      operationId: "deleteComment",
      summary: "Delete a comment (author or admin)",
      requestBody: jsonBody({
        type: "object",
        required: ["commentId"],
        properties: { commentId: { type: "string" } },
      }),
      responses: { "200": { description: "Deleted" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/labels": {
    parameters: [teamIdRef, issueIdRef],
    patch: {
      operationId: "changeIssueLabels",
      summary: "Add or remove issue labels atomically",
      requestBody: jsonBody({
        type: "object",
        properties: {
          addedLabelIds: { type: "array", items: { type: "string" } },
          removedLabelIds: { type: "array", items: { type: "string" } },
        },
      }),
      responses: { "200": { description: "Saved labels" } },
    },
    put: {
      operationId: "setIssueLabels",
      summary: "Replace the issue's label set (the complete desired set)",
      requestBody: jsonBody({
        type: "object",
        required: ["labelIds"],
        properties: { labelIds: { type: "array", items: { type: "string" } } },
      }),
      responses: { "200": { description: "Issue labels" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/links": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "listIssueLinks",
      summary: "External links (GitHub/GitLab pull requests, Sentry)",
      responses: { "200": { description: "Links" } },
    },
    post: {
      operationId: "addIssueLink",
      summary: "Attach an external link",
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: { "201": { description: "Link" } },
    },
    delete: {
      operationId: "deleteIssueLink",
      summary: "Remove a link (?id=)",
      responses: { "204": { description: "Removed" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/presence": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "issuePresence",
      summary: "Who is viewing the issue now",
      responses: { "200": { description: "Present users" } },
    },
    post: {
      operationId: "heartbeatPresence",
      summary: "Heartbeat: the caller is viewing the issue",
      responses: { "200": { description: "Presence recorded" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/reactions": {
    parameters: [teamIdRef, issueIdRef],
    post: {
      operationId: "toggleReaction",
      summary:
        "Toggle or set a comment reaction (active: absent = toggle, present = idempotent)",
      requestBody: jsonBody({
        type: "object",
        required: ["commentId", "emoji"],
        properties: {
          commentId: { type: "string" },
          emoji: { type: "string" },
          active: { type: "boolean" },
        },
      }),
      responses: { "200": { description: "Reaction state" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/relations": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "listRelations",
      summary: "The issue's relations",
      responses: { "200": { description: "Relations" } },
    },
    post: {
      operationId: "addRelation",
      summary:
        "Link two issues (loops and self-relations rejected; DUPLICATE cancels the duplicate and moves its watchers)",
      requestBody: jsonBody({
        type: "object",
        required: ["type", "toIssueId"],
        properties: { type: { type: "string" }, toIssueId: { type: "string" } },
      }),
      responses: { "201": { description: "Relation" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/relations/{relationId}": {
    parameters: [
      teamIdRef,
      issueIdRef,
      {
        name: "relationId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    delete: {
      operationId: "removeRelation",
      summary: "Remove a relation",
      responses: { "204": { description: "Removed" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/sub-issues": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "listSubIssues",
      summary: "Parent, live sub-issues, and how many are finished",
      responses: { "200": { description: "Sub-issue tree" } },
    },
    post: {
      operationId: "createSubIssue",
      summary:
        "Create a sub-issue (project, cycle and labels inherited per team settings)",
      requestBody: jsonBody({ $ref: "#/components/schemas/IssueInput" }),
      responses: { "201": { description: "Created sub-issue" } },
    },
    put: {
      operationId: "setParentIssue",
      summary: "Set or clear the parent (up to 8 levels)",
      requestBody: jsonBody({
        type: "object",
        properties: { parentId: { type: ["string", "null"] } },
      }),
      responses: { "200": { description: "Updated issue" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/subscription": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "getSubscription",
      summary: "Is the caller subscribed",
      responses: { "200": { description: "Subscription state" } },
    },
    post: {
      operationId: "subscribe",
      summary: "Subscribe to the issue",
      responses: { "200": { description: "Subscribed" } },
    },
    delete: {
      operationId: "unsubscribe",
      summary: "Unsubscribe",
      responses: { "204": { description: "Unsubscribed" } },
    },
  },
  "/api/teams/{teamId}/issues/{issueId}/summary": {
    parameters: [teamIdRef, issueIdRef],
    get: {
      operationId: "summarizeIssue",
      summary: "AI summary (or a plain extract without AI_API_KEY); read-only",
      responses: { "200": { description: "Summary" } },
    },
  },
} as const;
