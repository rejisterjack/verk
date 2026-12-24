#![recursion_limit = "256"]

pub mod collab;
pub mod extractors;
pub mod graphql;
pub mod mcp;
pub mod middleware;
pub mod openapi;
pub mod rate_limit;
pub mod rest;
pub mod rest_extra;
pub mod rest_inbound;
pub mod rest_phase4;
pub mod rest_phase4_b;
pub mod rest_wave2;

use std::future::Future;
use std::net::SocketAddr;

use axum::Router;
use axum::middleware as axum_mw;
use axum::routing::{delete, get, patch, post};
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;
use tracing::info;
use verk_services::AppServices;

/// Builds the complete Verk Axum HTTP router (REST + GraphQL + MCP + Files + Vite UI SPA fallback).
pub fn build_router(services: AppServices) -> Router {
    let ui_dist = services.config.ui_dist_dir.clone();

    let api = Router::new()
        // Health, OpenAPI, Discovery
        .route("/api/health", get(rest::health))
        .route("/api/openapi", get(rest::openapi_spec))
        .route(
            "/.well-known/mcp/server-card.json",
            get(rest::mcp_server_card),
        )
        .route("/llms.txt", get(rest::llms_txt))
        .route("/llms-full.txt", get(rest::llms_txt))
        // Auth & Account
        .route("/api/auth/register", post(rest::auth_register))
        .route("/api/auth/login", post(rest::auth_login))
        .route("/api/auth/logout", post(rest::auth_logout))
        .route("/api/auth/me", get(rest::auth_me))
        .route("/api/auth/password", post(rest::auth_change_password))
        .route("/api/account/sessions", get(rest::account_sessions))
        .route(
            "/api/account/sessions/revoke-all",
            post(rest::account_revoke_all_sessions),
        )
        .route("/api/account/export", get(rest::account_export))
        // Workspaces & Teams
        .route("/api/workspaces", get(rest::workspaces_list))
        .route("/api/teams", get(rest::teams_list).post(rest::teams_create))
        .route(
            "/api/teams/{teamId}",
            get(rest::team_get)
                .patch(rest::team_patch)
                .delete(rest_phase4::team_delete),
        )
        .route(
            "/api/teams/{teamId}/leave",
            post(rest_phase4::team_leave_post),
        )
        .route(
            "/api/invites/{token}/accept",
            post(rest_phase4::invite_accept_post),
        )
        .route(
            "/api/teams/{teamId}/invites/{inviteId}",
            delete(rest_phase4::invite_revoke_delete),
        )
        .route(
            "/api/workspaces/{workspaceId}/members",
            get(rest_phase4::workspace_members_get),
        )
        .route(
            "/api/workspaces/{workspaceId}/controls",
            get(rest_phase4_b::workspace_controls_get).put(rest_phase4_b::workspace_controls_put),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/sub-issues",
            get(rest_phase4::sub_issues_get),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/schedule",
            post(rest_phase4::issue_schedule_post),
        )
        .route(
            "/api/teams/{teamId}/relations/{relationId}",
            delete(rest_phase4::relation_delete),
        )
        .route(
            "/api/teams/{teamId}/attachments/{attachmentId}",
            delete(rest_phase4::attachment_delete),
        )
        .route(
            "/api/teams/{teamId}/drafts/{draftId}",
            delete(rest_phase4::draft_delete),
        )
        .route(
            "/api/teams/{teamId}/drafts/{draftId}/publish",
            post(rest_phase4::draft_publish_post),
        )
        .route(
            "/api/teams/{teamId}/workflow/reorder",
            post(rest_phase4::workflow_reorder_post),
        )
        .route(
            "/api/teams/{teamId}/triage/rules",
            get(rest_phase4::triage_rules_list).post(rest_phase4::triage_rules_create),
        )
        .route(
            "/api/teams/{teamId}/my-issues",
            get(rest_phase4::my_issues_get),
        )
        .route(
            "/api/teams/{teamId}/search/reindex",
            post(rest_phase4::search_reindex_post),
        )
        .route(
            "/api/teams/{teamId}/projects/{projectId}",
            patch(rest_phase4_b::project_patch),
        )
        .route(
            "/api/teams/{teamId}/phases/{phaseId}/requirements",
            post(rest_phase4_b::phase_requirements_post),
        )
        .route(
            "/api/teams/{teamId}/phase-requirements/{reqId}/satisfy",
            post(rest_phase4_b::phase_requirement_satisfy_post),
        )
        .route(
            "/api/teams/{teamId}/pipelines/{pipelineId}/notes",
            post(rest_phase4_b::release_notes_post),
        )
        .route(
            "/api/teams/{teamId}/documents/{docId}/comments",
            get(rest_phase4_b::document_comments_list).post(rest_phase4_b::document_comments_post),
        )
        .route(
            "/api/teams/{teamId}/customers/{customerId}/contacts",
            get(rest_phase4_b::customer_contacts_list).post(rest_phase4_b::customer_contacts_post),
        )
        .route(
            "/api/teams/{teamId}/dashboards/{dashboardId}/widgets",
            post(rest_phase4_b::dashboard_widgets_post),
        )
        .route(
            "/api/teams/{teamId}/webhooks/{webhookId}/deliveries",
            get(rest_phase4_b::webhook_deliveries_get),
        )
        .route("/api/teams/{teamId}/members", get(rest::team_members_list))
        .route(
            "/api/teams/{teamId}/invites",
            post(rest::team_invites_create),
        )
        .route(
            "/api/teams/{teamId}/members/{membershipId}",
            patch(rest::team_member_patch),
        )
        .route(
            "/api/teams/{teamId}/preferences",
            get(rest::team_preferences_get).put(rest::team_preferences_put),
        )
        // Issues & Sub-resources
        .route(
            "/api/teams/{teamId}/issues",
            get(rest::issues_list).post(rest::issues_create),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}",
            get(rest::issue_get)
                .patch(rest::issue_patch)
                .delete(rest::issue_delete),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/archive",
            post(rest::issue_archive).delete(rest::issue_restore),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/comments",
            get(rest::issue_comments_list).post(rest::issue_comments_create),
        )
        .route(
            "/api/teams/{teamId}/comments/{commentId}/reactions",
            post(rest::comment_reaction_toggle),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/relations",
            get(rest::issue_relations_list).post(rest::issue_relations_create),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/attachments",
            get(rest::issue_attachments_list),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/activity",
            get(rest::issue_activity_list),
        )
        .route(
            "/api/teams/{teamId}/labels",
            get(rest::labels_list).post(rest::labels_create),
        )
        .route(
            "/api/teams/{teamId}/drafts",
            get(rest::drafts_list).post(rest::drafts_save),
        )
        // Workflow, Triage, Automations
        .route(
            "/api/teams/{teamId}/workflow",
            get(rest::workflow_list).post(rest::workflow_create),
        )
        .route(
            "/api/teams/{teamId}/workflow/{statusId}",
            patch(rest_phase4::workflow_patch).delete(rest::workflow_delete),
        )
        .route("/api/teams/{teamId}/triage", get(rest::triage_list))
        .route(
            "/api/teams/{teamId}/triage/{issueId}",
            post(rest::triage_decide),
        )
        .route(
            "/api/teams/{teamId}/automations",
            get(rest::automations_list).post(rest::automations_create),
        )
        .route(
            "/api/teams/{teamId}/automations/{automationId}",
            patch(rest::automations_patch).delete(rest::automations_delete),
        )
        // Views, Favorites, Search
        .route(
            "/api/teams/{teamId}/views",
            get(rest::views_list).post(rest::views_create),
        )
        .route(
            "/api/teams/{teamId}/views/{viewId}",
            patch(rest_phase4::view_patch).delete(rest::views_delete),
        )
        .route(
            "/api/teams/{teamId}/favorites",
            get(rest::favorites_list).post(rest::favorites_toggle),
        )
        .route("/api/teams/{teamId}/search", get(rest::search_handler))
        // Planning
        .route(
            "/api/teams/{teamId}/cycles",
            get(rest::cycles_list).post(rest::cycles_create),
        )
        .route(
            "/api/teams/{teamId}/cycles/{cycleId}/history",
            get(rest::cycle_history_get),
        )
        .route(
            "/api/teams/{teamId}/projects",
            get(rest::projects_list).post(rest::projects_create),
        )
        .route(
            "/api/teams/{teamId}/projects/{projectId}/archive",
            post(rest::project_archive_post),
        )
        .route(
            "/api/teams/{teamId}/projects/{projectId}/phases",
            get(rest::project_phases_list).post(rest::project_phases_create),
        )
        .route(
            "/api/teams/{teamId}/initiatives",
            get(rest::initiatives_list).post(rest::initiatives_create),
        )
        .route(
            "/api/teams/{teamId}/releases",
            get(rest::releases_list).post(rest::releases_create),
        )
        // Knowledge & Docs
        .route(
            "/api/teams/{teamId}/documents",
            get(rest::documents_list).post(rest::documents_create),
        )
        .route(
            "/api/teams/{teamId}/documents/{docId}",
            patch(rest::document_update)
                .put(rest::document_update)
                .delete(rest_phase4_b::document_delete),
        )
        .route(
            "/api/workspaces/{workspaceId}/knowledge/spaces",
            get(rest::knowledge_spaces_list).post(rest::knowledge_spaces_create),
        )
        .route(
            "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/share-links",
            post(rest::knowledge_share_link_create),
        )
        // Customers, Asks, Inbox
        .route(
            "/api/teams/{teamId}/customers",
            get(rest::customers_list).post(rest::customers_create),
        )
        .route(
            "/api/teams/{teamId}/customers/{customerId}/archive",
            post(rest::customer_archive_post),
        )
        .route(
            "/api/teams/{teamId}/customers/{customerId}/requests",
            post(rest::customer_requests_create),
        )
        .route(
            "/api/teams/{teamId}/customers/requests/{requestId}/share",
            post(rest::customer_request_share),
        )
        .route("/api/teams/{teamId}/ask", post(rest::ask_rotate_post))
        .route("/api/teams/{teamId}/inbox", get(rest::inbox_list))
        .route(
            "/api/teams/{teamId}/inbox/{notificationId}",
            patch(rest::inbox_mark),
        )
        // Reporting & Audit
        .route("/api/teams/{teamId}/analytics", get(rest::analytics_get))
        .route("/api/teams/{teamId}/flow", get(rest::flow_report_get))
        .route("/api/teams/{teamId}/export", get(rest::export_csv_get))
        .route("/api/teams/{teamId}/audit", get(rest::audit_list))
        // API Keys, Agents, Service Accounts
        .route(
            "/api/teams/{teamId}/api-keys",
            get(rest::api_keys_list).post(rest::api_keys_create),
        )
        .route(
            "/api/teams/{teamId}/api-keys/{keyId}",
            delete(rest::api_keys_revoke),
        )
        .route(
            "/api/teams/{teamId}/agent/claims",
            get(rest::agent_claims_list).post(rest::agent_claims_create),
        )
        .route(
            "/api/teams/{teamId}/agent/claims/{issueId}/heartbeat",
            post(rest::agent_claim_heartbeat),
        )
        .route(
            "/api/teams/{teamId}/agent/claims/{issueId}/release",
            post(rest::agent_claim_release),
        )
        .route(
            "/api/teams/{teamId}/agent/claims/{issueId}/result",
            post(rest::agent_claim_result),
        )
        .route(
            "/api/teams/{teamId}/agent/context",
            post(rest::agent_context_create),
        )
        .route(
            "/api/teams/{teamId}/service-accounts",
            post(rest::service_accounts_create),
        )
        // Import & Export
        .route(
            "/api/teams/{teamId}/import/csv/preview",
            post(rest::import_csv_preview_post),
        )
        .route(
            "/api/teams/{teamId}/import/csv",
            post(rest::import_csv_run_post),
        )
        .route(
            "/api/teams/{teamId}/import/runs",
            get(rest::import_runs_list).post(rest::import_runs_create),
        )
        // Webhooks & SCIM
        .route(
            "/api/teams/{teamId}/webhooks",
            get(rest::webhooks_list).post(rest::webhooks_create),
        )
        .route(
            "/api/teams/{teamId}/webhooks/{webhookId}",
            delete(rest::webhooks_delete),
        )
        .route(
            "/api/scim/ServiceProviderConfig",
            get(rest::scim_service_provider_config),
        )
        .route(
            "/api/scim/ResourceTypes",
            get(rest_inbound::scim_resource_types_get),
        )
        .route(
            "/api/scim/Users",
            get(rest::scim_users_list).post(rest_inbound::scim_users_create),
        )
        .route(
            "/api/scim/Users/{id}",
            patch(rest_inbound::scim_user_patch).put(rest_inbound::scim_user_patch),
        )
        .route("/api/scim/Groups", get(rest_inbound::scim_groups_list))
        .route(
            "/api/github/webhook",
            post(rest_inbound::github_webhook_post),
        )
        .route(
            "/api/gitlab/webhook",
            post(rest_inbound::gitlab_webhook_post),
        )
        .route("/api/slack/events", post(rest_inbound::slack_events_post))
        .route(
            "/api/ask/{token}",
            get(rest_inbound::public_ask_get).post(rest_inbound::public_ask_post),
        )
        .route(
            "/api/auth/saml/metadata",
            get(rest_inbound::saml_metadata_get),
        )
        // Operations, Diagnostics, Backups, Jobs, Files
        .route(
            "/api/teams/{teamId}/diagnostics",
            get(rest::diagnostics_get),
        )
        .route(
            "/api/teams/{teamId}/diagnostics/bundle",
            get(rest::diagnostics_bundle_get),
        )
        .route("/api/teams/{teamId}/backups", post(rest::backups_create))
        .route("/api/teams/{teamId}/jobs", get(rest::jobs_list_get))
        .route("/api/teams/{teamId}/events", get(rest::events_list_get))
        .route("/api/cron/jobs", get(rest::cron_jobs_run))
        .route("/api/teams/{teamId}/uploads", post(rest::upload_file_post))
        .route("/api/files/{*key}", get(rest::serve_file_get))
        // GraphQL (both Team & Linear schemas)
        .route("/api/graphql", post(graphql::root_graphql_handler))
        .route(
            "/api/teams/{teamId}/graphql",
            post(graphql::team_graphql_handler),
        )
        // Extended Issue, Planning, Knowledge, Identity & Governance Routes
        .route(
            "/api/teams/{teamId}/issues/bulk",
            post(rest_extra::issues_bulk_post),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/move",
            post(rest_extra::issue_move_post),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/subscribe",
            post(rest_extra::issue_subscribe_post),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/presence",
            post(rest_extra::issue_presence_post),
        )
        .route(
            "/api/teams/{teamId}/issues/{issueId}/links",
            get(rest_extra::issue_links_list).post(rest_extra::issue_links_create),
        )
        .route(
            "/api/teams/{teamId}/deleted",
            get(rest_extra::deleted_issues_list),
        )
        .route(
            "/api/teams/{teamId}/deleted/{issueId}/recover",
            post(rest_extra::deleted_issue_recover),
        )
        .route(
            "/api/teams/{teamId}/comments/{commentId}",
            patch(rest_extra::comment_patch).delete(rest_extra::comment_delete),
        )
        .route(
            "/api/teams/{teamId}/comments/{commentId}/resolve",
            post(rest_extra::comment_resolve_post),
        )
        .route(
            "/api/teams/{teamId}/labels/{labelId}",
            patch(rest_extra::label_patch),
        )
        .route(
            "/api/teams/{teamId}/templates",
            get(rest_extra::templates_list).post(rest_extra::templates_create),
        )
        .route(
            "/api/teams/{teamId}/cycles/{cycleId}/activate",
            post(rest_extra::cycle_activate_post),
        )
        .route(
            "/api/teams/{teamId}/cycles/{cycleId}/pause",
            post(rest_extra::cycle_pause_post),
        )
        .route(
            "/api/teams/{teamId}/cycles/{cycleId}/resume",
            post(rest_extra::cycle_resume_post),
        )
        .route(
            "/api/teams/{teamId}/cycles/{cycleId}/advance",
            post(rest_extra::cycle_advance_post),
        )
        .route(
            "/api/teams/{teamId}/projects/{projectId}/milestones",
            get(rest_extra::project_milestones_list).post(rest_extra::project_milestones_create),
        )
        .route(
            "/api/teams/{teamId}/projects/{projectId}/updates",
            get(rest_extra::project_updates_list).post(rest_extra::project_updates_create),
        )
        .route(
            "/api/teams/{teamId}/phases/{phaseId}/evaluate",
            get(rest_extra::phase_evaluate_get),
        )
        .route(
            "/api/teams/{teamId}/phases/{phaseId}/transition",
            post(rest_extra::phase_transition_post),
        )
        .route(
            "/api/teams/{teamId}/documents/{docId}/revisions",
            get(rest_extra::document_revisions_list),
        )
        .route(
            "/api/teams/{teamId}/documents/{docId}/revisions/{revisionId}/restore",
            post(rest_extra::document_revision_restore),
        )
        .route(
            "/api/teams/{teamId}/documents/{docId}/reviews",
            post(rest_extra::document_review_request),
        )
        .route(
            "/api/teams/{teamId}/documents/{docId}/reviews/{reviewId}",
            patch(rest_extra::document_review_decide),
        )
        .route("/api/share/{token}", get(rest_extra::public_share_get))
        .route(
            "/api/customer-progress",
            post(rest_extra::public_customer_progress_post),
        )
        .route(
            "/api/account/two-factor/begin",
            post(rest_extra::two_factor_begin),
        )
        .route(
            "/api/account/two-factor/confirm",
            post(rest_extra::two_factor_confirm),
        )
        .route(
            "/api/account/two-factor/disable",
            post(rest_extra::two_factor_disable),
        )
        .route("/api/oauth/register", post(rest_extra::oauth_register_post))
        .route(
            "/api/teams/{teamId}/credentials",
            get(rest_extra::credentials_list).post(rest_extra::credentials_create),
        )
        .route(
            "/api/teams/{teamId}/proposals",
            get(rest_extra::proposals_list).post(rest_extra::proposals_create),
        )
        .route(
            "/api/teams/{teamId}/proposals/{proposalId}",
            patch(rest_extra::proposal_review_patch),
        )
        .route(
            "/api/teams/{teamId}/insight-reports",
            get(rest_extra::insight_reports_list).post(rest_extra::insight_reports_create),
        )
        .route(
            "/api/teams/{teamId}/dashboards",
            get(rest_extra::dashboards_list).post(rest_extra::dashboards_create),
        )
        // OAuth 2.0 PKCE, Password Reset, Profile, Privacy, Roadmap, Dependencies, Pipelines, Collab WS
        .route(
            "/api/oauth/authorize",
            post(rest_wave2::oauth_authorize_post),
        )
        .route("/api/oauth/token", post(rest_wave2::oauth_token_post))
        .route("/api/oauth/revoke", post(rest_wave2::oauth_revoke_post))
        .route(
            "/api/teams/{teamId}/oauth-apps",
            get(rest_wave2::oauth_apps_list),
        )
        .route(
            "/api/auth/forgot-password",
            post(rest_wave2::forgot_password_post),
        )
        .route(
            "/api/auth/reset-password",
            post(rest_wave2::reset_password_post),
        )
        .route(
            "/api/account/profile",
            patch(rest_wave2::account_profile_patch),
        )
        .route("/api/account/erase", post(rest_wave2::account_erase_post))
        .route("/api/teams/{teamId}/roadmap", get(rest_wave2::roadmap_get))
        .route(
            "/api/teams/{teamId}/projects/dependencies",
            get(rest_wave2::project_dependencies_get).post(rest_wave2::project_dependencies_post),
        )
        .route(
            "/api/teams/{teamId}/initiatives/{initiativeId}/updates",
            get(rest_wave2::initiative_updates_list).post(rest_wave2::initiative_updates_create),
        )
        .route(
            "/api/teams/{teamId}/pipelines",
            get(rest_wave2::pipelines_list).post(rest_wave2::pipelines_create),
        )
        .route(
            "/api/teams/{teamId}/page-templates",
            get(rest_wave2::page_templates_list).post(rest_wave2::page_templates_create),
        )
        .route(
            "/api/teams/{teamId}/audit/export",
            get(rest_wave2::audit_export_csv_get),
        )
        .route(
            "/api/teams/{teamId}/export/linear",
            post(rest_wave2::export_linear_post),
        )
        .route(
            "/api/teams/{teamId}/documents/{docId}/collab",
            get(collab::document_collab_ws),
        )
        // Streamable HTTP MCP
        .route("/api/mcp", post(mcp::mcp_root_post))
        .route("/api/mcp/readonly", post(mcp::mcp_readonly_post))
        .route("/api/mcp/teams/{teamId}", post(mcp::mcp_team_post))
        .layer(RequestBodyLimitLayer::new(30 * 1024 * 1024))
        .layer(TraceLayer::new_for_http())
        .layer(axum_mw::from_fn(middleware::local_security_middleware))
        .with_state(services);

    if let Some(dist_dir) = ui_dist
        && dist_dir.exists()
    {
        let index = dist_dir.join("index.html");
        let serve_spa = ServeDir::new(dist_dir).not_found_service(ServeFile::new(index));
        return api.fallback_service(serve_spa);
    }

    api
}

/// Starts the loopback-only HTTP server on `127.0.0.1:<port>` with graceful shutdown and WAL checkpoint.
pub async fn serve<F>(services: AppServices, shutdown: F) -> anyhow::Result<()>
where
    F: Future<Output = ()> + Send + 'static,
{
    let addr: SocketAddr = format!("{}:{}", services.config.host, services.config.port).parse()?;
    let router = build_router(services.clone());

    let listener = tokio::net::TcpListener::bind(addr).await?;
    info!(%addr, "Verk local server listening");

    // Periodic background job ticker (runs every 60s while app is open)
    let job_services = services.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(60));
        loop {
            interval.tick().await;
            let _ = verk_services::jobs::run_due_jobs(
                &job_services.db,
                &job_services.config,
                &job_services.storage,
                25,
            )
            .await;
        }
    });

    axum::serve(listener, router)
        .with_graceful_shutdown(shutdown)
        .await?;

    // Checkpoint WAL cleanly on exit
    let _ = services.db.checkpoint_wal().await;
    Ok(())
}
