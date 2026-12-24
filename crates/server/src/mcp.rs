use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
use verk_domain::{DomainError, Role, TeamActor, sha256_hex};
use verk_services::AppServices;
use verk_services::agents::{
    check_tool_idempotency, claim_issue, create_context_snapshot, heartbeat_claim, list_claims,
    release_claim, save_tool_idempotency, submit_claim_result,
};
use verk_services::customers_inbox::{create_customer, list_customers, list_inbox};
use verk_services::issues::{
    CreateIssueInput, ListIssuesFilter, UpdateIssueInput, add_comment, add_relation, archive_issue,
    create_issue, create_label, delete_issue, get_issue, list_comments, list_issues, list_labels,
    list_relations, update_issue,
};
use verk_services::knowledge::{create_document, list_documents, list_spaces, update_document};
use verk_services::planning::{
    create_cycle, create_initiative, create_project, create_release, list_cycles, list_initiatives,
    list_project_phases, list_projects, list_releases,
};
use verk_services::reporting::{get_flow_report, get_team_analytics};
use verk_services::teams::{get_team, list_my_teams, list_team_members};
use verk_services::views_search::{list_views, search_team};
use verk_services::workflow::{
    decide_triage_issue, list_automations, list_triage_queue, list_workflow_statuses,
};

use crate::extractors::{ApiError, authenticate_request, authenticate_team};

#[derive(Debug, Deserialize)]
pub struct McpQuery {
    pub tools: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct JsonRpcRequest {
    pub jsonrpc: Option<String>,
    pub id: Option<Value>,
    pub method: String,
    pub params: Option<Value>,
}

struct ToolDef {
    name: &'static str,
    description: &'static str,
    read_only: bool,
    destructive: bool,
    schema: Value,
}

fn all_tool_defs() -> Vec<ToolDef> {
    vec![
        ToolDef {
            name: "get_team",
            description: "Get authenticated team settings and key.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "list_statuses",
            description: "List workflow statuses for the team.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "list_members",
            description: "List team members and their roles.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "list_labels",
            description: "List team labels.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "list_issues",
            description: "List issues in the team with optional filters.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{"status":{"type":"string"},"priority":{"type":"string"},"search":{"type":"string"},"limit":{"type":"integer"}}}),
        },
        ToolDef {
            name: "get_issue",
            description: "Get an issue by id, number, or key (e.g. ENG-42).",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"}}}),
        },
        ToolDef {
            name: "create_issue",
            description: "Create a new issue in the team.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["title"],"properties":{"title":{"type":"string"},"description":{"type":"string"},"status":{"type":"string"},"priority":{"type":"string"},"assigneeId":{"type":"string"},"projectId":{"type":"string"},"cycleId":{"type":"string"},"idempotencyKey":{"type":"string"}}}),
        },
        ToolDef {
            name: "update_issue",
            description: "Update an existing issue with optional revision check.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"},"title":{"type":"string"},"description":{"type":"string"},"status":{"type":"string"},"priority":{"type":"string"},"revision":{"type":"integer"},"idempotencyKey":{"type":"string"}}}),
        },
        ToolDef {
            name: "archive_issue",
            description: "Archive an issue.",
            read_only: false,
            destructive: true,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"},"idempotencyKey":{"type":"string"}}}),
        },
        ToolDef {
            name: "restore_issue",
            description: "Restore an archived issue.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"}}}),
        },
        ToolDef {
            name: "delete_issue",
            description: "Soft-delete an issue.",
            read_only: false,
            destructive: true,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_comments",
            description: "List comments on an issue.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"}}}),
        },
        ToolDef {
            name: "add_comment",
            description: "Add a comment to an issue.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["issue","body"],"properties":{"issue":{"type":"string"},"body":{"type":"string"},"idempotencyKey":{"type":"string"}}}),
        },
        ToolDef {
            name: "create_label",
            description: "Create a new label.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["name"],"properties":{"name":{"type":"string"},"color":{"type":"string"}}}),
        },
        ToolDef {
            name: "add_relation",
            description: "Relate two issues (BLOCKS, RELATED, DUPLICATE, etc.).",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["fromIssue","toIssue","type"],"properties":{"fromIssue":{"type":"string"},"toIssue":{"type":"string"},"type":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_relations",
            description: "List relations for an issue.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"}}}),
        },
        ToolDef {
            name: "search",
            description: "Full-text search across team issues, comments, and projects.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","required":["query"],"properties":{"query":{"type":"string"},"limit":{"type":"integer"}}}),
        },
        ToolDef {
            name: "find_similar_issues",
            description: "Search for existing issues matching a title before creating duplicates.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","required":["title"],"properties":{"title":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_views",
            description: "List saved views.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "list_triage",
            description: "List issues in the triage queue.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "triage_issue",
            description: "Accept, decline, duplicate, or snooze a triage issue.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["issueId","decision"],"properties":{"issueId":{"type":"string"},"decision":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_automations",
            description: "List team automation rules (Admin).",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "list_cycles",
            description: "List team cycles.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "create_cycle",
            description: "Create a cycle.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["name","startDate","endDate"],"properties":{"name":{"type":"string"},"startDate":{"type":"string"},"endDate":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_projects",
            description: "List team projects.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "create_project",
            description: "Create a project.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["name"],"properties":{"name":{"type":"string"},"summary":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_phases",
            description: "List phases of a project.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","required":["projectId"],"properties":{"projectId":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_initiatives",
            description: "List team initiatives.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "create_initiative",
            description: "Create an initiative.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["name"],"properties":{"name":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_releases",
            description: "List team releases.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "create_release",
            description: "Create a release.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["name"],"properties":{"name":{"type":"string"},"version":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_documents",
            description: "List team documents.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "create_document",
            description: "Create a team document.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["title"],"properties":{"title":{"type":"string"},"body":{"type":"string"}}}),
        },
        ToolDef {
            name: "update_document",
            description: "Update a document with baseBody conflict protection.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["id"],"properties":{"id":{"type":"string"},"title":{"type":"string"},"body":{"type":"string"},"baseBody":{"type":"string"}}}),
        },
        ToolDef {
            name: "list_knowledge_spaces",
            description: "List workspace knowledge spaces.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "list_customers",
            description: "List team customers.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "create_customer",
            description: "Create a customer record.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["name"],"properties":{"name":{"type":"string"},"domain":{"type":"string"},"arr":{"type":"integer"}}}),
        },
        ToolDef {
            name: "list_inbox",
            description: "List inbox notifications for the caller.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "get_analytics",
            description: "Get team issue analytics.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "get_flow_report",
            description: "Get cycle time and flow metrics.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "list_claims",
            description: "List active coding-agent claims.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "claim_issue",
            description: "Claim an issue for coding-agent work.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"},"leaseMinutes":{"type":"integer"},"note":{"type":"string"}}}),
        },
        ToolDef {
            name: "heartbeat_claim",
            description: "Extend lease on a claimed issue.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"},"leaseMinutes":{"type":"integer"},"note":{"type":"string"}}}),
        },
        ToolDef {
            name: "release_claim",
            description: "Release a claimed issue back to Todo.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["issue"],"properties":{"issue":{"type":"string"}}}),
        },
        ToolDef {
            name: "submit_result",
            description: "Record coding-agent completion result on a claimed issue.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["issue","summary"],"properties":{"issue":{"type":"string"},"summary":{"type":"string"},"resultUrl":{"type":"string"},"complete":{"type":"boolean"}}}),
        },
        ToolDef {
            name: "request_context",
            description: "Generate a bounded Markdown context snapshot.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["kind","targetId"],"properties":{"kind":{"type":"string"},"targetId":{"type":"string"},"tokenBudget":{"type":"integer"}}}),
        },
        // Linear compatibility aliases
        ToolDef {
            name: "whoami",
            description: "Return authenticated user, team, and workspace.",
            read_only: true,
            destructive: false,
            schema: json!({"type":"object","properties":{}}),
        },
        ToolDef {
            name: "save_issue",
            description: "Linear-compatible create or update issue.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","properties":{"id":{"type":"string"},"title":{"type":"string"},"description":{"type":"string"},"status":{"type":"string"},"priority":{"type":"integer"}}}),
        },
        ToolDef {
            name: "save_comment",
            description: "Linear-compatible create comment.",
            read_only: false,
            destructive: false,
            schema: json!({"type":"object","required":["issueId","body"],"properties":{"issueId":{"type":"string"},"body":{"type":"string"}}}),
        },
    ]
}

async fn execute_tool(
    services: &AppServices,
    actor: &TeamActor,
    readonly: bool,
    name: &str,
    args: Value,
) -> Result<Value, DomainError> {
    let defs = all_tool_defs();
    let Some(def) = defs.iter().find(|d| d.name == name) else {
        return Err(DomainError::not_found(format!("Unknown MCP tool: {name}")));
    };
    if readonly && !def.read_only {
        return Err(DomainError::forbidden(
            "Write tools are disabled on the read-only MCP endpoint",
        ));
    }

    // Check idempotency key for write tools
    let idem_key = args
        .get("idempotencyKey")
        .and_then(|v| v.as_str())
        .map(ToOwned::to_owned);
    let args_hash = sha256_hex(&args.to_string());
    if !def.read_only
        && let Some(ref k) = idem_key
        && let Some(cached) =
            check_tool_idempotency(&services.db, &actor.team_id, name, k, &args_hash).await?
    {
        return Ok(cached);
    }

    let str_arg = |k: &str| -> Result<String, DomainError> {
        args.get(k)
            .and_then(|v| v.as_str())
            .map(ToOwned::to_owned)
            .ok_or_else(|| DomainError::validation(format!("Missing required argument: {k}")))
    };

    let result = match name {
        "get_team" => get_team(&services.db, actor).await?,
        "whoami" => json!({
            "userId": actor.principal.user_id,
            "email": actor.principal.email,
            "name": actor.principal.name,
            "teamId": actor.team_id,
            "teamSlug": actor.team_slug,
            "teamKey": actor.team_key,
            "workspaceId": actor.workspace_id,
            "role": actor.role.as_str(),
        }),
        "list_statuses" => {
            json!({ "statuses": list_workflow_statuses(&services.db, actor).await? })
        }
        "list_members" => json!({ "members": list_team_members(&services.db, actor).await? }),
        "list_labels" => json!({ "labels": list_labels(&services.db, actor).await? }),
        "list_issues" => {
            let issues = list_issues(
                &services.db,
                actor,
                ListIssuesFilter {
                    status: args
                        .get("status")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    priority: args
                        .get("priority")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    search: args
                        .get("search")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    limit: args.get("limit").and_then(|v| v.as_i64()),
                    ..Default::default()
                },
            )
            .await?;
            json!({ "issues": issues })
        }
        "get_issue" => {
            serde_json::to_value(get_issue(&services.db, actor, &str_arg("issue")?).await?)
                .unwrap_or(Value::Null)
        }
        "create_issue" => {
            let dto = create_issue(
                &services.db,
                actor,
                CreateIssueInput {
                    title: str_arg("title")?,
                    description: args
                        .get("description")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    status: args
                        .get("status")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    priority: args
                        .get("priority")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    assignee_id: args
                        .get("assigneeId")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    project_id: args
                        .get("projectId")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    cycle_id: args
                        .get("cycleId")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    ..Default::default()
                },
                services.config.webhook_allow_private,
            )
            .await?;
            serde_json::to_value(dto).unwrap_or(Value::Null)
        }
        "update_issue" => {
            let dto = update_issue(
                &services.db,
                actor,
                &str_arg("issue")?,
                UpdateIssueInput {
                    title: args
                        .get("title")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    description: args
                        .get("description")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    status: args
                        .get("status")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    priority: args
                        .get("priority")
                        .and_then(|v| v.as_str())
                        .map(ToOwned::to_owned),
                    revision: args.get("revision").and_then(|v| v.as_i64()),
                    ..Default::default()
                },
                services.config.webhook_allow_private,
            )
            .await?;
            serde_json::to_value(dto).unwrap_or(Value::Null)
        }
        "save_issue" => {
            if let Some(id) = args.get("id").and_then(|v| v.as_str()) {
                let dto = update_issue(
                    &services.db,
                    actor,
                    id,
                    UpdateIssueInput {
                        title: args
                            .get("title")
                            .and_then(|v| v.as_str())
                            .map(ToOwned::to_owned),
                        description: args
                            .get("description")
                            .and_then(|v| v.as_str())
                            .map(ToOwned::to_owned),
                        status: args
                            .get("status")
                            .and_then(|v| v.as_str())
                            .map(ToOwned::to_owned),
                        priority_value: args
                            .get("priority")
                            .and_then(|v| v.as_i64())
                            .map(|n| n as i32),
                        ..Default::default()
                    },
                    services.config.webhook_allow_private,
                )
                .await?;
                serde_json::to_value(dto).unwrap_or(Value::Null)
            } else {
                let dto = create_issue(
                    &services.db,
                    actor,
                    CreateIssueInput {
                        title: str_arg("title")?,
                        description: args
                            .get("description")
                            .and_then(|v| v.as_str())
                            .map(ToOwned::to_owned),
                        status: args
                            .get("status")
                            .and_then(|v| v.as_str())
                            .map(ToOwned::to_owned),
                        priority_value: args
                            .get("priority")
                            .and_then(|v| v.as_i64())
                            .map(|n| n as i32),
                        ..Default::default()
                    },
                    services.config.webhook_allow_private,
                )
                .await?;
                serde_json::to_value(dto).unwrap_or(Value::Null)
            }
        }
        "archive_issue" => serde_json::to_value(
            archive_issue(
                &services.db,
                actor,
                &str_arg("issue")?,
                true,
                services.config.webhook_allow_private,
            )
            .await?,
        )
        .unwrap_or(Value::Null),
        "restore_issue" => serde_json::to_value(
            archive_issue(
                &services.db,
                actor,
                &str_arg("issue")?,
                false,
                services.config.webhook_allow_private,
            )
            .await?,
        )
        .unwrap_or(Value::Null),
        "delete_issue" => {
            delete_issue(
                &services.db,
                actor,
                &str_arg("issue")?,
                false,
                services.config.webhook_allow_private,
            )
            .await?;
            json!({ "deleted": true })
        }
        "list_comments" => {
            json!({ "comments": list_comments(&services.db, actor, &str_arg("issue")?).await? })
        }
        "add_comment" => {
            add_comment(
                &services.db,
                actor,
                &str_arg("issue")?,
                &str_arg("body")?,
                None,
                services.config.webhook_allow_private,
            )
            .await?
        }
        "save_comment" => {
            add_comment(
                &services.db,
                actor,
                &str_arg("issueId")?,
                &str_arg("body")?,
                None,
                services.config.webhook_allow_private,
            )
            .await?
        }
        "create_label" => {
            create_label(
                &services.db,
                actor,
                &str_arg("name")?,
                args.get("color").and_then(|v| v.as_str()),
                None,
            )
            .await?
        }
        "add_relation" => {
            add_relation(
                &services.db,
                actor,
                &str_arg("fromIssue")?,
                &str_arg("toIssue")?,
                &str_arg("type")?,
            )
            .await?
        }
        "list_relations" => {
            json!({ "relations": list_relations(&services.db, actor, &str_arg("issue")?).await? })
        }
        "search" => {
            json!({ "results": search_team(&services.db, actor, &str_arg("query")?, args.get("limit").and_then(|v| v.as_i64()).unwrap_or(25)).await? })
        }
        "find_similar_issues" => {
            json!({ "results": search_team(&services.db, actor, &str_arg("title")?, 10).await? })
        }
        "list_views" => json!({ "views": list_views(&services.db, actor).await? }),
        "list_triage" => json!({ "issues": list_triage_queue(&services.db, actor).await? }),
        "triage_issue" => {
            decide_triage_issue(
                &services.db,
                actor,
                &str_arg("issueId")?,
                &str_arg("decision")?,
                None,
            )
            .await?
        }
        "list_automations" => {
            json!({ "automations": list_automations(&services.db, actor).await? })
        }
        "list_cycles" => json!({ "cycles": list_cycles(&services.db, actor).await? }),
        "create_cycle" => {
            create_cycle(
                &services.db,
                actor,
                &str_arg("name")?,
                &str_arg("startDate")?,
                &str_arg("endDate")?,
                false,
            )
            .await?
        }
        "list_projects" => json!({ "projects": list_projects(&services.db, actor).await? }),
        "create_project" => {
            create_project(
                &services.db,
                actor,
                &str_arg("name")?,
                args.get("summary").and_then(|v| v.as_str()),
                None,
                None,
                None,
                services.config.webhook_allow_private,
            )
            .await?
        }
        "list_phases" => {
            json!({ "phases": list_project_phases(&services.db, actor, &str_arg("projectId")?).await? })
        }
        "list_initiatives" => {
            json!({ "initiatives": list_initiatives(&services.db, actor).await? })
        }
        "create_initiative" => {
            create_initiative(&services.db, actor, &str_arg("name")?, None).await?
        }
        "list_releases" => json!({ "releases": list_releases(&services.db, actor).await? }),
        "create_release" => {
            create_release(
                &services.db,
                actor,
                &str_arg("name")?,
                args.get("version").and_then(|v| v.as_str()),
                None,
            )
            .await?
        }
        "list_documents" => json!({ "documents": list_documents(&services.db, actor).await? }),
        "create_document" => {
            create_document(
                &services.db,
                actor,
                &str_arg("title")?,
                args.get("body").and_then(|v| v.as_str()).unwrap_or(""),
                None,
                None,
            )
            .await?
        }
        "update_document" => {
            update_document(
                &services.db,
                actor,
                &str_arg("id")?,
                args.get("title").and_then(|v| v.as_str()),
                args.get("body").and_then(|v| v.as_str()),
                None,
                args.get("baseBody").and_then(|v| v.as_str()),
            )
            .await?
        }
        "list_knowledge_spaces" => {
            json!({ "spaces": list_spaces(&services.db, &actor.workspace_id).await? })
        }
        "list_customers" => json!({ "customers": list_customers(&services.db, actor).await? }),
        "create_customer" => {
            create_customer(
                &services.db,
                actor,
                &str_arg("name")?,
                args.get("domain").and_then(|v| v.as_str()),
                None,
                args.get("arr").and_then(|v| v.as_i64()),
            )
            .await?
        }
        "list_inbox" => json!({ "notifications": list_inbox(&services.db, actor, false).await? }),
        "get_analytics" => get_team_analytics(&services.db, actor).await?,
        "get_flow_report" => get_flow_report(&services.db, actor).await?,
        "list_claims" => json!({ "claims": list_claims(&services.db, actor).await? }),
        "claim_issue" => {
            claim_issue(
                &services.db,
                actor,
                &str_arg("issue")?,
                args.get("leaseMinutes").and_then(|v| v.as_i64()),
                args.get("note").and_then(|v| v.as_str()),
            )
            .await?
        }
        "heartbeat_claim" => {
            heartbeat_claim(
                &services.db,
                actor,
                &str_arg("issue")?,
                args.get("leaseMinutes").and_then(|v| v.as_i64()),
                args.get("note").and_then(|v| v.as_str()),
            )
            .await?
        }
        "release_claim" => {
            release_claim(&services.db, actor, &str_arg("issue")?, false).await?;
            json!({ "released": true })
        }
        "submit_result" => {
            submit_claim_result(
                &services.db,
                actor,
                &str_arg("issue")?,
                args.get("resultUrl").and_then(|v| v.as_str()),
                &str_arg("summary")?,
                args.get("complete")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false),
            )
            .await?
        }
        "request_context" => {
            create_context_snapshot(
                &services.db,
                actor,
                &str_arg("kind")?,
                &str_arg("targetId")?,
                args.get("tokenBudget")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(16000),
            )
            .await?
        }
        _ => return Err(DomainError::not_found(format!("Unknown MCP tool: {name}"))),
    };

    if !def.read_only
        && let Some(ref k) = idem_key
    {
        let _ =
            save_tool_idempotency(&services.db, &actor.team_id, name, k, &args_hash, &result).await;
    }

    Ok(result)
}

async fn handle_mcp_rpc(
    services: &AppServices,
    actor: &TeamActor,
    readonly: bool,
    toolset: Option<&str>,
    req: JsonRpcRequest,
) -> Json<Value> {
    let id = req.id.clone().unwrap_or(Value::Null);
    let effective_readonly = readonly || toolset == Some("readonly");

    let tool_in_set = |name: &str, read_only: bool| -> bool {
        if effective_readonly && !read_only {
            return false;
        }
        match toolset {
            Some("core") => matches!(
                name,
                "get_team"
                    | "list_issues"
                    | "get_issue"
                    | "list_comments"
                    | "search"
                    | "find_similar_issues"
                    | "create_issue"
                    | "update_issue"
                    | "add_comment"
                    | "archive_issue"
            ),
            Some("linear") => matches!(
                name,
                "whoami"
                    | "save_issue"
                    | "save_comment"
                    | "list_issues"
                    | "get_issue"
                    | "list_projects"
                    | "list_cycles"
                    | "list_labels"
                    | "search"
            ),
            _ => true,
        }
    };

    match req.method.as_str() {
        "initialize" => Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": "2025-03-26",
                "serverInfo": { "name": "verk", "version": env!("CARGO_PKG_VERSION") },
                "capabilities": {
                    "tools": { "listChanged": false },
                    "resources": { "listChanged": false },
                    "prompts": { "listChanged": false }
                }
            }
        })),
        "notifications/initialized" => Json(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
        "tools/list" => {
            let tools: Vec<Value> = all_tool_defs()
                .into_iter()
                .filter(|t| tool_in_set(t.name, t.read_only))
                .map(|t| {
                    json!({
                        "name": t.name,
                        "description": t.description,
                        "inputSchema": t.schema,
                        "annotations": {
                            "readOnlyHint": t.read_only,
                            "destructiveHint": t.destructive,
                            "openWorldHint": false
                        }
                    })
                })
                .collect();
            Json(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "tools": tools }
            }))
        }
        "tools/call" => {
            let params = req.params.unwrap_or_else(|| json!({}));
            let tool_name = params
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or_default();
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match execute_tool(services, actor, effective_readonly, tool_name, arguments).await {
                Ok(val) => Json(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": serde_json::to_string_pretty(&val).unwrap_or_default() }],
                        "structuredContent": val,
                        "isError": false
                    }
                })),
                Err(err) => Json(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": err.to_string() }],
                        "isError": true
                    }
                })),
            }
        }
        "resources/list" => Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "resources": [
                    { "uri": format!("verk://team/{}", actor.team_slug), "name": "Team summary", "mimeType": "application/json" }
                ]
            }
        })),
        "prompts/list" => Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "prompts": [
                    { "name": "triage_inbox", "description": "Review open triage issues and suggest priorities." },
                    { "name": "work_next_issue", "description": "Pick an unclaimed Todo issue, claim it, and summarize next steps." }
                ]
            }
        })),
        other => Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("Method not found: {other}") }
        })),
    }
}

fn parse_rpc(body: &[u8]) -> Result<JsonRpcRequest, ApiError> {
    serde_json::from_slice(body).map_err(|e| {
        ApiError(DomainError::validation(format!(
            "Invalid JSON-RPC payload: {e}"
        )))
    })
}

pub async fn mcp_root_post(
    State(services): State<AppServices>,
    Query(q): Query<McpQuery>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Result<Json<Value>, ApiError> {
    let auth = authenticate_request(&services, &headers).await?;
    let req = parse_rpc(&body)?;
    let team_id = if let Some(tid) = auth.scoped_team_id {
        tid
    } else {
        let teams = list_my_teams(&services.db, &auth.principal.user_id).await?;
        teams
            .first()
            .map(|t| t.id.clone())
            .ok_or_else(|| ApiError(DomainError::not_found("No team found for account")))?
    };
    let actor = verk_services::auth::resolve_team_actor(
        &services.db,
        auth.principal,
        &team_id,
        Role::Guest,
        auth.key_role_cap,
    )
    .await?;
    Ok(handle_mcp_rpc(&services, &actor, false, q.tools.as_deref(), req).await)
}

pub async fn mcp_readonly_post(
    State(services): State<AppServices>,
    Query(q): Query<McpQuery>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Result<Json<Value>, ApiError> {
    let auth = authenticate_request(&services, &headers).await?;
    let req = parse_rpc(&body)?;
    let team_id = if let Some(tid) = auth.scoped_team_id {
        tid
    } else {
        let teams = list_my_teams(&services.db, &auth.principal.user_id).await?;
        teams
            .first()
            .map(|t| t.id.clone())
            .ok_or_else(|| ApiError(DomainError::not_found("No team found for account")))?
    };
    let actor = verk_services::auth::resolve_team_actor(
        &services.db,
        auth.principal,
        &team_id,
        Role::Guest,
        auth.key_role_cap,
    )
    .await?;
    Ok(handle_mcp_rpc(&services, &actor, true, q.tools.as_deref(), req).await)
}

pub async fn mcp_team_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    Query(q): Query<McpQuery>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Result<Json<Value>, ApiError> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let req = parse_rpc(&body)?;
    Ok(handle_mcp_rpc(&services, &actor, false, q.tools.as_deref(), req).await)
}
