/**
 * Team operations: analytics, exports, insights, GraphQL, live events, drafts,
 * notifications, inbound intake, search, and the coding-agent surface.
 */
import { jsonBody, teamIdRef } from "../schemas";

export const teamPaths = {
  "/api/teams/{teamId}/analytics": {
    parameters: [teamIdRef],
    get: {
      operationId: "getTeamAnalytics",
      summary:
        "WIP, throughput, cycle time, aging, SLA (daily snapshots) plus live project risk, capacity and a forecast",
      parameters: [
        {
          name: "days",
          in: "query",
          schema: { type: "integer", maximum: 365 },
        },
      ],
      responses: { "200": { description: "Historical analytics" } },
    },
  },
  "/api/teams/{teamId}/export": {
    parameters: [teamIdRef],
    get: {
      operationId: "exportIssues",
      summary:
        "Download every issue as CSV or JSON (members and above; guests cannot export; capped at 20,000 rows, X-Truncated: 1 says when)",
      parameters: [
        {
          name: "format",
          in: "query",
          schema: { type: "string", enum: ["csv", "json"] },
        },
        { name: "archived", in: "query", schema: { type: "string" } },
      ],
      responses: { "200": { description: "Attachment download" } },
    },
  },
  "/api/teams/{teamId}/export/analytics": {
    parameters: [teamIdRef],
    get: {
      operationId: "exportAnalytics",
      summary:
        "The analytics series and reports as a download (CSV: one row per snapshot day; JSON: the dashboard payload)",
      parameters: [
        {
          name: "format",
          in: "query",
          schema: { type: "string", enum: ["csv", "json"] },
        },
        { name: "days", in: "query", schema: { type: "integer" } },
      ],
      responses: { "200": { description: "Attachment download" } },
    },
  },
  "/api/teams/{teamId}/export/linear": {
    parameters: [teamIdRef],
    get: {
      operationId: "exportLinearArchive",
      summary:
        "Download a ZIP in Linear's export shape: issues.csv in Linear's columns, project documents as Markdown, attached files, attachments.csv and export.json (members and above; guests cannot export; capped at 20,000 issues, X-Truncated: 1 says when)",
      parameters: [
        { name: "archived", in: "query", schema: { type: "string" } },
        { name: "runs", in: "query", schema: { type: "string" } },
      ],
      responses: {
        "200": {
          description: "ZIP archive download or personal run list with runs=1",
        },
      },
    },
    post: {
      operationId: "startLinearExport",
      summary: "Queue a private multipart export for the signed-in member",
      parameters: [
        { name: "archived", in: "query", schema: { type: "string" } },
      ],
      responses: { "202": { description: "Queued or already active export" } },
    },
  },
  "/api/teams/{teamId}/export/linear/{runId}": {
    parameters: [
      teamIdRef,
      { name: "runId", in: "path", required: true, schema: { type: "string" } },
    ],
    get: {
      operationId: "readLinearExport",
      summary: "Get personal export progress or download a ZIP part",
      parameters: [
        {
          name: "manifest",
          in: "query",
          schema: { type: "string", enum: ["1"] },
        },
        { name: "part", in: "query", schema: { type: "integer", minimum: 1 } },
      ],
      responses: { "200": { description: "Export status or ZIP download" } },
    },
    delete: {
      operationId: "cancelLinearExport",
      summary: "Cancel or remove a personal export",
      responses: { "204": { description: "Export removed" } },
    },
  },
  "/api/teams/{teamId}/insights": {
    parameters: [teamIdRef],
    get: {
      operationId: "runInsight",
      summary:
        "Group and count issues by any dimension; filter is the same JSON tree as the issues API",
      parameters: [
        {
          name: "measure",
          in: "query",
          schema: {
            type: "string",
            enum: [
              "count",
              "points",
              "avg_age_days",
              "avg_cycle_days",
              "avg_lead_days",
            ],
          },
        },
        {
          name: "dimension",
          in: "query",
          schema: {
            type: "string",
            enum: [
              "status",
              "priority",
              "assignee",
              "project",
              "cycle",
              "label",
              "created_week",
              "completed_week",
            ],
          },
        },
        { name: "filter", in: "query", schema: { type: "string" } },
      ],
      responses: { "200": { description: "Insight rows" } },
    },
  },
  "/api/teams/{teamId}/graphql": {
    parameters: [teamIdRef],
    post: {
      operationId: "graphql",
      summary:
        "GraphQL over the same services and authorization as REST; reads need a guest or above, mutations member or above; depth and size limited",
      requestBody: jsonBody({
        type: "object",
        required: ["query"],
        properties: {
          query: { type: "string" },
          variables: { type: "object" },
          operationName: { type: "string" },
        },
      }),
      responses: { "200": { description: "GraphQL response" } },
    },
  },
  "/api/graphql": {
    post: {
      operationId: "workspaceGraphql",
      summary:
        "GraphQL at one workspace-level URL: a verk_ API key picks its team, a session names one in x-verk-team (else its first); the same schema, roles and limits as the per-team endpoint",
      requestBody: jsonBody({
        type: "object",
        required: ["query"],
        properties: {
          query: { type: "string" },
          variables: { type: "object" },
          operationName: { type: "string" },
        },
      }),
      responses: { "200": { description: "GraphQL response" } },
    },
  },
  "/api/teams/{teamId}/events": {
    parameters: [teamIdRef],
    get: {
      operationId: "teamEvents",
      summary:
        "Server-sent events for issue/comment/project changes; 15s pings, Last-Event-ID resume, clean close after 4 minutes; guests only hear about their projects",
      responses: {
        "200": {
          description: "text/event-stream",
          content: { "text/event-stream": { schema: { type: "string" } } },
        },
      },
    },
  },
  "/api/teams/{teamId}/pulls": {
    parameters: [teamIdRef],
    get: {
      operationId: "listIssuePulls",
      summary:
        "Open GitHub pull requests for an issue's branch (needs GITHUB_TOKEN)",
      parameters: [
        {
          name: "issueId",
          in: "query",
          required: true,
          schema: { type: "string" },
        },
      ],
      responses: { "200": { description: "Pull requests" } },
    },
  },
  "/api/teams/{teamId}/drafts": {
    parameters: [teamIdRef],
    get: {
      operationId: "listDrafts",
      summary:
        "The caller's own drafts in this team (private to their author; members and above)",
      responses: { "200": { description: "Drafts" } },
    },
    post: {
      operationId: "saveDraft",
      summary:
        "Save an unfinished issue as a draft (max 50 per author per team; queued offline and saved on reconnect). Body: { fields, draftId?, contextKey? }; a contextKey resumes the draft opened from that place",
      requestBody: jsonBody({
        type: "object",
        required: ["fields"],
        properties: {
          fields: { type: "object" },
          draftId: { type: "string" },
          contextKey: { type: "string" },
        },
      }),
      responses: { "201": { description: "Created draft" } },
    },
  },
  "/api/teams/{teamId}/uploads": {
    parameters: [teamIdRef],
    post: {
      operationId: "uploadPendingFile",
      summary:
        "Upload a file before its issue exists (members and above; 10 MB; bytes must match the type). Pass the returned id in createIssue.attachmentIds; unlinked files are swept after a day",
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
      responses: { "201": { description: "Pending upload" } },
    },
  },
  "/api/teams/{teamId}/composer-options": {
    parameters: [teamIdRef],
    get: {
      operationId: "composerOptions",
      summary:
        "Everything the issue composer offers for a team: labels, states, members, cycles, projects with milestones, templates and the estimate scale",
      responses: { "200": { description: "Composer options" } },
    },
  },
  "/api/teams/{teamId}/notifications": {
    parameters: [teamIdRef],
    get: {
      operationId: "listNotifications",
      summary: "The caller's inbox (unread state, snooze)",
      parameters: [{ name: "filter", in: "query", schema: { type: "string" } }],
      responses: { "200": { description: "Notifications" } },
    },
  },
  "/api/teams/{teamId}/notifications/{notificationId}": {
    parameters: [
      teamIdRef,
      {
        name: "notificationId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    patch: {
      operationId: "updateNotification",
      summary: "Mark read or snooze (read, snoozedUntil)",
      requestBody: jsonBody({
        type: "object",
        properties: {
          read: { type: "boolean" },
          snoozedUntil: { type: ["string", "null"], format: "date-time" },
        },
      }),
      responses: { "200": { description: "Updated notification" } },
    },
  },
  "/api/teams/{teamId}/intake": {
    parameters: [teamIdRef],
    post: {
      operationId: "intakeIssue",
      summary:
        "Create a triage issue from an outside form; Bearer $INTAKE_TOKEN (404 until set)",
      security: [],
      requestBody: jsonBody({
        type: "object",
        required: ["title"],
        properties: {
          title: { type: "string" },
          description: { type: "string" },
        },
      }),
      responses: { "201": { description: "Created triage issue" } },
    },
  },
  "/api/teams/{teamId}/email": {
    parameters: [teamIdRef],
    post: {
      operationId: "emailIntake",
      summary:
        "Inbound email as a request (Postmark, Resend, SendGrid, Mailgun webhooks); Bearer $EMAIL_INTAKE_TOKEN; automated mail dropped, retries deduped by message id; 60/min per IP",
      security: [],
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: {
        "200": {
          description:
            "The issue created (or the request was dropped with 200)",
        },
        "404": { description: "Off until EMAIL_INTAKE_TOKEN is set" },
      },
    },
  },
  "/api/teams/{teamId}/sentry": {
    parameters: [teamIdRef],
    post: {
      operationId: "sentryIntake",
      summary:
        "A new Sentry error becomes a triage issue; trusted only with a valid Sentry-Hook-Signature; one Verk issue per Sentry issue id",
      security: [],
      requestBody: jsonBody({ type: "object", additionalProperties: true }),
      responses: {
        "200": { description: "Handled (or ignored with 200)" },
        "404": { description: "Off until SENTRY_WEBHOOK_SECRET is set" },
      },
    },
  },
  "/api/teams/{teamId}/search": {
    parameters: [teamIdRef],
    get: {
      operationId: "searchTeam",
      summary:
        "Searches issues (title, description, comments), projects, initiatives, docs, customers, cycles, releases and people; words, phrases, -exclusions, ENG-123 jumps, assignee:/status:/label: operators",
      parameters: [
        { name: "q", in: "query", required: true, schema: { type: "string" } },
        { name: "limit", in: "query", schema: { type: "integer" } },
        { name: "cursor", in: "query", schema: { type: "string" } },
      ],
      responses: { "200": { description: "Ranked results and nextCursor" } },
    },
  },
} as const;
