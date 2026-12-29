use serde_json::{Map, Value, json};

/// Builds the canonical OpenAPI 3.1.0 specification served at `GET /api/openapi`.
pub fn build_openapi_document(base_url: &str) -> Value {
    let mut document = json!({
        "openapi": "3.1.0",
        "info": {
            "title": "Verk Desktop API",
            "version": env!("CARGO_PKG_VERSION"),
            "description": "Local-first Verk REST, GraphQL, WebSocket Collaboration, and Streamable HTTP MCP API."
        },
        "servers": [{ "url": base_url, "description": "Local loopback Verk Desktop server" }],
        "components": {
            "securitySchemes": {
                "cookieAuth": {
                    "type": "apiKey",
                    "in": "cookie",
                    "name": "verk_session"
                },
                "bearerAuth": {
                    "type": "http",
                    "scheme": "bearer",
                    "description": "Team API key (verk_...), OAuth access token (verk_oa_...), or Service Account token (verk_sa_...)"
                }
            },
            "schemas": {
                "ErrorBody": {
                    "type": "object",
                    "required": ["error", "code"],
                    "properties": {
                        "error": { "type": "string" },
                        "code": { "type": "string", "enum": ["UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "VALIDATION_ERROR", "CONFLICT", "RATE_LIMITED", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"] },
                        "currentRevision": { "type": "integer" }
                    }
                },
                "Issue": {
                    "type": "object",
                    "required": ["id", "teamId", "number", "identifier", "title", "status", "priority", "revision"],
                    "properties": {
                        "id": { "type": "string" },
                        "teamId": { "type": "string" },
                        "number": { "type": "integer" },
                        "identifier": { "type": "string", "example": "ENG-42" },
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "status": { "type": "string", "enum": ["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"] },
                        "workflowStatusId": { "type": ["string", "null"] },
                        "priority": { "type": "string", "enum": ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"] },
                        "priorityValue": { "type": "integer", "minimum": 0, "maximum": 4 },
                        "estimate": { "type": "string" },
                        "order": { "type": "number" },
                        "revision": { "type": "integer" },
                        "createdAt": { "type": "string", "format": "date-time" },
                        "updatedAt": { "type": "string", "format": "date-time" }
                    }
                },
                "Team": {
                    "type": "object",
                    "required": ["id", "name", "slug", "key", "workspaceId"],
                    "properties": {
                        "id": { "type": "string" },
                        "name": { "type": "string" },
                        "slug": { "type": "string" },
                        "key": { "type": "string" },
                        "workspaceId": { "type": "string" },
                        "role": { "type": "string", "enum": ["OWNER", "ADMIN", "MEMBER", "GUEST"] }
                    }
                }
            }
        },
        "security": [{ "cookieAuth": [] }, { "bearerAuth": [] }],
        "paths": {
            "/api/health": { "get": { "tags": ["Operations"], "security": [], "summary": "Liveness & PostgreSQL integrity check" } },
            "/api/openapi": { "get": { "tags": ["Operations"], "security": [], "summary": "OpenAPI 3.1.0 document" } },
            "/.well-known/mcp/server-card.json": { "get": { "tags": ["MCP"], "security": [], "summary": "MCP discovery server card" } },
            "/api/auth/register": { "post": { "tags": ["Auth"], "security": [], "summary": "Register local account" } },
            "/api/auth/login": { "post": { "tags": ["Auth"], "security": [], "summary": "Sign in with email, password, and optional TOTP code" } },
            "/api/auth/logout": { "post": { "tags": ["Auth"], "summary": "Sign out and revoke session" } },
            "/api/auth/me": { "get": { "tags": ["Auth"], "summary": "Current user, workspaces, and teams" } },
            "/api/auth/password": { "post": { "tags": ["Auth"], "summary": "Change account password" } },
            "/api/auth/forgot-password": { "post": { "tags": ["Auth"], "security": [], "summary": "Request password reset token" } },
            "/api/auth/reset-password": { "post": { "tags": ["Auth"], "security": [], "summary": "Complete password reset" } },
            "/api/auth/saml/metadata": { "get": { "tags": ["Identity"], "security": [], "summary": "SAML 2.0 SP metadata XML" } },
            "/api/account/profile": { "patch": { "tags": ["Account"], "summary": "Update profile name or avatar" } },
            "/api/account/sessions": { "get": { "tags": ["Account"], "summary": "List active sessions" } },
            "/api/account/sessions/revoke-all": { "post": { "tags": ["Account"], "summary": "Revoke all active sessions" } },
            "/api/account/two-factor/begin": { "post": { "tags": ["Account"], "summary": "Begin TOTP 2FA setup" } },
            "/api/account/two-factor/confirm": { "post": { "tags": ["Account"], "summary": "Confirm TOTP 2FA and issue recovery codes" } },
            "/api/account/two-factor/disable": { "post": { "tags": ["Account"], "summary": "Disable TOTP 2FA" } },
            "/api/account/export": { "get": { "tags": ["Privacy"], "summary": "Export personal data JSON" } },
            "/api/account/erase": { "post": { "tags": ["Privacy"], "summary": "Erase account permanently" } },
            "/api/oauth/register": { "post": { "tags": ["OAuth"], "security": [], "summary": "Dynamic OAuth 2.0 client registration" } },
            "/api/oauth/authorize": { "post": { "tags": ["OAuth"], "summary": "Issue PKCE authorization code" } },
            "/api/oauth/token": { "post": { "tags": ["OAuth"], "security": [], "summary": "Exchange authorization code + PKCE verifier for Bearer token" } },
            "/api/oauth/revoke": { "post": { "tags": ["OAuth"], "security": [], "summary": "Revoke OAuth token" } },
            "/api/workspaces": { "get": { "tags": ["Teams"], "summary": "List workspaces and nested teams" } },
            "/api/teams": { "get": { "tags": ["Teams"], "summary": "List teams" }, "post": { "tags": ["Teams"], "summary": "Create team" } },
            "/api/teams/{teamId}": { "get": { "tags": ["Teams"], "summary": "Get team" }, "patch": { "tags": ["Teams"], "summary": "Update team settings (Admin)" } },
            "/api/teams/{teamId}/members": { "get": { "tags": ["Teams"], "summary": "List team members" } },
            "/api/teams/{teamId}/invites": { "post": { "tags": ["Teams"], "summary": "Invite member (Admin)" } },
            "/api/teams/{teamId}/today": { "get": { "tags": ["Issues"], "summary": "Summarize team work visible to the caller, including pending submissions and recent decisions for members" } },
            "/api/teams/{teamId}/issues": { "get": { "tags": ["Issues"], "summary": "List issues (guest & restricted scoped)" }, "post": { "tags": ["Issues"], "summary": "Create issue" } },
            "/api/teams/{teamId}/issues/bulk": { "post": { "tags": ["Issues"], "summary": "Bulk update, archive, restore, or delete issues" } },
            "/api/teams/{teamId}/issues/{issueId}": {
                "get": { "tags": ["Issues"], "summary": "Get issue by id, number, or identifier (returns ETag)" },
                "patch": {
                    "tags": ["Issues"],
                    "summary": "Update issue or reorder board ({status, order} re-pairs workflowStatusId); supports If-Match -> 409 Conflict",
                    "parameters": [{ "name": "If-Match", "in": "header", "required": false, "schema": { "type": "string" } }]
                },
                "delete": { "tags": ["Issues"], "summary": "Soft-delete issue" }
            },
            "/api/teams/{teamId}/issues/{issueId}/move": { "post": { "tags": ["Issues"], "summary": "Transfer issue to another team (keeps IssueNumberAlias)" } },
            "/api/teams/{teamId}/issues/{issueId}/archive": { "post": { "tags": ["Issues"], "summary": "Archive issue" }, "delete": { "tags": ["Issues"], "summary": "Restore archived issue" } },
            "/api/teams/{teamId}/issues/{issueId}/comments": { "get": { "tags": ["Issues"], "summary": "List comments" }, "post": { "tags": ["Issues"], "summary": "Add comment" } },
            "/api/teams/{teamId}/issues/{issueId}/relations": { "get": { "tags": ["Issues"], "summary": "List relations" }, "post": { "tags": ["Issues"], "summary": "Add relation" } },
            "/api/teams/{teamId}/issues/{issueId}/attachments": { "get": { "tags": ["Issues"], "summary": "List attachments" } },
            "/api/teams/{teamId}/issues/{issueId}/activity": { "get": { "tags": ["Issues"], "summary": "List activity timeline" } },
            "/api/teams/{teamId}/issues/{issueId}/links": { "get": { "tags": ["Issues"], "summary": "List external links" }, "post": { "tags": ["Issues"], "summary": "Attach external link" } },
            "/api/teams/{teamId}/deleted": { "get": { "tags": ["Issues"], "summary": "List soft-deleted issues" } },
            "/api/teams/{teamId}/deleted/{issueId}/recover": { "post": { "tags": ["Issues"], "summary": "Recover soft-deleted issue" } },
            "/api/teams/{teamId}/labels": { "get": { "tags": ["Issues"], "summary": "List labels" }, "post": { "tags": ["Issues"], "summary": "Create label" } },
            "/api/teams/{teamId}/workflow": { "get": { "tags": ["Workflow"], "summary": "List workflow statuses" }, "post": { "tags": ["Workflow"], "summary": "Create workflow status (Admin)" } },
            "/api/teams/{teamId}/triage": { "get": { "tags": ["Workflow"], "summary": "List triage queue" } },
            "/api/teams/{teamId}/triage/{issueId}": { "post": { "tags": ["Workflow"], "summary": "Accept, decline, duplicate, snooze or wake a triage issue" } },
            "/api/teams/{teamId}/automations": { "get": { "tags": ["Workflow"], "summary": "List automations (Admin)" }, "post": { "tags": ["Workflow"], "summary": "Create automation (Admin)" } },
            "/api/teams/{teamId}/views": { "get": { "tags": ["Search"], "summary": "List saved views" }, "post": { "tags": ["Search"], "summary": "Create saved view" } },
            "/api/teams/{teamId}/search": { "get": { "tags": ["Search"], "summary": "PostgreSQL text search full-text search" } },
            "/api/teams/{teamId}/cycles": { "get": { "tags": ["Planning"], "summary": "List cycles" }, "post": { "tags": ["Planning"], "summary": "Create cycle" } },
            "/api/teams/{teamId}/cycles/{cycleId}/advance": { "post": { "tags": ["Planning"], "summary": "Advance cycle & rollover unfinished issues" } },
            "/api/teams/{teamId}/projects": { "get": { "tags": ["Planning"], "summary": "List projects" }, "post": { "tags": ["Planning"], "summary": "Create project" } },
            "/api/teams/{teamId}/roadmap": { "get": { "tags": ["Planning"], "summary": "Team roadmap, cycles, initiatives & dependency conflict report" } },
            "/api/teams/{teamId}/initiatives": { "get": { "tags": ["Planning"], "summary": "List initiatives" }, "post": { "tags": ["Planning"], "summary": "Create initiative" } },
            "/api/teams/{teamId}/releases": { "get": { "tags": ["Planning"], "summary": "List releases" }, "post": { "tags": ["Planning"], "summary": "Create release" } },
            "/api/teams/{teamId}/documents": { "get": { "tags": ["Knowledge"], "summary": "List team documents" }, "post": { "tags": ["Knowledge"], "summary": "Create document" } },
            "/api/teams/{teamId}/documents/{docId}": { "patch": { "tags": ["Knowledge"], "summary": "Update document with revision/baseBody conflict guard" } },
            "/api/teams/{teamId}/documents/{docId}/collab": { "get": { "tags": ["Knowledge"], "summary": "WebSocket Yjs CRDT collaborative editing room" } },
            "/api/teams/{teamId}/customers": { "get": { "tags": ["Customers"], "summary": "List customers" }, "post": { "tags": ["Customers"], "summary": "Create customer" } },
            "/api/teams/{teamId}/inbox": { "get": { "tags": ["Inbox"], "summary": "List grouped inbox notifications" } },
            "/api/teams/{teamId}/analytics": { "get": { "tags": ["Reporting"], "summary": "Team issue analytics" } },
            "/api/teams/{teamId}/flow": { "get": { "tags": ["Reporting"], "summary": "Cycle time & flow metrics" } },
            "/api/teams/{teamId}/audit": { "get": { "tags": ["Reporting"], "summary": "Audit log (Admin)" } },
            "/api/teams/{teamId}/audit/export": { "get": { "tags": ["Reporting"], "summary": "Export audit log CSV (Admin)" } },
            "/api/teams/{teamId}/api-keys": { "get": { "tags": ["Agents"], "summary": "List API keys" }, "post": { "tags": ["Agents"], "summary": "Create team API key (Admin)" } },
            "/api/teams/{teamId}/agent/claims": { "get": { "tags": ["Agents"], "summary": "List active coding-agent claims" }, "post": { "tags": ["Agents"], "summary": "Claim issue for coding agent" } },
            "/api/teams/{teamId}/agent/claims/{issueId}/heartbeat": { "post": { "tags": ["Agents"], "summary": "Refresh a lease with its private claimToken" } },
            "/api/teams/{teamId}/agent/claims/{issueId}/release": { "post": { "tags": ["Agents"], "summary": "Release using claimToken or a signed-in administrator force release with claimId" } },
            "/api/teams/{teamId}/agent/claims/{issueId}/result": { "post": { "tags": ["Agents"], "summary": "Submit evidence for human review with claimToken and summary" } },
            "/api/teams/{teamId}/memory": { "get": { "tags": ["Agents"], "summary": "Read decisions, session recaps and plans, optionally filtered by issue" }, "post": { "tags": ["Agents"], "summary": "Propose a product decision" } },
            "/api/teams/{teamId}/memory/decisions/{decisionId}": { "post": { "tags": ["Agents"], "summary": "Accept, replace or reject a decision proposal" } },
            "/api/teams/{teamId}/memory/plans": { "post": { "tags": ["Agents"], "summary": "Propose dependent tasks without creating issues" } },
            "/api/teams/{teamId}/memory/plans/{planId}": { "post": { "tags": ["Agents"], "summary": "Apply or reject an issue plan" } },
            "/api/teams/{teamId}/agent/policy": {"get":{"tags":["Agents"],"summary":"Read acceptance policy and its revision"},"put":{"tags":["Agents"],"summary":"Update acceptance gates with revision and reason (signed-in administrator)"}},
            "/api/teams/{teamId}/agent/context-state/{issueId}": {"get":{"tags":["Agents"],"summary":"Read current issue revision, context fingerprint and blocking state"}},
            "/api/teams/{teamId}/agent/results": { "get": { "tags": ["Agents"], "summary": "List submissions and decisions, optionally filtered by issueId" } },
            "/api/teams/{teamId}/agent/results/{resultId}/review": { "post": { "tags": ["Agents"], "summary": "Accept a current submission or request changes with a note (signed-in administrator)" } },
            "/api/teams/{teamId}/agent/context": { "post": { "tags": ["Agents"], "summary": "Create a bounded target-specific context snapshot" } },
            "/api/teams/{teamId}/agent/context/{snapshotId}": { "get": { "tags": ["Agents"], "summary": "Retrieve a context snapshot and immutable item manifest" } },
            "/api/teams/{teamId}/service-accounts": { "get": { "tags": ["Agents"], "summary": "List team service accounts (Admin)" }, "post": { "tags": ["Agents"], "summary": "Create a service account (Admin)" } },
            "/api/teams/{teamId}/service-accounts/{serviceAccountId}": { "patch": { "tags": ["Agents"], "summary": "Update a service account (Admin)" }, "delete": { "tags": ["Agents"], "summary": "Revoke a service account (Admin)" } },
            "/api/teams/{teamId}/webhooks": { "get": { "tags": ["Integrations"], "summary": "List outbound webhooks (Admin)" }, "post": { "tags": ["Integrations"], "summary": "Create outbound webhook (Admin)" } },
            "/api/teams/{teamId}/diagnostics": { "get": { "tags": ["Operations"], "summary": "Admin diagnostics report (zero credentials)" } },
            "/api/teams/{teamId}/diagnostics/bundle": { "get": { "tags": ["Operations"], "summary": "Download redacted diagnostics ZIP bundle" } },
            "/api/teams/{teamId}/backups": { "post": { "tags": ["Operations"], "summary": "Create encrypted PostgreSQL and S3 backup" } },
            "/api/teams/{teamId}/uploads": { "post": { "tags": ["Files"], "summary": "Multipart file upload (max 25 MB)" } },
            "/api/files/{key}": { "get": { "tags": ["Files"], "summary": "Stream authenticated local file (traversal-guarded)" } },
            "/api/teams/{teamId}/graphql": { "post": { "tags": ["GraphQL"], "summary": "Team GraphQL schema endpoint" } },
            "/api/graphql": { "post": { "tags": ["GraphQL"], "summary": "Native GraphQL. Select connections using X-Verk-GraphQL-Profile set to linear." } },
            "/api/mcp": { "post": { "tags": ["MCP"], "summary": "Streamable HTTP MCP JSON-RPC 2.0 endpoint (?tools=all|core|linear|readonly)" } },
            "/api/mcp/readonly": { "post": { "tags": ["MCP"], "summary": "Read-only Streamable HTTP MCP endpoint" } }
        }
    });

    let detailed_paths = document["paths"]
        .as_object_mut()
        .expect("OpenAPI paths must be an object")
        .clone();
    let mut paths = Map::new();

    for route in crate::route_catalog::route_catalog() {
        let path = route.openapi_path();
        let method = route.method.as_openapi_str();
        let mut operation = detailed_paths
            .get(path.as_ref())
            .and_then(Value::as_object)
            .and_then(|path_item| path_item.get(method))
            .cloned()
            .unwrap_or_else(|| generic_operation(path.as_ref()));

        operation
            .as_object_mut()
            .expect("OpenAPI operation must be an object")
            .insert(
                "operationId".to_string(),
                Value::String(operation_id(route.method.as_openapi_str(), path.as_ref())),
            );
        workflow_contract(&mut operation, method, path.as_ref());
        ensure_operation_contract(&mut operation, path.as_ref());

        paths
            .entry(path.into_owned())
            .or_insert_with(|| Value::Object(Map::new()))
            .as_object_mut()
            .expect("OpenAPI path item must be an object")
            .insert(method.to_string(), operation);
    }

    document["paths"] = Value::Object(paths);
    document
}

fn ensure_operation_contract(operation: &mut Value, path: &str) {
    let object = operation
        .as_object_mut()
        .expect("OpenAPI operation must be an object");
    object.entry("responses").or_insert_with(|| {
        json!({
            "default": {
                "description": "Operation response"
            }
        })
    });

    let mut parameters = object
        .remove("parameters")
        .and_then(|value| value.as_array().cloned())
        .unwrap_or_default();
    for name in path_parameters(path) {
        let exists = parameters
            .iter()
            .any(|parameter| parameter["in"] == "path" && parameter["name"].as_str() == Some(name));
        if !exists {
            parameters.push(json!({
                "name": name,
                "in": "path",
                "required": true,
                "schema": { "type": "string" }
            }));
        }
    }
    if !parameters.is_empty() {
        object.insert("parameters".to_string(), Value::Array(parameters));
    }
}

fn path_parameters(path: &str) -> Vec<&str> {
    path.split('{')
        .skip(1)
        .filter_map(|part| part.split_once('}').map(|(name, _)| name))
        .collect()
}

fn generic_operation(path: &str) -> Value {
    json!({
        "tags": [generic_tag(path)],
        "summary": "Verk API operation",
        "responses": {
            "default": {
                "description": "Operation response"
            }
        }
    })
}

fn generic_tag(path: &str) -> &'static str {
    if path.starts_with("/api/mcp") || path == "/.well-known/mcp/server-card.json" {
        "MCP"
    } else if path.contains("/graphql") {
        "GraphQL"
    } else if path.starts_with("/api/auth") || path.starts_with("/api/oauth") {
        "Auth"
    } else if path.starts_with("/api/files") {
        "Files"
    } else if path.starts_with("/api/") {
        "API"
    } else {
        "Discovery"
    }
}

fn operation_id(method: &str, path: &str) -> String {
    let mut id = String::with_capacity(method.len() + path.len() + 1);
    id.push_str(method);
    for character in path.chars() {
        if character.is_ascii_alphanumeric() {
            id.push(character.to_ascii_lowercase());
        } else if !id.ends_with('_') {
            id.push('_');
        }
    }
    id.trim_end_matches('_').to_string()
}

// Preserve catalog-derived method names and path parameters.
fn workflow_contract(op: &mut Value, method: &str, path: &str) {
    if path == "/api/graphql" || path == "/api/graphql/linear" || path.ends_with("/graphql") {
        op["requestBody"] = json!({"required":true,"content":{"application/json":{"schema":{"type":"object","required":["query"],"properties":{"query":{"type":"string"},"operationName":{"type":"string"},"variables":{"type":"object"}}}}}});
        if path == "/api/graphql" {
            op["parameters"] = json!([{"name":"X-Verk-GraphQL-Profile","in":"header","schema":{"type":"string","enum":["linear"]}},{"name":"X-Verk-Team-Id","in":"header","schema":{"type":"string"}}]);
        }
        if path == "/api/graphql/linear" {
            op["summary"] = json!("Connection-based GraphQL for accessible teams");
            op["parameters"] =
                json!([{"name":"X-Verk-Workspace-Id","in":"header","schema":{"type":"string"}}]);
        }
        return;
    }
    let Some(route) = path.strip_prefix("/api/teams/{teamId}/") else {
        return;
    };
    if route == "agent/claims" && method == "post" {
        op["description"] = json!(verk_services::agents::CLAIM_PREVIEW_REQUIRED);
        op["requestBody"] = json!({"required":true,"content":{"application/json":{"schema":{
            "type":"object","additionalProperties":false,
            "oneOf":[{"required":["issue"]},{"required":["issueId"]}],
            "required":["expectedRevision","expectedContextHash"],
            "properties":{
                "issue":{"type":"string"},"issueId":{"type":"string"},
                "expectedRevision":{"type":"integer","minimum":0},
                "expectedContextHash":{"type":"string","pattern":"^[a-f0-9]{64}$"},
                "agentName":{"type":"string"},"note":{"type":"string"},"leaseMinutes":{"type":"integer"},
                "overrideReason":{"type":"string","description":"Signed-in administrator explanation for a blocked assignment."}
            }
        }}}});
        op["responses"]["201"] =
            json!({"description":"Exclusive assignment with a private claim token."});
        op["responses"]["400"] =
            json!({"description":"Read the current issue context and supply both preview fields."});
        op["responses"]["409"] = json!({"description":"Stale issue preview, outstanding review, blocker or active claim. Refresh the task before retrying."});
        return;
    }
    if route == "issues" && method == "get" {
        op["parameters"] = Value::Array(
            [
                "status",
                "priority",
                "search",
                "assigneeId",
                "projectId",
                "cycleId",
                "parentId",
                "titleContains",
                "titleEquals",
                "workflowStatusId",
                "limit",
                "offset",
                "includeArchived",
                "rootsOnly",
            ]
            .into_iter()
            .map(|name| {
                let kind = match name {
                    "offset" | "limit" => "integer",
                    "includeArchived" | "rootsOnly" => "boolean",
                    _ => "string",
                };
                json!({"name":name,"in":"query","schema":{"type":kind}})
            })
            .collect(),
        );
        return;
    }
    if route == "triage" && method == "get" {
        op["parameters"] =
            json!([{"name":"snoozed","in":"query","schema":{"type":"boolean","default":false}}]);
        return;
    }
    if route == "import/archive" {
        op["summary"] =
            json!("Preview a version 2 ZIP or restore the matching preview into an empty team");
        op["security"] = json!([{"cookieAuth":[]}]);
        op["parameters"] = json!([{"in":"header","name":"X-Verk-Restore-Sha256","schema":{"type":"string","pattern":"^[0-9a-f]{64}$"},"description":"Omit for preview. Supply the archive digest to apply."}]);
        op["requestBody"] = json!({"required":true,"content":{"application/zip":{"schema":{"type":"string","format":"binary"}}}});
        return;
    }
    let summary = match (route, method) {
        ("issue-lifecycle", "get") => "Get daily issue cleanup rules and preview",
        ("issue-lifecycle", "post") => "Preview proposed daily cleanup rules",
        ("issue-lifecycle", "put") => "Save daily cleanup rules",
        ("triage/policy", "get") => "Get team rotation, active owner and response settings",
        ("triage/policy", "put") => "Update the triage rotation and response settings",
        ("cycles/{cycleId}/capacity", "get") => "Get team capacity and visible daily cycle scope",
        ("cycles/{cycleId}/capacity", "put") => "Replace capacity, exceptions and skipped weeks",
        ("reviews/{review}/scan", "post") => "Scan added lines of a pinned unified diff",
        ("agent/grant", "put") => "Grant or revoke the built-in checklist skill",
        ("agent/runs", "post") => "Queue a local checklist draft",
        ("agent/runs", "get") => "List visible runs and grant information",
        ("agent/runs/{run}", "patch") => "Resume, cancel, approve or reject a run",
        ("automations/simulate", "post") => "Preview a rule in a rolled-back transaction",
        ("automations/order", "put") => "Set the complete rule priority order",
        ("agents/isolated/policy", "get") => {
            "Get isolated coding runner policy and allowlisted repositories"
        }
        ("agents/isolated/policy", "put") => {
            "Update isolated coding runner policy or emergency kill switch"
        }
        ("agents/isolated/runs", "get") => "List isolated coding runs for the team",
        ("agents/isolated/runs", "post") => {
            "Launch an isolated coding run with a short-lived task credential"
        }
        ("agents/isolated/runs/{runId}/validate", "post") => {
            "Submit diff and redacted validation results for an isolated run"
        }
        ("agents/isolated/runs/{runId}/decide", "post") => {
            "Approve or reject a validated isolated coding run (independent admin required)"
        }
        ("agents/isolated/runs/{runId}/cancel", "post") => {
            "Cancel an isolated coding run and revoke its task credential"
        }
        ("documents/{docId}/links", "patch") => {
            "Move a document parent or embed/remove another authorized document"
        }
        ("documents/{docId}/export.md", "get") => {
            "Export a document and its direct authorized embeds as Markdown"
        }
        ("releases/{releaseId}/deployments", "get") => {
            "List deployment stage transitions for a release"
        }
        ("releases/{releaseId}/deployments", "post") => {
            "Record an idempotent deployment event on a release stage"
        }
        ("access-policy", "get") => {
            "Get team parent hierarchy, allowed email domains, and invite delegates"
        }
        ("access-policy", "put") => "Update team hierarchy, domain allowlist, and invite delegates",
        ("customer-demand", "get") => "Aggregate deduplicated customer demand by issue and project",
        ("integrations/github", "get") => {
            "Get sanitized GitHub App connection status, installations, repositories, and sync health (Owner session)"
        }
        ("integrations/github/attempts", "post") => {
            "Start GitHub App device authorization flow (Owner session)"
        }
        ("integrations/github/attempts/{attemptId}", "get") => {
            "Poll GitHub App device authorization attempt status"
        }
        ("integrations/github/attempts/{attemptId}", "delete") => {
            "Cancel an active GitHub device authorization attempt"
        }
        ("integrations/github/attempts/{attemptId}/confirm", "post") => {
            "Explicitly confirm the returned GitHub account and store encrypted grant"
        }
        ("integrations/github/installations/refresh", "post") => {
            "Refresh accessible GitHub App installations"
        }
        ("integrations/github/installations/{installationId}/repositories", "get") => {
            "Search accessible repositories for a GitHub installation"
        }
        ("integrations/github/repositories/preview", "post") => {
            "Preview repository mapping scope, sync range, and disclosure"
        }
        ("integrations/github/repositories", "put") => {
            "Create or update a workspace repository mapping (1 repo -> 1 team)"
        }
        ("integrations/github/repositories/{repositoryId}", "delete") => {
            "Remove a repository mapping and purge derived private data"
        }
        ("integrations/github/sync", "post") => {
            "Trigger immediate GitHub repository sync or historical backfill"
        }
        ("integrations/github/pause", "post") => "Pause GitHub sync while preserving mappings",
        ("integrations/github/resume", "post") => "Resume paused GitHub sync",
        ("integrations/github/disconnect", "post") => {
            "Disconnect GitHub, revoke stored tokens, and purge derived private data"
        }
        ("integrations/github/dashboard", "get") => {
            "Get GitHub development dashboard, inbox signals, and flow metrics"
        }
        ("integrations/github/import/preview", "post") => {
            "Dry-run preview of one-way GitHub Issues import"
        }
        ("integrations/github/import/run", "post") => "Run resumable one-way GitHub Issues import",
        ("issues/{issueId}/development", "get") => {
            "Get issue Development panel: branch suggestion, linked/suggested PRs, reviews, and checks"
        }
        ("issues/{issueId}/development/link", "post") => {
            "Manually link a GitHub pull request to an issue"
        }
        ("issues/{issueId}/development/references/{referenceId}/confirm", "post") => {
            "Confirm a suggested pull request link"
        }
        ("issues/{issueId}/development/references/{referenceId}/ignore", "post") => {
            "Ignore a suggested pull request link (survives resync)"
        }
        ("issues/{issueId}/development/references/{referenceId}", "patch") => {
            "Update Primary/Required flags on a confirmed pull request link"
        }
        ("issues/{issueId}/development/references/{referenceId}", "delete") => {
            "Unlink a pull request from an issue (survives resync)"
        }
        ("issues/{issueId}/development/opt-out", "put") => {
            "Toggle per-issue opt-out from GitHub workflow automation"
        }
        ("integrations/github/policy", "get") => {
            "Get team opt-in GitHub workflow automation policy and recent effects"
        }
        ("integrations/github/policy", "put") => {
            "Update team opt-in GitHub workflow automation policy or kill switch"
        }
        ("integrations/github/policy/preview", "post") => {
            "Dry-run preview of GitHub workflow automation transitions"
        }
        ("integrations/scm/{provider}", "get") => {
            "Get sanitized GitLab, Bitbucket, or Azure DevOps connection status, repositories, and sync health"
        }
        ("integrations/scm/{provider}/attempts", "post") => {
            "Start OAuth PKCE or Device Code authorization for GitLab, Bitbucket, or Azure DevOps"
        }
        ("integrations/scm/{provider}/attempts/{attemptId}", "get") => {
            "Poll SCM provider authorization attempt status"
        }
        ("integrations/scm/{provider}/attempts/{attemptId}", "delete") => {
            "Cancel an active SCM provider authorization attempt"
        }
        ("integrations/scm/{provider}/attempts/{attemptId}/confirm", "post") => {
            "Confirm returned SCM provider account and store encrypted grant"
        }
        ("integrations/scm/{provider}/repositories/discover", "get") => {
            "Discover and search accessible repositories for GitLab, Bitbucket, or Azure DevOps"
        }
        ("integrations/scm/{provider}/repositories/preview", "post") => {
            "Preview SCM repository mapping scope, sync range, and disclosure"
        }
        ("integrations/scm/{provider}/repositories", "put") => {
            "Create or update a workspace SCM repository mapping (1 repo -> 1 team)"
        }
        ("integrations/scm/{provider}/repositories/{repositoryId}", "delete") => {
            "Remove an SCM repository mapping and purge derived private cache"
        }
        ("integrations/scm/{provider}/sync", "post") => {
            "Trigger immediate sync or backfill for GitLab, Bitbucket, or Azure DevOps"
        }
        ("integrations/scm/{provider}/pause", "post") => "Pause SCM provider sync",
        ("integrations/scm/{provider}/resume", "post") => "Resume paused SCM provider sync",
        ("integrations/scm/{provider}/disconnect", "post") => {
            "Disconnect SCM provider, clear tokens, and purge derived private data"
        }
        ("issues/{issueId}/development/scm/{provider}/link", "post") => {
            "Manually link a GitLab MR, Bitbucket PR, or Azure DevOps PR to an issue"
        }
        ("issues/{issueId}/development/scm/references/{referenceId}/confirm", "post") => {
            "Confirm a suggested SCM merge/pull request link"
        }
        ("issues/{issueId}/development/scm/references/{referenceId}/ignore", "post") => {
            "Ignore a suggested SCM merge/pull request link (survives resync)"
        }
        ("issues/{issueId}/development/scm/references/{referenceId}", "patch") => {
            "Update Primary/Required flags on a confirmed SCM reference"
        }
        ("issues/{issueId}/development/scm/references/{referenceId}", "delete") => {
            "Unlink an SCM merge/pull request from an issue (survives resync)"
        }
        ("integrations/scm/{provider}/policy", "get") => {
            "Get team opt-in SCM workflow automation policy and recent effects"
        }
        ("integrations/scm/{provider}/policy", "put") => {
            "Update team opt-in SCM workflow automation policy or kill switch"
        }
        ("integrations/scm/{provider}/policy/preview", "post") => {
            "Dry-run preview of SCM workflow automation transitions"
        }
        _ => return,
    };
    op["summary"] = json!(summary);
    op["security"] = json!([{"cookieAuth":[]}]);
    if method == "get" {
        return;
    }
    let schema = match route {
        "issue-lifecycle" => {
            json!({"type":"object","properties":{"revision":{"type":"integer"},"closeDays":{"type":["integer","null"],"minimum":1,"maximum":3650},"archiveDays":{"type":["integer","null"],"minimum":1,"maximum":3650}},"required":["revision","closeDays","archiveDays"]})
        }
        "triage/policy" => {
            json!({"type":"object","properties":{"revision":{"type":"integer"},"rotation":{"type":"array","items":{"type":"string"},"uniqueItems":true},"holidays":{"type":"array","items":{"type":"string"},"uniqueItems":true},"required":{"type":"array","items":{"type":"string"},"uniqueItems":true},"slaHours":{"type":["integer","null"],"minimum":1,"maximum":8760}},"required":["revision","rotation","holidays","required","slaHours"]})
        }
        "cycles/{cycleId}/capacity" => {
            json!({"type":"object","properties":{"version":{"type":"integer"},"skipWeeks":{"type":"integer","minimum":0,"maximum":52},"exceptionDates":{"type":"array","items":{"type":"string"},"uniqueItems":true},"members":{"type":"array","items":{"type":"object","properties":{"userId":{"type":"string"},"points":{"type":"integer"},"daysOff":{"type":"integer"}},"required":["userId","points","daysOff"]}}},"required":["version","skipWeeks","exceptionDates","members"]})
        }
        "reviews/{review}/scan" => {
            json!({"type":"object","properties":{"expectedHeadSha":{"type":"string"}},"required":["expectedHeadSha"]})
        }
        "agent/grant" => {
            json!({"oneOf":[{"type":"object","properties":{"version":{"type":"string"},"days":{"type":"integer","minimum":1,"maximum":90}},"required":["version","days"]},{"type":"object","properties":{"version":{"type":"string"},"revokeId":{"type":"string"}},"required":["version","revokeId"]}]})
        }
        "agent/runs" => {
            json!({"type":"object","properties":{"grantId":{"type":"string"},"issue":{"type":"string"},"revision":{"type":"integer"},"requestId":{"type":"string"}},"required":["grantId","issue","revision","requestId"]})
        }
        "agent/runs/{run}" => {
            json!({"type":"object","properties":{"action":{"type":"string","enum":["cancel","resume","approve","reject"]},"reason":{"type":"string"}},"required":["action"]})
        }
        "automations/order" => json!({"type":"array","items":{"type":"string"},"uniqueItems":true}),
        "automations/simulate" => {
            json!({"type":"object","properties":{"trigger":{"type":"string"},"issueId":{"type":"string"},"actions":{"type":"array","items":{"type":"object"}},"conditions":{}},"required":["trigger","issueId","actions"]})
        }
        _ => return,
    };
    op["requestBody"] = json!({"required":true,"content":{"application/json":{"schema":schema}}});
}
