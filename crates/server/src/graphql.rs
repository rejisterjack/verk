use async_graphql::{Context, EmptySubscription, Object, Schema, SimpleObject};
use async_graphql_axum::{GraphQLRequest, GraphQLResponse};
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use verk_domain::{Role, TeamActor};
use verk_services::AppServices;
use verk_services::issues::{
    CreateIssueInput, IssueDto, ListIssuesFilter, UpdateIssueInput, add_comment, archive_issue,
    create_issue, create_label, get_issue, list_issues, list_labels, update_issue,
};
use verk_services::planning::{
    create_cycle, create_initiative, create_project, create_release, list_cycles, list_initiatives,
    list_projects, list_releases,
};
use verk_services::teams::{get_team, list_my_teams, list_team_members};
use verk_services::views_search::{list_views, search_team};
use verk_services::workflow::list_workflow_statuses;

use crate::extractors::{ApiError, authenticate_request, authenticate_team};

#[derive(SimpleObject, Clone)]
pub struct GqlIssue {
    pub id: String,
    pub number: i64,
    pub identifier: String,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub priority_value: i32,
    pub priority_label: String,
    pub estimate: String,
    pub revision: i64,
    pub assignee_id: Option<String>,
    pub project_id: Option<String>,
    pub cycle_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl From<IssueDto> for GqlIssue {
    fn from(d: IssueDto) -> Self {
        Self {
            id: d.id,
            number: d.number,
            identifier: d.identifier,
            title: d.title,
            description: d.description,
            status: d.status,
            priority: d.priority,
            priority_value: d.priority_value,
            priority_label: d.priority_label,
            estimate: d.estimate,
            revision: d.revision,
            assignee_id: d.assignee_id,
            project_id: d.project_id,
            cycle_id: d.cycle_id,
            created_at: d.created_at,
            updated_at: d.updated_at,
        }
    }
}

#[derive(SimpleObject)]
pub struct GqlIssuePayload {
    pub success: bool,
    pub issue: Option<GqlIssue>,
}

#[derive(SimpleObject)]
pub struct GqlSuccessPayload {
    pub success: bool,
}

#[derive(SimpleObject)]
pub struct GqlJsonItem {
    pub id: String,
    pub name: String,
    pub data: String,
}

#[derive(async_graphql::InputObject)]
pub struct GqlCreateIssueInput {
    pub title: String,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub priority_value: Option<i32>,
    pub assignee_id: Option<String>,
    pub cycle_id: Option<String>,
    pub project_id: Option<String>,
}

#[derive(async_graphql::InputObject)]
pub struct GqlUpdateIssueInput {
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub priority_value: Option<i32>,
    pub revision: Option<i64>,
}

pub struct QueryRoot;

#[Object]
impl QueryRoot {
    async fn viewer(&self, ctx: &Context<'_>) -> async_graphql::Result<GqlJsonItem> {
        let actor = ctx.data::<TeamActor>()?;
        Ok(GqlJsonItem {
            id: actor.principal.user_id.clone(),
            name: actor
                .principal
                .name
                .clone()
                .unwrap_or_else(|| actor.principal.email.clone()),
            data: serde_json::json!({
                "id": actor.principal.user_id,
                "email": actor.principal.email,
                "name": actor.principal.name,
            })
            .to_string(),
        })
    }

    async fn team(&self, ctx: &Context<'_>) -> async_graphql::Result<GqlJsonItem> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let team = get_team(&services.db, actor).await?;
        Ok(GqlJsonItem {
            id: actor.team_id.clone(),
            name: team["name"].as_str().unwrap_or("").to_string(),
            data: team.to_string(),
        })
    }

    async fn teams(&self, ctx: &Context<'_>) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let list = list_my_teams(&services.db, &actor.principal.user_id).await?;
        Ok(list
            .into_iter()
            .filter(|t| {
                actor.principal.via == verk_domain::AuthVia::Session || t.id == actor.team_id
            })
            .map(|t| GqlJsonItem {
                id: t.id.clone(),
                name: t.name.clone(),
                data: serde_json::to_string(&t).unwrap_or_default(),
            })
            .collect())
    }

    async fn issue(
        &self,
        ctx: &Context<'_>,
        id: Option<String>,
        number: Option<i64>,
    ) -> async_graphql::Result<Option<GqlIssue>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let target = id
            .or_else(|| number.map(|n| n.to_string()))
            .ok_or_else(|| async_graphql::Error::new("id or number is required"))?;
        match get_issue(&services.db, actor, &target).await {
            Ok(dto) => Ok(Some(dto.into())),
            Err(_) => Ok(None),
        }
    }

    async fn issues(
        &self,
        ctx: &Context<'_>,
        status: Option<String>,
        priority: Option<String>,
        search: Option<String>,
        first: Option<i64>,
    ) -> async_graphql::Result<Vec<GqlIssue>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let list = list_issues(
            &services.db,
            actor,
            ListIssuesFilter {
                status,
                priority,
                search,
                limit: first,
                ..Default::default()
            },
        )
        .await?;
        Ok(list.into_iter().map(Into::into).collect())
    }

    async fn search_issues(
        &self,
        ctx: &Context<'_>,
        term: String,
        first: Option<i64>,
    ) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let hits = search_team(&services.db, actor, &term, first.unwrap_or(50)).await?;
        Ok(hits
            .into_iter()
            .map(|h| GqlJsonItem {
                id: h["id"].as_str().unwrap_or("").to_string(),
                name: h["title"].as_str().unwrap_or("").to_string(),
                data: h.to_string(),
            })
            .collect())
    }

    async fn projects(&self, ctx: &Context<'_>) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let items = list_projects(&services.db, actor).await?;
        Ok(to_items(items))
    }

    async fn cycles(&self, ctx: &Context<'_>) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        Ok(to_items(list_cycles(&services.db, actor).await?))
    }

    async fn labels(&self, ctx: &Context<'_>) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        Ok(to_items(list_labels(&services.db, actor).await?))
    }

    async fn workflow_statuses(
        &self,
        ctx: &Context<'_>,
    ) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        Ok(to_items(list_workflow_statuses(&services.db, actor).await?))
    }

    async fn members(&self, ctx: &Context<'_>) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        Ok(to_items(list_team_members(&services.db, actor).await?))
    }

    async fn initiatives(&self, ctx: &Context<'_>) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        Ok(to_items(list_initiatives(&services.db, actor).await?))
    }

    async fn releases(&self, ctx: &Context<'_>) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        Ok(to_items(list_releases(&services.db, actor).await?))
    }

    async fn views(&self, ctx: &Context<'_>) -> async_graphql::Result<Vec<GqlJsonItem>> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        Ok(to_items(list_views(&services.db, actor).await?))
    }
}

pub struct MutationRoot;

#[Object]
impl MutationRoot {
    async fn create_issue(
        &self,
        ctx: &Context<'_>,
        input: GqlCreateIssueInput,
    ) -> async_graphql::Result<GqlIssue> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let created = create_issue(
            &services.db,
            actor,
            CreateIssueInput {
                title: input.title,
                description: input.description,
                status: input.status,
                priority: input.priority,
                priority_value: input.priority_value,
                assignee_id: input.assignee_id,
                cycle_id: input.cycle_id,
                project_id: input.project_id,
                ..Default::default()
            },
            services.config.webhook_allow_private,
        )
        .await?;
        Ok(created.into())
    }

    async fn issue_create(
        &self,
        ctx: &Context<'_>,
        input: GqlCreateIssueInput,
    ) -> async_graphql::Result<GqlIssuePayload> {
        let issue = self.create_issue(ctx, input).await?;
        Ok(GqlIssuePayload {
            success: true,
            issue: Some(issue),
        })
    }

    async fn update_issue(
        &self,
        ctx: &Context<'_>,
        id: String,
        input: GqlUpdateIssueInput,
    ) -> async_graphql::Result<GqlIssue> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let updated = update_issue(
            &services.db,
            actor,
            &id,
            UpdateIssueInput {
                title: input.title,
                description: input.description,
                status: input.status,
                priority: input.priority,
                priority_value: input.priority_value,
                revision: input.revision,
                ..Default::default()
            },
            services.config.webhook_allow_private,
        )
        .await?;
        Ok(updated.into())
    }

    async fn issue_update(
        &self,
        ctx: &Context<'_>,
        id: String,
        input: GqlUpdateIssueInput,
    ) -> async_graphql::Result<GqlIssuePayload> {
        let issue = self.update_issue(ctx, id, input).await?;
        Ok(GqlIssuePayload {
            success: true,
            issue: Some(issue),
        })
    }

    async fn issue_archive(
        &self,
        ctx: &Context<'_>,
        id: String,
    ) -> async_graphql::Result<GqlSuccessPayload> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        archive_issue(
            &services.db,
            actor,
            &id,
            true,
            services.config.webhook_allow_private,
        )
        .await?;
        Ok(GqlSuccessPayload { success: true })
    }

    async fn issue_unarchive(
        &self,
        ctx: &Context<'_>,
        id: String,
    ) -> async_graphql::Result<GqlSuccessPayload> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        archive_issue(
            &services.db,
            actor,
            &id,
            false,
            services.config.webhook_allow_private,
        )
        .await?;
        Ok(GqlSuccessPayload { success: true })
    }

    async fn add_comment(
        &self,
        ctx: &Context<'_>,
        issue_id: String,
        body: String,
    ) -> async_graphql::Result<GqlJsonItem> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let c = add_comment(
            &services.db,
            actor,
            &issue_id,
            &body,
            None,
            services.config.webhook_allow_private,
        )
        .await?;
        Ok(GqlJsonItem {
            id: c["id"].as_str().unwrap_or("").to_string(),
            name: body,
            data: c.to_string(),
        })
    }

    async fn create_project(
        &self,
        ctx: &Context<'_>,
        name: String,
    ) -> async_graphql::Result<GqlJsonItem> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let p = create_project(
            &services.db,
            actor,
            &name,
            None,
            None,
            None,
            None,
            services.config.webhook_allow_private,
        )
        .await?;
        Ok(GqlJsonItem {
            id: p["id"].as_str().unwrap_or("").to_string(),
            name,
            data: p.to_string(),
        })
    }

    async fn create_cycle(
        &self,
        ctx: &Context<'_>,
        name: String,
        start_date: String,
        end_date: String,
    ) -> async_graphql::Result<GqlJsonItem> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let c = create_cycle(&services.db, actor, &name, &start_date, &end_date, false).await?;
        Ok(GqlJsonItem {
            id: c["id"].as_str().unwrap_or("").to_string(),
            name,
            data: c.to_string(),
        })
    }

    async fn create_label(
        &self,
        ctx: &Context<'_>,
        name: String,
        color: String,
    ) -> async_graphql::Result<GqlJsonItem> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let l = create_label(&services.db, actor, &name, Some(&color), None).await?;
        Ok(GqlJsonItem {
            id: l["id"].as_str().unwrap_or("").to_string(),
            name,
            data: l.to_string(),
        })
    }

    async fn create_initiative(
        &self,
        ctx: &Context<'_>,
        name: String,
    ) -> async_graphql::Result<GqlJsonItem> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let i = create_initiative(&services.db, actor, &name, None).await?;
        Ok(GqlJsonItem {
            id: i["id"].as_str().unwrap_or("").to_string(),
            name,
            data: i.to_string(),
        })
    }

    async fn create_release(
        &self,
        ctx: &Context<'_>,
        name: String,
    ) -> async_graphql::Result<GqlJsonItem> {
        let services = ctx.data::<AppServices>()?;
        let actor = ctx.data::<TeamActor>()?;
        let r = create_release(&services.db, actor, &name, None, None).await?;
        Ok(GqlJsonItem {
            id: r["id"].as_str().unwrap_or("").to_string(),
            name,
            data: r.to_string(),
        })
    }
}

fn to_items(values: Vec<serde_json::Value>) -> Vec<GqlJsonItem> {
    values
        .into_iter()
        .map(|v| GqlJsonItem {
            id: v["id"].as_str().unwrap_or("").to_string(),
            name: v["name"]
                .as_str()
                .or_else(|| v["email"].as_str())
                .unwrap_or("")
                .to_string(),
            data: v.to_string(),
        })
        .collect()
}

pub type VerkSchema = Schema<QueryRoot, MutationRoot, EmptySubscription>;

/// Returns the deterministic SDL for the schema shared by both GraphQL HTTP routes.
///
/// The connection profile at /api/graphql/linear has its own schema.
pub fn graphql_schema_sdl() -> String {
    Schema::build(QueryRoot, MutationRoot, EmptySubscription)
        .limit_depth(12)
        .limit_complexity(500)
        .finish()
        .sdl()
}

pub fn build_graphql_schema(services: AppServices) -> VerkSchema {
    Schema::build(QueryRoot, MutationRoot, EmptySubscription)
        .limit_depth(12)
        .limit_complexity(500)
        .data(services)
        .finish()
}

/// Team GraphQL handler (`POST /api/teams/{teamId}/graphql`).
pub async fn team_graphql_handler(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    req: GraphQLRequest,
) -> Result<GraphQLResponse, ApiError> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let schema = build_graphql_schema(services);
    let inner = req.into_inner().data(actor);
    Ok(schema.execute(inner).await.into())
}

/// Workspace/Linear GraphQL handler (`POST /api/graphql`), resolving team from scoped API key or user's first team.
pub async fn root_graphql_handler(
    State(services): State<AppServices>,
    headers: HeaderMap,
    req: GraphQLRequest,
) -> Result<GraphQLResponse, ApiError> {
    if headers
        .get("x-verk-graphql-profile")
        .and_then(|h| h.to_str().ok())
        == Some("linear")
    {
        return crate::linear_graphql::handler(State(services), headers, req).await;
    }
    let auth = authenticate_request(&services, &headers).await?;
    let requested = headers.get("x-verk-team-id").and_then(|v| v.to_str().ok());
    let teams = crate::rest::credential_teams(&services, &auth).await?;
    let target_team = teams
        .iter()
        .find(|team| requested.is_none_or(|id| team.id == id))
        .map(|team| team.id.clone())
        .ok_or_else(|| ApiError(verk_domain::DomainError::not_found("No team found")))?;
    let actor = verk_services::auth::resolve_team_actor(
        &services.db,
        auth.principal,
        &target_team,
        Role::Guest,
        auth.key_role_cap,
    )
    .await?;
    let schema = build_graphql_schema(services);
    let inner = req.into_inner().data(actor);
    Ok(schema.execute(inner).await.into())
}
