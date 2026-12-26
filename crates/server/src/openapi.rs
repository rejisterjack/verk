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
            "/api/health": { "get": { "tags": ["Operations"], "security": [], "summary": "Liveness & SQLite integrity check" } },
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
            "/api/teams/{teamId}/triage/{issueId}": { "post": { "tags": ["Workflow"], "summary": "Accept, decline, duplicate, or snooze triage issue" } },
            "/api/teams/{teamId}/automations": { "get": { "tags": ["Workflow"], "summary": "List automations (Admin)" }, "post": { "tags": ["Workflow"], "summary": "Create automation (Admin)" } },
            "/api/teams/{teamId}/views": { "get": { "tags": ["Search"], "summary": "List saved views" }, "post": { "tags": ["Search"], "summary": "Create saved view" } },
            "/api/teams/{teamId}/search": { "get": { "tags": ["Search"], "summary": "SQLite FTS5 full-text search" } },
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
            "/api/teams/{teamId}/agent/context": { "post": { "tags": ["Agents"], "summary": "Create a bounded target-specific context snapshot" } },
            "/api/teams/{teamId}/agent/context/{snapshotId}": { "get": { "tags": ["Agents"], "summary": "Retrieve a context snapshot and immutable item manifest" } },
            "/api/teams/{teamId}/service-accounts": { "get": { "tags": ["Agents"], "summary": "List team service accounts (Admin)" }, "post": { "tags": ["Agents"], "summary": "Create a service account (Admin)" } },
            "/api/teams/{teamId}/service-accounts/{serviceAccountId}": { "patch": { "tags": ["Agents"], "summary": "Update a service account (Admin)" }, "delete": { "tags": ["Agents"], "summary": "Revoke a service account (Admin)" } },
            "/api/teams/{teamId}/webhooks": { "get": { "tags": ["Integrations"], "summary": "List outbound webhooks (Admin)" }, "post": { "tags": ["Integrations"], "summary": "Create outbound webhook (Admin)" } },
            "/api/teams/{teamId}/diagnostics": { "get": { "tags": ["Operations"], "summary": "Admin diagnostics report (zero credentials)" } },
            "/api/teams/{teamId}/diagnostics/bundle": { "get": { "tags": ["Operations"], "summary": "Download redacted diagnostics ZIP bundle" } },
            "/api/teams/{teamId}/backups": { "post": { "tags": ["Operations"], "summary": "Create hot SQLite backup (VACUUM INTO)" } },
            "/api/teams/{teamId}/uploads": { "post": { "tags": ["Files"], "summary": "Multipart file upload (max 25 MB)" } },
            "/api/files/{key}": { "get": { "tags": ["Files"], "summary": "Stream authenticated local file (traversal-guarded)" } },
            "/api/teams/{teamId}/graphql": { "post": { "tags": ["GraphQL"], "summary": "Team GraphQL schema endpoint" } },
            "/api/graphql": { "post": { "tags": ["GraphQL"], "summary": "Linear-compatible GraphQL schema endpoint" } },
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
