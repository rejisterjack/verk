use std::borrow::Cow;

use axum::Router;
use axum::routing::{MethodRouter, delete, get, patch, post, put};
use verk_services::AppServices;

use crate::{
    collab, graphql, mcp, rest, rest_completion, rest_extra, rest_github, rest_inbound,
    rest_phase4, rest_phase4_b, rest_scm, rest_wave2, rest_workspace,
};

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq, Ord, PartialOrd)]
pub enum RouteMethod {
    Get,
    Post,
    Patch,
    Put,
    Delete,
}

impl RouteMethod {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
            Self::Patch => "PATCH",
            Self::Put => "PUT",
            Self::Delete => "DELETE",
        }
    }

    pub const fn as_openapi_str(self) -> &'static str {
        match self {
            Self::Get => "get",
            Self::Post => "post",
            Self::Patch => "patch",
            Self::Put => "put",
            Self::Delete => "delete",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq, Ord, PartialOrd)]
pub struct RouteEntry {
    pub method: RouteMethod,
    pub path: &'static str,
}

impl RouteEntry {
    /// Returns OpenAPI path syntax, normalizing Axum catch-alls (`{*key}`) to `{key}`.
    pub fn openapi_path(self) -> Cow<'static, str> {
        if self.path.contains("{*") {
            Cow::Owned(self.path.replace("{*", "{"))
        } else {
            Cow::Borrowed(self.path)
        }
    }
}

pub(crate) struct CatalogRouter {
    pub router: Router<AppServices>,
    pub routes: Vec<RouteEntry>,
}

struct CatalogBuilder {
    router: Router<AppServices>,
    routes: Vec<RouteEntry>,
}

impl CatalogBuilder {
    fn new() -> Self {
        Self {
            router: Router::new(),
            routes: Vec::new(),
        }
    }

    fn add(
        &mut self,
        path: &'static str,
        method: RouteMethod,
        method_router: MethodRouter<AppServices>,
    ) {
        self.router = std::mem::take(&mut self.router).route(path, method_router);
        self.routes.push(RouteEntry { method, path });
    }

    fn finish(self) -> CatalogRouter {
        CatalogRouter {
            router: self.router,
            routes: self.routes,
        }
    }
}

macro_rules! add_route {
    ($builder:ident, $path:literal, GET, $handler:path) => {
        $builder.add($path, RouteMethod::Get, get($handler));
    };
    ($builder:ident, $path:literal, POST, $handler:path) => {
        $builder.add($path, RouteMethod::Post, post($handler));
    };
    ($builder:ident, $path:literal, PATCH, $handler:path) => {
        $builder.add($path, RouteMethod::Patch, patch($handler));
    };
    ($builder:ident, $path:literal, PUT, $handler:path) => {
        $builder.add($path, RouteMethod::Put, put($handler));
    };
    ($builder:ident, $path:literal, DELETE, $handler:path) => {
        $builder.add($path, RouteMethod::Delete, delete($handler));
    };
}

macro_rules! route {
    ($builder:ident, $path:literal, $($method:ident => $handler:path),+ $(,)?) => {
        $(add_route!($builder, $path, $method, $handler);)+
    };
}

/// Constructs both the Axum router and its inventory from the same declarations.
pub(crate) fn build_catalog_router() -> CatalogRouter {
    let mut builder = CatalogBuilder::new();

    route!(builder, "/api/health", GET => rest::health);
    route!(builder, "/api/openapi", GET => rest::openapi_spec);
    route!(builder, "/.well-known/mcp/server-card.json", GET => rest::mcp_server_card);
    route!(builder, "/llms.txt", GET => rest::llms_txt);
    route!(builder, "/llms-full.txt", GET => rest::llms_txt);
    route!(builder, "/api/auth/register", POST => rest::auth_register);
    route!(builder, "/api/auth/login", POST => rest::auth_login);
    route!(builder, "/api/auth/logout", POST => rest::auth_logout);
    route!(builder, "/api/auth/me", GET => rest::auth_me);
    route!(builder, "/api/auth/password", POST => rest::auth_change_password);
    route!(builder, "/api/account/sessions", GET => rest::account_sessions);
    route!(builder, "/api/account/sessions/revoke-all", POST => rest::account_revoke_all_sessions);
    route!(builder, "/api/account/export", GET => rest::account_export);
    route!(builder, "/api/workspaces", GET => rest::workspaces_list);
    route!(builder, "/api/workspaces/{workspaceId}", GET => rest_phase4::workspace_get);
    route!(builder, "/api/workspaces/{workspaceId}/teams", GET => rest_phase4::workspace_teams_get, POST => rest_phase4::workspace_teams_post);
    route!(builder, "/api/workspaces/{workspaceId}/invites", GET => rest_phase4::workspace_invites_get, POST => rest_phase4::workspace_invites_post);
    route!(builder, "/api/workspaces/{workspaceId}/invites/{inviteId}", DELETE => rest_phase4::workspace_invite_delete);
    route!(builder, "/api/workspaces/{workspaceId}/invites/{inviteId}/resend", POST => rest_phase4::workspace_invite_resend_post);
    route!(builder, "/api/workspace-invites/{token}/accept", POST => rest_phase4::workspace_invite_accept_post);
    route!(builder, "/api/teams", GET => rest::teams_list, POST => rest::teams_create);
    route!(builder, "/api/teams/{teamId}", GET => rest::team_get, PATCH => rest::team_patch, DELETE => rest_phase4::team_delete);
    route!(builder, "/api/teams/{teamId}/leave", POST => rest_phase4::team_leave_post);
    route!(builder, "/api/invites/{token}/accept", POST => rest_phase4::invite_accept_post);
    route!(builder, "/api/teams/{teamId}/invites/{inviteId}", DELETE => rest_phase4::invite_revoke_delete);
    route!(builder, "/api/teams/{teamId}/invites/{inviteId}/resend", POST => rest::team_invite_resend);
    route!(builder, "/api/workspaces/{workspaceId}/members", GET => rest_phase4::workspace_members_get);
    route!(builder, "/api/workspaces/{workspaceId}/members/{membershipId}", PATCH => rest_phase4::workspace_member_patch, DELETE => rest_phase4::workspace_member_delete);
    route!(builder, "/api/workspaces/{workspaceId}/controls", GET => rest_phase4_b::workspace_controls_get, PUT => rest_phase4_b::workspace_controls_put);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/sub-issues", GET => rest_phase4::sub_issues_get);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/schedule", GET => rest_phase4::issue_schedule_get, POST => rest_phase4::issue_schedule_post);
    route!(builder, "/api/teams/{teamId}/relations/{relationId}", DELETE => rest_phase4::relation_delete);
    route!(builder, "/api/teams/{teamId}/attachments/{attachmentId}", DELETE => rest_phase4::attachment_delete);
    route!(builder, "/api/teams/{teamId}/drafts/{draftId}", DELETE => rest_phase4::draft_delete);
    route!(builder, "/api/teams/{teamId}/drafts/{draftId}/publish", POST => rest_phase4::draft_publish_post);
    route!(builder, "/api/teams/{teamId}/workflow/reorder", POST => rest_phase4::workflow_reorder_post);
    route!(builder, "/api/teams/{teamId}/triage/rules", GET => rest_phase4::triage_rules_list, POST => rest_phase4::triage_rules_create);
    route!(builder, "/api/teams/{teamId}/my-issues/{tab}/settings", GET => rest_workspace::tab_settings, PUT => rest_workspace::update_tab);
    route!(builder, "/api/teams/{teamId}/my-issues", GET => rest_phase4::my_issues_get);
    route!(builder, "/api/teams/{teamId}/search/reindex", GET => rest_phase4::search_reindex_get, POST => rest_phase4::search_reindex_post);
    route!(builder, "/api/teams/{teamId}/projects/{projectId}", GET => rest_completion::project_get, PATCH => rest_wave2::planning_project_patch);
    route!(builder, "/api/teams/{teamId}/phases/{phaseId}/requirements", POST => rest_wave2::planning_phase_requirements_post);
    route!(builder, "/api/teams/{teamId}/phase-requirements/{reqId}/satisfy", POST => rest_wave2::planning_phase_requirement_satisfy_post);
    route!(builder, "/api/teams/{teamId}/pipelines/{pipelineId}/notes", POST => rest_phase4_b::release_notes_post);
    route!(builder, "/api/teams/{teamId}/documents/{docId}/comments", GET => rest_phase4_b::document_comments_list, POST => rest_phase4_b::document_comments_post);
    route!(builder, "/api/teams/{teamId}/customers/{customerId}/contacts", GET => rest_phase4_b::customer_contacts_list, POST => rest_phase4_b::customer_contacts_post);
    route!(builder, "/api/teams/{teamId}/dashboards/{dashboardId}/widgets", POST => rest_phase4_b::dashboard_widgets_post);
    route!(builder, "/api/teams/{teamId}/webhooks/{webhookId}/deliveries", GET => rest_phase4_b::webhook_deliveries_get);
    route!(builder, "/api/teams/{teamId}/slack/mappings", GET => rest_workspace::slack_mappings, POST => rest_workspace::map_slack);
    route!(builder, "/api/teams/{teamId}/slack/mappings/{mapping}", DELETE => rest_workspace::unmap_slack);
    route!(builder, "/api/teams/{teamId}/members", GET => rest::team_members_list);
    route!(builder, "/api/teams/{teamId}/access-policy", GET => rest_workspace::team_access_get, PUT => rest_workspace::team_access_save);
    route!(builder, "/api/teams/{teamId}/invites", GET => rest::team_invites_list, POST => rest::team_invites_create);
    route!(builder, "/api/teams/{teamId}/members/{membershipId}", PATCH => rest::team_member_patch, DELETE => rest::team_member_delete);
    route!(builder, "/api/teams/{teamId}/preferences", GET => rest::team_preferences_get, PUT => rest::team_preferences_put);
    route!(builder, "/api/teams/{teamId}/today", GET => rest::today);
    route!(builder, "/api/teams/{teamId}/issues", GET => rest::issues_list, POST => rest::issues_create);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}", GET => rest::issue_get, PATCH => rest::issue_patch, DELETE => rest::issue_delete);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/archive", POST => rest::issue_archive, DELETE => rest::issue_restore);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/comments", GET => rest::issue_comments_list, POST => rest::issue_comments_create);
    route!(builder, "/api/teams/{teamId}/comments/{commentId}/reactions", POST => rest::comment_reaction_toggle);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/relations", GET => rest::issue_relations_list, POST => rest::issue_relations_create);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/attachments", GET => rest::issue_attachments_list);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/activity", GET => rest::issue_activity_list);
    route!(builder, "/api/teams/{teamId}/labels", GET => rest::labels_list, POST => rest::labels_create);
    route!(builder, "/api/teams/{teamId}/drafts", GET => rest::drafts_list, POST => rest::drafts_save);
    route!(builder, "/api/teams/{teamId}/workflow", GET => rest::workflow_list, POST => rest::workflow_create);
    route!(builder, "/api/teams/{teamId}/workflow/{statusId}", PATCH => rest_phase4::workflow_patch, DELETE => rest::workflow_delete);
    route!(builder, "/api/teams/{teamId}/triage/policy", GET => rest_workspace::triage_policy, PUT => rest_workspace::set_triage_policy);
    route!(builder, "/api/teams/{teamId}/triage", GET => rest::triage_list);
    route!(builder, "/api/teams/{teamId}/triage/{issueId}", POST => rest::triage_decide);
    route!(builder, "/api/teams/{teamId}/issue-lifecycle", GET => rest_workspace::cleanup, POST => rest_workspace::preview_cleanup, PUT => rest_workspace::configure_cleanup);
    route!(builder, "/api/teams/{teamId}/automations/simulate", POST => rest_workspace::simulate_rule);
    route!(builder, "/api/teams/{teamId}/automations/order", PUT => rest_workspace::order_rules);
    route!(builder, "/api/teams/{teamId}/automations", GET => rest::automations_list, POST => rest::automations_create);
    route!(builder, "/api/teams/{teamId}/automations/{automationId}", PATCH => rest::automations_patch, DELETE => rest::automations_delete);
    route!(builder, "/api/teams/{teamId}/views", GET => rest::views_list, POST => rest::views_create);
    route!(builder, "/api/teams/{teamId}/views/{viewId}", PATCH => rest_phase4::view_patch, DELETE => rest::views_delete);
    route!(builder, "/api/teams/{teamId}/favorites", GET => rest::favorites_list, POST => rest::favorites_toggle);
    route!(builder, "/api/teams/{teamId}/search", GET => rest::search_handler);
    route!(builder, "/api/teams/{teamId}/cycles", GET => rest::cycles_list, POST => rest::cycles_create);
    route!(builder, "/api/teams/{teamId}/cycles/{cycleId}/capacity", GET => rest_workspace::capacity, PUT => rest_workspace::update_capacity);
    route!(builder, "/api/teams/{teamId}/cycles/{cycleId}/history", GET => rest::cycle_history_get);
    route!(builder, "/api/teams/{teamId}/projects", GET => rest::projects_list, POST => rest::projects_create);
    route!(builder, "/api/teams/{teamId}/projects/{projectId}/archive", POST => rest::project_archive_post, DELETE => rest_completion::project_unarchive_delete);
    route!(builder, "/api/teams/{teamId}/projects/{projectId}/phases", GET => rest::project_phases_list, POST => rest::project_phases_create);
    route!(builder, "/api/teams/{teamId}/initiatives", GET => rest::initiatives_list, POST => rest::initiatives_create);
    route!(builder, "/api/teams/{teamId}/releases", GET => rest::releases_list, POST => rest::releases_create);
    route!(builder, "/api/teams/{teamId}/documents", GET => rest::documents_list, POST => rest::documents_create);
    route!(builder, "/api/teams/{teamId}/documents/{docId}", PATCH => rest::document_update, PUT => rest::document_update, DELETE => rest_phase4_b::document_delete);
    route!(builder, "/api/workspaces/{workspaceId}/knowledge/spaces", GET => rest::knowledge_spaces_list, POST => rest::knowledge_spaces_create);
    route!(builder, "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/share-links", GET => rest::knowledge_share_links_list, POST => rest::knowledge_share_link_create, DELETE => rest::knowledge_share_link_revoke);
    route!(builder, "/api/workspaces/{workspaceId}/phase-templates", GET => rest_wave2::phase_templates_list, POST => rest_wave2::phase_templates_create);
    route!(builder, "/api/workspaces/{workspaceId}/phase-templates/{templateId}", PATCH => rest_wave2::phase_template_update, DELETE => rest_wave2::phase_template_delete);
    route!(builder, "/api/teams/{teamId}/projects/{projectId}/phases/from-template", POST => rest_wave2::project_phases_from_template);
    route!(builder, "/api/teams/{teamId}/customer-demand", GET => rest_workspace::demand);
    route!(builder, "/api/teams/{teamId}/customers", GET => rest::customers_list, POST => rest::customers_create);
    route!(builder, "/api/teams/{teamId}/customers/{customerId}/archive", POST => rest::customer_archive_post);
    route!(builder, "/api/teams/{teamId}/customers/{customerId}", GET => rest_phase4_b::customer_get, PATCH => rest_phase4_b::customer_patch);
    route!(builder, "/api/teams/{teamId}/customers/{customerId}/contacts/{contactId}", PATCH => rest_phase4_b::customer_contact_patch, DELETE => rest_phase4_b::customer_contact_delete);
    route!(builder, "/api/teams/{teamId}/customers/{customerId}/requests/{requestId}", GET => rest_phase4_b::customer_request_get, PATCH => rest_phase4_b::customer_request_patch, DELETE => rest_phase4_b::customer_request_delete);
    route!(builder, "/api/teams/{teamId}/customers/{customerId}/requests/{requestId}/updates", GET => rest_phase4_b::customer_request_history_get);
    route!(builder, "/api/teams/{teamId}/customers/{customerId}/requests", GET => rest_phase4_b::customer_requests_list, POST => rest::customer_requests_create);
    route!(builder, "/api/teams/{teamId}/customers/requests/{requestId}/share", POST => rest::customer_request_share);
    route!(builder, "/api/teams/{teamId}/ask", POST => rest::ask_rotate_post);
    route!(builder, "/api/teams/{teamId}/notifications", GET => rest_phase4_b::notifications_list);
    route!(builder, "/api/teams/{teamId}/notifications/{notificationId}", PATCH => rest_phase4_b::notification_patch);
    route!(builder, "/api/teams/{teamId}/notifications/mark-all", POST => rest_phase4_b::notifications_mark_all);
    route!(builder, "/api/teams/{teamId}/notifications/desktop", GET => rest_workspace::desktop_notifications);
    route!(builder, "/api/teams/{teamId}/notifications/preferences", GET => rest_phase4_b::notification_preferences_get, PUT => rest_phase4_b::notification_preferences_put);
    route!(builder, "/api/teams/{teamId}/inbox", GET => rest::inbox_list);
    route!(builder, "/api/teams/{teamId}/inbox/{notificationId}", PATCH => rest::inbox_mark);
    route!(builder, "/api/teams/{teamId}/analytics", GET => rest::analytics_get);
    route!(builder, "/api/teams/{teamId}/flow", GET => rest::flow_report_get);
    route!(builder, "/api/teams/{teamId}/export", GET => rest::export_csv_get);
    route!(builder, "/api/teams/{teamId}/audit", GET => rest::audit_list);
    route!(builder, "/api/teams/{teamId}/api-keys", GET => rest::api_keys_list, POST => rest::api_keys_create);
    route!(builder, "/api/teams/{teamId}/api-keys/{keyId}", DELETE => rest::api_keys_revoke);
    route!(builder, "/api/teams/{teamId}/agent/grant", PUT => rest_workspace::delegation_grant);
    route!(builder, "/api/teams/{teamId}/agent/runs", GET => rest_workspace::delegation_overview, POST => rest_workspace::delegation_start);
    route!(builder, "/api/teams/{teamId}/agent/runs/{run}", PATCH => rest_workspace::delegation_transition);
    route!(builder, "/api/teams/{teamId}/memory", GET => rest_extra::memory_list, POST => rest_extra::memory_propose);
    route!(builder, "/api/teams/{teamId}/memory/decisions/{decisionId}", POST => rest_extra::memory_review);
    route!(builder, "/api/teams/{teamId}/memory/plans", POST => rest_extra::memory_plan);
    route!(builder, "/api/teams/{teamId}/memory/plans/{planId}", POST => rest_extra::memory_apply);
    route!(builder, "/api/teams/{teamId}/agent/policy", GET => rest::agent_policy, PUT => rest::save_agent_policy);
    route!(builder, "/api/teams/{teamId}/agent/context-state/{issueId}", GET => rest::agent_context_state);
    route!(builder, "/api/teams/{teamId}/agent/results", GET => rest::agent_results);
    route!(builder, "/api/teams/{teamId}/agent/results/{resultId}/review", POST => rest::agent_review);
    route!(builder, "/api/teams/{teamId}/agent/claims", GET => rest::agent_claims_list, POST => rest::agent_claims_create);
    route!(builder, "/api/teams/{teamId}/agent/claims/{issueId}/heartbeat", POST => rest::agent_claim_heartbeat);
    route!(builder, "/api/teams/{teamId}/agent/claims/{issueId}/release", POST => rest::agent_claim_release);
    route!(builder, "/api/teams/{teamId}/agent/claims/{issueId}/result", POST => rest::agent_claim_result);
    route!(builder, "/api/teams/{teamId}/agent/context", POST => rest::agent_context_create);
    route!(builder, "/api/teams/{teamId}/agent/context/{snapshotId}", GET => rest::agent_context_get);
    route!(builder, "/api/teams/{teamId}/service-accounts", GET => rest::service_accounts_list, POST => rest::service_accounts_create);
    route!(builder, "/api/teams/{teamId}/service-accounts/{serviceAccountId}", PATCH => rest::service_accounts_update, DELETE => rest::service_accounts_revoke);
    route!(builder, "/api/teams/{teamId}/import/csv/preview", POST => rest::import_csv_preview_post);
    route!(builder, "/api/teams/{teamId}/import/csv", POST => rest::import_csv_run_post);
    route!(builder, "/api/teams/{teamId}/import/runs/{runId}/control", POST => rest::import_run_control);
    route!(builder, "/api/teams/{teamId}/import/discover", POST => rest_workspace::discover_linear);
    route!(builder, "/api/teams/{teamId}/import/runs/{runId}/report", GET => rest_workspace::import_report);
    route!(builder, "/api/teams/{teamId}/import/runs", GET => rest::import_runs_list, POST => rest::import_runs_create);
    route!(builder, "/api/teams/{teamId}/webhooks", GET => rest::webhooks_list, POST => rest::webhooks_create);
    route!(builder, "/api/teams/{teamId}/webhooks/{webhookId}/rotate-secret", POST => rest_inbound::webhook_rotate_secret_post);
    route!(builder, "/api/teams/{teamId}/webhook-deliveries/{deliveryId}/retry", POST => rest_inbound::webhook_delivery_retry_post);
    route!(builder, "/api/teams/{teamId}/webhooks/{webhookId}", PATCH => rest_inbound::webhook_patch, DELETE => rest::webhooks_delete);
    route!(builder, "/api/scim/ServiceProviderConfig", GET => rest::scim_service_provider_config);
    route!(builder, "/api/scim/ResourceTypes", GET => rest_inbound::scim_resource_types_get);
    route!(builder, "/api/scim/Users", GET => rest_inbound::scim_users_list, POST => rest_inbound::scim_users_create);
    route!(builder, "/api/scim/Users/{id}", GET => rest_inbound::scim_user_get, DELETE => rest_inbound::scim_user_delete, PATCH => rest_inbound::scim_user_patch, PUT => rest_inbound::scim_user_patch);
    route!(builder, "/api/scim/Groups", GET => rest_inbound::scim_groups_list, POST => rest_completion::scim_groups_create);
    route!(builder, "/api/scim/Groups/{id}", GET => rest_completion::scim_group_get, PUT => rest_completion::scim_group_update, PATCH => rest_completion::scim_group_update, DELETE => rest_completion::scim_group_delete);
    route!(builder, "/api/github/webhook", POST => rest_inbound::github_webhook_post);
    route!(builder, "/api/gitlab/webhook", POST => rest_inbound::gitlab_webhook_post);
    route!(builder, "/api/slack/events", POST => rest_inbound::slack_events_post);
    route!(builder, "/api/ask-status/verify", POST => rest_workspace::verify_request_email);
    route!(builder, "/api/ask-status", POST => rest_workspace::public_status);
    route!(builder, "/api/teams/{teamId}/ask-forms", GET => rest_workspace::forms, POST => rest_workspace::create_form);
    route!(builder, "/api/teams/{teamId}/ask-forms/{form}", DELETE => rest_workspace::disable_form);
    route!(builder, "/api/teams/{teamId}/requests", GET => rest_workspace::requests_list);
    route!(builder, "/api/teams/{teamId}/requests/{request}", PATCH => rest_workspace::decide_request, POST => rest_workspace::team_conversation);
    route!(builder, "/api/ask/{token}", GET => rest_inbound::public_ask_get, POST => rest_inbound::public_ask_post);
    route!(builder, "/api/auth/saml/metadata", GET => rest_inbound::saml_metadata_get);
    route!(builder, "/api/teams/{teamId}/diagnostics", GET => rest::diagnostics_get);
    route!(builder, "/api/teams/{teamId}/diagnostics/bundle", GET => rest::diagnostics_bundle_get);
    route!(builder, "/api/teams/{teamId}/backups", POST => rest::backups_create);
    route!(builder, "/api/teams/{teamId}/jobs", GET => rest::jobs_list_get);
    route!(builder, "/api/teams/{teamId}/events", GET => rest::events_list_get);
    route!(builder, "/api/cron/jobs", GET => rest::cron_jobs_run);
    builder.add(
        "/api/teams/{teamId}/uploads",
        RouteMethod::Post,
        post(rest::upload_file_post).layer(axum::extract::DefaultBodyLimit::max(26 * 1024 * 1024)),
    );
    route!(builder, "/api/files/{*key}", GET => rest::serve_file_get);
    route!(builder, "/api/graphql/linear", POST => crate::linear_graphql::handler);
    route!(builder, "/api/graphql", POST => graphql::root_graphql_handler);
    route!(builder, "/api/teams/{teamId}/graphql", POST => graphql::team_graphql_handler);
    route!(builder, "/api/teams/{teamId}/issues/bulk", POST => rest_extra::issues_bulk_post);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/move", POST => rest_extra::issue_move_post);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/subscribe", GET => rest_extra::issue_subscribe_get, POST => rest_extra::issue_subscribe_post);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/presence", POST => rest_extra::issue_presence_post);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/links/{linkId}", DELETE => rest_extra::issue_link_delete);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/links", GET => rest_extra::issue_links_list, POST => rest_extra::issue_links_create);
    route!(builder, "/api/teams/{teamId}/deleted", GET => rest_extra::deleted_issues_list);
    route!(builder, "/api/teams/{teamId}/deleted/{issueId}/recover", POST => rest_extra::deleted_issue_recover);
    route!(builder, "/api/teams/{teamId}/comments/{commentId}", PATCH => rest_extra::comment_patch, DELETE => rest_extra::comment_delete);
    route!(builder, "/api/teams/{teamId}/comments/{commentId}/resolve", POST => rest_extra::comment_resolve_post);
    route!(builder, "/api/teams/{teamId}/labels/{labelId}", PATCH => rest_extra::label_patch);
    route!(builder, "/api/teams/{teamId}/templates", GET => rest_extra::templates_list, POST => rest_extra::templates_create);
    route!(builder, "/api/teams/{teamId}/cycles/{cycleId}/activate", POST => rest_extra::cycle_activate_post);
    route!(builder, "/api/teams/{teamId}/cycles/{cycleId}/pause", POST => rest_extra::cycle_pause_post);
    route!(builder, "/api/teams/{teamId}/cycles/{cycleId}/resume", POST => rest_extra::cycle_resume_post);
    route!(builder, "/api/teams/{teamId}/cycles/{cycleId}/advance", POST => rest_extra::cycle_advance_post);
    route!(builder, "/api/teams/{teamId}/projects/{projectId}/milestones", GET => rest_extra::project_milestones_list, POST => rest_extra::project_milestones_create);
    route!(builder, "/api/teams/{teamId}/projects/{projectId}/updates", GET => rest_extra::project_updates_list, POST => rest_extra::project_updates_create);
    route!(builder, "/api/teams/{teamId}/phases/{phaseId}/evaluate", GET => rest_extra::phase_evaluate_get);
    route!(builder, "/api/teams/{teamId}/phases/{phaseId}/transition", POST => rest_wave2::planning_phase_transition_post);
    route!(builder, "/api/teams/{teamId}/documents/{docId}/links", PATCH => rest_extra::document_links);
    route!(builder, "/api/teams/{teamId}/documents/{docId}/export.md", GET => rest_extra::document_markdown);
    route!(builder, "/api/teams/{teamId}/documents/{docId}/revisions", GET => rest_extra::document_revisions_list);
    route!(builder, "/api/teams/{teamId}/documents/{docId}/revisions/{revisionId}/restore", POST => rest_extra::document_revision_restore);
    route!(builder, "/api/teams/{teamId}/documents/{docId}/reviews", POST => rest_extra::document_review_request);
    route!(builder, "/api/teams/{teamId}/documents/{docId}/reviews/{reviewId}", PATCH => rest_extra::document_review_decide);
    route!(builder, "/api/share/{token}", GET => rest_extra::public_share_get);
    route!(builder, "/api/customer-progress", POST => rest_extra::public_customer_progress_post);
    route!(builder, "/api/account/two-factor/begin", POST => rest_extra::two_factor_begin);
    route!(builder, "/api/account/two-factor/confirm", POST => rest_extra::two_factor_confirm);
    route!(builder, "/api/account/two-factor/disable", POST => rest_extra::two_factor_disable);
    route!(builder, "/api/oauth/register", POST => rest_extra::oauth_register_post);
    route!(builder, "/api/teams/{teamId}/credentials", GET => rest_extra::credentials_list, POST => rest_extra::credentials_create);
    route!(builder, "/api/teams/{teamId}/proposals", GET => rest_extra::proposals_list, POST => rest_extra::proposals_create);
    route!(builder, "/api/teams/{teamId}/proposals/{proposalId}", PATCH => rest_extra::proposal_review_patch);
    route!(builder, "/api/teams/{teamId}/insight-reports", GET => rest_extra::insight_reports_list, POST => rest_extra::insight_reports_create);
    route!(builder, "/api/teams/{teamId}/dashboards", GET => rest_extra::dashboards_list, POST => rest_extra::dashboards_create);
    route!(builder, "/api/oauth/authorize", POST => rest_wave2::oauth_authorize_post);
    route!(builder, "/api/oauth/token", POST => rest_wave2::oauth_token_post);
    route!(builder, "/api/oauth/revoke", POST => rest_wave2::oauth_revoke_post);
    route!(builder, "/api/teams/{teamId}/oauth-apps", GET => rest_wave2::oauth_apps_list);
    route!(builder, "/api/auth/forgot-password", POST => rest_wave2::forgot_password_post);
    route!(builder, "/api/auth/reset-password", POST => rest_wave2::reset_password_post);
    route!(builder, "/api/account/profile", PATCH => rest_wave2::account_profile_patch);
    route!(builder, "/api/account/erase", POST => rest_wave2::account_erase_post);
    route!(builder, "/api/teams/{teamId}/roadmap", GET => rest_wave2::roadmap_get);
    route!(builder, "/api/teams/{teamId}/projects/dependencies", GET => rest_wave2::project_dependencies_get, POST => rest_wave2::project_dependencies_post);
    route!(builder, "/api/teams/{teamId}/initiatives/{initiativeId}/updates", GET => rest_wave2::initiative_updates_list, POST => rest_wave2::initiative_updates_create);
    route!(builder, "/api/teams/{teamId}/pipelines", GET => rest_wave2::pipelines_list, POST => rest_wave2::pipelines_create);
    route!(builder, "/api/teams/{teamId}/page-templates", GET => rest_wave2::page_templates_list, POST => rest_wave2::page_templates_create);
    route!(builder, "/api/teams/{teamId}/audit/export", GET => rest_wave2::audit_export_csv_get);
    builder.add(
        "/api/teams/{teamId}/import/archive",
        RouteMethod::Post,
        post(rest_workspace::restore_archive)
            .layer(axum::extract::DefaultBodyLimit::max(25 * 1024 * 1024)),
    );
    route!(builder, "/api/teams/{teamId}/export/linear", GET => rest_wave2::export_linear_list, POST => rest_wave2::export_linear_post);
    route!(builder, "/api/teams/{teamId}/export/linear/{runId}", GET => rest_wave2::export_linear_download);
    route!(builder, "/api/teams/{teamId}/documents/{docId}/collab", GET => collab::document_collab_ws);
    route!(builder, "/api/mcp", GET => mcp::mcp_probe_get, POST => mcp::mcp_root_post);
    route!(builder, "/api/mcp/readonly", GET => mcp::mcp_probe_get, POST => mcp::mcp_readonly_post);
    route!(builder, "/api/mcp/teams/{teamId}", GET => mcp::mcp_probe_get, POST => mcp::mcp_team_post);
    route!(builder, "/api/mcp/skill.md", GET => rest_completion::mcp_skill_md_get);
    route!(builder, "/api/mcp/skill.zip", GET => rest_completion::mcp_skill_zip_get);

    // Well-known discovery, OAuth 2.1 MCP client lookup & connected apps, SAML, Passkeys, SSO, sessions
    route!(builder, "/.well-known/oauth-authorization-server", GET => rest_completion::oauth_authorization_server_metadata);
    route!(builder, "/.well-known/oauth-protected-resource", GET => rest_completion::oauth_protected_resource_metadata);
    route!(builder, "/.well-known/oauth-protected-resource/api/mcp", GET => rest_completion::oauth_protected_resource_metadata);
    route!(builder, "/.well-known/oauth-protected-resource/api/mcp/readonly", GET => rest_completion::oauth_protected_resource_readonly_metadata);
    route!(builder, "/.well-known/oauth-protected-resource/api/mcp/teams/{teamId}", GET => rest_completion::oauth_protected_resource_team_metadata);
    route!(builder, "/api/oauth/clients/{clientId}", GET => rest_wave2::oauth_client_get);
    route!(builder, "/api/account/connected-apps", GET => rest_wave2::connected_apps_list);
    route!(builder, "/api/account/connected-apps/{grantId}", DELETE => rest_wave2::connected_app_revoke);
    route!(builder, "/.well-known/verk-agent.json", GET => rest_completion::verk_agent_well_known);
    route!(builder, "/api/auth/saml/login", GET => rest_completion::saml_login_get);
    route!(builder, "/api/auth/saml/acs", POST => rest_completion::saml_acs_post);
    route!(builder, "/api/auth/saml/complete", GET => rest_completion::saml_complete_get);
    route!(builder, "/api/workspaces/{workspaceId}/extensions", GET => rest_workspace::extensions, POST => rest_workspace::install);
    route!(builder, "/api/workspaces/{workspaceId}/extensions/{installation}", DELETE => rest_workspace::revoke);
    route!(builder, "/api/workspaces/{workspaceId}/extensions/{installation}/deliveries", GET => rest_workspace::deliveries);
    route!(builder, "/api/workspaces/{workspaceId}/ai/policy", GET => rest_workspace::ai_policy, PATCH => rest_workspace::set_policy);
    route!(builder, "/api/workspaces/{workspaceId}/ai/generate", POST => rest_workspace::generate);
    route!(builder, "/api/workspaces/{workspaceId}/usage", GET => rest_workspace::usage, PUT => rest_workspace::set_limits);
    route!(builder, "/api/teams/{teamId}/connector-events", POST => rest_workspace::import_event);
    route!(builder, "/api/teams/{teamId}/connector-events/{delivery}/retry", POST => rest_workspace::retry);
    route!(builder, "/api/teams/{teamId}/reviews", GET => rest_workspace::inbox, POST => rest_workspace::save_review);
    route!(builder, "/api/teams/{teamId}/reviews/{review}", GET => rest_workspace::detail);
    route!(builder, "/api/teams/{teamId}/reviews/{review}/threads", POST => rest_workspace::comment);
    route!(builder, "/api/teams/{teamId}/reviews/{review}/threads/{thread}/resolve", POST => rest_workspace::resolve);
    route!(builder, "/api/teams/{teamId}/reviews/{review}/findings", POST => rest_workspace::finding);
    route!(builder, "/api/teams/{teamId}/reviews/{review}/findings/{finding}", PATCH => rest_workspace::decide);
    route!(builder, "/api/teams/{teamId}/reviews/{review}/scan", POST => rest_workspace::scan_review);
    route!(builder, "/api/teams/{teamId}/reviews/{review}/approve", POST => rest_workspace::approve);
    route!(builder, "/api/teams/{teamId}/agents/isolated/policy", GET => rest_workspace::isolated_policy_get, PUT => rest_workspace::isolated_policy_put);
    route!(builder, "/api/teams/{teamId}/agents/isolated/runs", GET => rest_workspace::isolated_runs_list, POST => rest_workspace::isolated_runs_create);
    route!(builder, "/api/teams/{teamId}/agents/isolated/runs/{runId}/validate", POST => rest_workspace::isolated_run_validate);
    route!(builder, "/api/teams/{teamId}/agents/isolated/runs/{runId}/decide", POST => rest_workspace::isolated_run_decide);
    route!(builder, "/api/teams/{teamId}/agents/isolated/runs/{runId}/cancel", POST => rest_workspace::isolated_run_cancel);
    route!(builder, "/api/auth/passkeys/handoff/create", POST => rest_completion::passkey_handoff_create);
    route!(builder, "/api/auth/passkeys/handoff/consume", POST => rest_completion::passkey_handoff_consume);
    route!(builder, "/api/auth/passkeys/handoff/answer", POST => rest_completion::passkey_handoff_answer);
    route!(builder, "/api/auth/passkeys/handoff/pickup", POST => rest_completion::passkey_handoff_pickup);
    route!(builder, "/api/auth/passkeys/register/begin", POST => rest_completion::passkey_register_begin);
    route!(builder, "/api/auth/passkeys/register/finish", POST => rest_completion::passkey_register_finish);
    route!(builder, "/api/auth/passkeys/login/begin", POST => rest_completion::passkey_login_begin);
    route!(builder, "/api/auth/passkeys/login/finish", POST => rest_completion::passkey_login_finish);
    route!(builder, "/api/account/passkeys", GET => rest_completion::account_passkeys_list);
    route!(builder, "/api/account/passkeys/{passkeyId}", DELETE => rest_completion::account_passkey_delete);
    route!(builder, "/api/account/sessions/{sessionId}", DELETE => rest_completion::account_session_delete);
    route!(builder, "/api/auth/providers", GET => rest_completion::auth_providers_get);
    route!(builder, "/api/auth/sso/{provider}/start", GET => rest_completion::auth_sso_start);
    route!(builder, "/api/auth/sso/{provider}/callback", POST => rest_completion::auth_sso_callback);

    // Phase 4 completion routes: Triage rules, Cycles, Project States, Initiatives, Releases, Knowledge, Reports, Dashboards, Approval Policies, Inbound Email/Sentry/Slack
    route!(builder, "/api/teams/{teamId}/triage/rules/reorder", POST => rest_completion::triage_rules_reorder_post);
    route!(builder, "/api/teams/{teamId}/triage/rules/{ruleId}", PATCH => rest_completion::triage_rule_patch, DELETE => rest_completion::triage_rule_delete);
    route!(builder, "/api/teams/{teamId}/triage/rules/apply/{issueId}", POST => rest_completion::triage_rules_apply_post);
    route!(builder, "/api/teams/{teamId}/cycles/{cycleId}", GET => rest_completion::cycle_get, PATCH => rest_completion::cycle_patch, DELETE => rest_completion::cycle_delete);
    route!(builder, "/api/teams/{teamId}/cycles/{cycleId}/archive", POST => rest_completion::cycle_archive_post, DELETE => rest_completion::cycle_archive_delete);
    route!(builder, "/api/teams/{teamId}/project-states", GET => rest_completion::project_states_list, POST => rest_completion::project_states_create);
    route!(builder, "/api/teams/{teamId}/project-states/{stateId}", DELETE => rest_completion::project_state_delete);
    route!(builder, "/api/teams/{teamId}/initiatives/{initiativeId}", PATCH => rest_completion::initiative_patch, DELETE => rest_completion::initiative_delete);
    route!(builder, "/api/teams/{teamId}/releases/{releaseId}/deployments", GET => rest_workspace::deployments_list, POST => rest_workspace::deployment_record);
    route!(builder, "/api/teams/{teamId}/releases/{releaseId}", GET => rest_completion::release_get, PATCH => rest_completion::release_patch, DELETE => rest_completion::release_delete);
    route!(builder, "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}/grants", GET => rest_completion::knowledge_space_grants_list, POST => rest_completion::knowledge_space_grants_create, DELETE => rest_completion::knowledge_space_grants_delete);
    route!(builder, "/api/workspaces/{workspaceId}/knowledge/spaces/{spaceId}/pages", GET => rest_completion::knowledge_space_pages_list);
    route!(builder, "/api/workspaces/{workspaceId}/knowledge/pages/{pageId}/export", GET => rest_completion::knowledge_page_export_get);
    route!(builder, "/api/workspaces/{workspaceId}/knowledge/search", GET => rest_completion::knowledge_workspace_search_get);
    route!(builder, "/api/teams/{teamId}/insight-reports/{reportId}/run", POST => rest_completion::insight_report_run_post);
    route!(builder, "/api/teams/{teamId}/insight-reports/{reportId}", DELETE => rest_completion::insight_report_delete);
    route!(builder, "/api/teams/{teamId}/dashboards/{dashboardId}/schedule", PUT => rest_workspace::schedule_dashboard);
    route!(builder, "/api/teams/{teamId}/dashboards/{dashboardId}", GET => rest_workspace::dashboard, PATCH => rest_workspace::edit_dashboard, DELETE => rest_completion::dashboard_delete);
    route!(builder, "/api/teams/{teamId}/dashboards/{dashboardId}/widgets/{widgetId}", DELETE => rest_completion::dashboard_widget_delete);
    route!(builder, "/api/teams/{teamId}/export/analytics", GET => rest_completion::analytics_export_get);
    route!(builder, "/api/workspaces/{workspaceId}/approval-policies", GET => rest_completion::approval_policies_list, POST => rest_completion::approval_policies_create, DELETE => rest_completion::approval_policies_delete);
    route!(builder, "/api/teams/{teamId}/email", POST => rest_completion::email_intake_post);
    route!(builder, "/api/teams/{teamId}/sentry", POST => rest_completion::sentry_intake_post);
    route!(builder, "/api/slack/command", POST => rest_completion::slack_command_post);
    route!(builder, "/api/slack/interactivity", POST => rest_completion::slack_interactivity_post);

    // GitHub Desktop integration (owner-session workspace routes + team/issue development routes)
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github", GET => rest_github::github_status_get);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/attempts", POST => rest_github::github_attempt_create);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/attempts/{attemptId}", GET => rest_github::github_attempt_get, DELETE => rest_github::github_attempt_cancel);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/attempts/{attemptId}/confirm", POST => rest_github::github_attempt_confirm);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/installations/refresh", POST => rest_github::github_installations_refresh);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/installations/{installationId}/repositories", GET => rest_github::github_installation_repos_get);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/repositories/preview", POST => rest_github::github_repository_preview);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/repositories", PUT => rest_github::github_repository_upsert);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/repositories/{repositoryId}", DELETE => rest_github::github_repository_delete);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/sync", POST => rest_github::github_sync_post);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/pause", POST => rest_github::github_pause_post);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/resume", POST => rest_github::github_resume_post);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/disconnect", POST => rest_github::github_disconnect_post);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/dashboard", GET => rest_github::github_dashboard_get);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/import/preview", POST => rest_github::github_import_preview_post);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/github/import/run", POST => rest_github::github_import_run_post);

    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development", GET => rest_github::issue_development_get);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development/link", POST => rest_github::issue_development_link_post);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development/references/{referenceId}/confirm", POST => rest_github::issue_development_ref_confirm);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development/references/{referenceId}/ignore", POST => rest_github::issue_development_ref_ignore);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development/references/{referenceId}", PATCH => rest_github::issue_development_ref_patch, DELETE => rest_github::issue_development_ref_delete);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development/opt-out", PUT => rest_github::issue_development_opt_out_put);
    route!(builder, "/api/teams/{teamId}/integrations/github/policy", GET => rest_github::team_github_policy_get, PUT => rest_github::team_github_policy_put);
    route!(builder, "/api/teams/{teamId}/integrations/github/policy/preview", POST => rest_github::team_github_policy_preview_post);

    // Multi-provider SCM integrations (GitLab, Bitbucket, Azure DevOps)
    route!(builder, "/api/integrations/scm/{provider}/callback", GET => rest_scm::scm_oauth_callback_get);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}", GET => rest_scm::scm_status_get);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/attempts", POST => rest_scm::scm_attempt_create);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/attempts/{attemptId}", GET => rest_scm::scm_attempt_get, DELETE => rest_scm::scm_attempt_cancel);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/attempts/{attemptId}/confirm", POST => rest_scm::scm_attempt_confirm);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/repositories/discover", GET => rest_scm::scm_repositories_discover_get);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/repositories/preview", POST => rest_scm::scm_repository_preview_post);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/repositories", PUT => rest_scm::scm_repository_upsert_put);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/repositories/{repositoryId}", DELETE => rest_scm::scm_repository_delete);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/sync", POST => rest_scm::scm_sync_post);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/pause", POST => rest_scm::scm_pause_post);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/resume", POST => rest_scm::scm_resume_post);
    route!(builder, "/api/workspaces/{workspaceId}/integrations/scm/{provider}/disconnect", POST => rest_scm::scm_disconnect_post);

    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development/scm/{provider}/link", POST => rest_scm::issue_scm_link_post);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development/scm/references/{referenceId}/confirm", POST => rest_scm::issue_scm_ref_confirm);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development/scm/references/{referenceId}/ignore", POST => rest_scm::issue_scm_ref_ignore);
    route!(builder, "/api/teams/{teamId}/issues/{issueId}/development/scm/references/{referenceId}", PATCH => rest_scm::issue_scm_ref_patch, DELETE => rest_scm::issue_scm_ref_delete);
    route!(builder, "/api/teams/{teamId}/integrations/scm/{provider}/policy", GET => rest_scm::team_scm_policy_get, PUT => rest_scm::team_scm_policy_put);
    route!(builder, "/api/teams/{teamId}/integrations/scm/{provider}/policy/preview", POST => rest_scm::team_scm_policy_preview_post);

    builder.finish()
}

/// Returns the deterministic inventory of all explicit routes (excluding the SPA fallback).
pub fn route_catalog() -> Vec<RouteEntry> {
    build_catalog_router().routes
}
