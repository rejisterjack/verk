//! Connection-based GraphQL profile. Native team operations retain their list shapes.
use crate::extractors::{ApiResult, authenticate_request};
use async_graphql::connection::{Connection, Edge};
use async_graphql::{
    Context, EmptySubscription, InputObject, MaybeUndefined, Object, Result, Schema, SimpleObject,
};
use async_graphql_axum::{GraphQLRequest, GraphQLResponse};
use axum::{extract::State, http::HeaderMap};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use verk_domain::{DomainError, Role, TeamActor};
use verk_services::{
    AppServices,
    auth::resolve_team_actor,
    issues::{self, CreateIssueInput, IssueDto, ListIssuesFilter, UpdateIssueInput},
    teams::TeamSummary,
};

#[derive(SimpleObject, Clone)]
struct User {
    id: String,
    name: String,
    email: String,
}
#[derive(SimpleObject, Clone, serde::Deserialize)]
struct WorkflowState {
    id: String,
    name: String,
    #[graphql(name = "type")]
    #[serde(rename = "type")]
    kind: String,
}
#[derive(SimpleObject, Clone)]
#[graphql(complex)]
struct Issue {
    #[graphql(skip)]
    label_nodes: Vec<serde_json::Value>,
    id: String,
    number: i64,
    identifier: String,
    title: String,
    description: String,
    priority: i32,
    priority_label: String,
    state: WorkflowState,
    team: Team,
    assignee_id: Option<String>,
    project_id: Option<String>,
    cycle_id: Option<String>,
    parent_id: Option<String>,
    revision: i64,
    created_at: String,
    updated_at: String,
    archived_at: Option<String>,
    due_date: Option<String>,
}
#[derive(SimpleObject, Clone)]
#[graphql(complex)]
struct Team {
    id: String,
    name: String,
    key: String,
}
impl From<&TeamSummary> for Team {
    fn from(t: &TeamSummary) -> Self {
        Self {
            id: t.id.clone(),
            name: t.name.clone(),
            key: t.key.clone(),
        }
    }
}

struct Scope {
    teams: Vec<TeamSummary>,
    auth: crate::extractors::ResolvedAuth,
}
impl Scope {
    async fn resolve(&self, s: &AppServices, id: &str) -> Result<TeamActor> {
        let team = self
            .teams
            .iter()
            .find(|t| t.id == id)
            .ok_or_else(|| DomainError::not_found("Team unavailable"))?;
        let actor = resolve_team_actor(
            &s.db,
            self.auth.principal.clone(),
            &team.id,
            Role::Guest,
            self.auth.key_role_cap,
        )
        .await?;
        if actor.team_id != team.id || actor.workspace_id != team.workspace_id {
            return Err(DomainError::not_found("Team unavailable").into());
        }
        Ok(actor)
    }
    async fn issue(&self, s: &AppServices, id: &str) -> Result<(TeamActor, IssueDto)> {
        if id.chars().all(|c| c.is_ascii_digit()) && self.teams.len() != 1 {
            return Err("Use an issue key or ID".into());
        }
        let mut found = None;
        for t in &self.teams {
            let actor = self.resolve(s, &t.id).await?;
            if let Ok(dto) = issues::get_issue(&s.db, &actor, id).await {
                if found.is_some() {
                    return Err("Ambiguous issue reference".into());
                }
                found = Some((actor, dto));
            }
        }
        found.ok_or_else(|| async_graphql::Error::new("Issue unavailable"))
    }
}
async fn convert(
    s: &AppServices,
    actor: &TeamActor,
    team: &Team,
    rows: Vec<IssueDto>,
) -> Result<Vec<Issue>> {
    let states = verk_services::workflow::list_workflow_statuses(&s.db, actor).await?;
    Ok(rows
        .into_iter()
        .map(|d| {
            let state = states
                .iter()
                .find(|v| v["id"].as_str() == d.workflow_status_id.as_deref());
            let kind = state
                .and_then(|v| v["type"].as_str())
                .unwrap_or(match d.status.as_str() {
                    "TODO" => "unstarted",
                    "IN_PROGRESS" => "started",
                    "DONE" => "completed",
                    "CANCELLED" => "canceled",
                    _ => "backlog",
                })
                .to_string();
            let name = state
                .and_then(|v| v["name"].as_str())
                .unwrap_or(&d.status)
                .to_string();
            Issue {
                id: d.id,
                number: d.number,
                identifier: d.identifier,
                label_nodes: d.labels,
                title: d.title,
                description: d.description,
                priority: d.priority_value,
                priority_label: d.priority_label,
                state: WorkflowState {
                    id: d.workflow_status_id.unwrap_or(d.status),
                    name,
                    kind,
                },
                team: team.clone(),
                assignee_id: d.assignee_id,
                project_id: d.project_id,
                cycle_id: d.cycle_id,
                parent_id: d.parent_id,
                revision: d.revision,
                created_at: d.created_at,
                updated_at: d.updated_at,
                archived_at: d.archived_at,
                due_date: d.due_date,
            }
        })
        .collect())
}
#[derive(InputObject, Clone, Default, serde::Serialize)]
struct StringComparator {
    eq: Option<String>,
    contains_ignore_case: Option<String>,
}
#[derive(InputObject, Clone, Default, serde::Serialize)]
struct EntityFilter {
    id: StringComparator,
}
#[derive(InputObject, Clone, Default, serde::Serialize)]
struct IntComparator {
    eq: i32,
}
#[derive(InputObject, Clone, Default, serde::Serialize)]
struct IssueFilter {
    team: Option<EntityFilter>,
    project: Option<EntityFilter>,
    assignee: Option<EntityFilter>,
    cycle: Option<EntityFilter>,
    parent: Option<EntityFilter>,
    priority: Option<IntComparator>,
    title: Option<StringComparator>,
    state: Option<EntityFilter>,
}
fn eq(filter: Option<EntityFilter>) -> Result<Option<String>> {
    filter
        .map(|v| {
            v.id.eq
                .ok_or_else(|| async_graphql::Error::new("Specify id.eq"))
        })
        .transpose()
}
fn cursor(scope: &str, index: usize) -> String {
    URL_SAFE_NO_PAD.encode(format!("{scope}:{index}"))
}
struct PageArgs {
    first: Option<i32>,
    after: Option<String>,
    last: Option<i32>,
    before: Option<String>,
}

struct Window {
    start: usize,
    take: usize,
    next: bool,
}
impl PageArgs {
    fn window(&self, scope: &str, total: usize) -> Result<Window> {
        if self.first.is_some() && self.last.is_some() {
            return Err("Specify first or last, not both".into());
        }
        let n = self.first.or(self.last).unwrap_or(50);
        if !(1..=100).contains(&n) {
            return Err("Page size must be between 1 and 100".into());
        }
        let decode = |v: &String| {
            URL_SAFE_NO_PAD
                .decode(v)
                .ok()
                .and_then(|b| String::from_utf8(b).ok())
                .and_then(|v| {
                    v.strip_prefix(&format!("{scope}:"))
                        .and_then(|s| s.parse::<usize>().ok())
                })
                .filter(|x| (1..=total).contains(x))
                .ok_or_else(|| async_graphql::Error::new("Invalid or out-of-scope cursor"))
        };
        let low = self.after.as_ref().map(decode).transpose()?.unwrap_or(0);
        let high = self
            .before
            .as_ref()
            .map(decode)
            .transpose()?
            .map_or(total, |pos| pos - 1);
        if low > high {
            return Err("Cursors out of order".into());
        }
        let take = (high - low).min(n as usize);
        let backwards = self.last.is_some() || (self.first.is_none() && self.before.is_some());
        let start = if backwards { high - take } else { low };
        Ok(Window {
            start,
            take,
            next: start + take < total,
        })
    }
}
async fn connection(
    ctx: &Context<'_>,
    args: PageArgs,
    filter: Option<IssueFilter>,
    team: Option<&str>,
    archived: bool,
) -> Result<Connection<String, Issue>> {
    let scope = ctx.data::<Scope>()?;
    let services = ctx.data::<AppServices>()?;
    let f = filter.unwrap_or_default();
    let team_filter = eq(f.team.clone())?;
    if let (Some(parent), Some(id)) = (team, team_filter.as_deref())
        && parent != id
    {
        return Ok(Connection::new(false, false));
    }
    let selected = team.map(str::to_owned).or(team_filter);
    let signature = verk_domain::sha256_hex(
        &serde_json::json!([
            "issues",
            scope.auth.principal.user_id,
            scope.teams.iter().map(|t| &t.id).collect::<Vec<_>>(),
            selected,
            archived,
            f
        ])
        .to_string(),
    );

    let mut out = Vec::new();
    let mut query = ListIssuesFilter {
        assignee_id: eq(f.assignee)?,
        cycle_id: eq(f.cycle)?,
        project_id: eq(f.project)?,
        parent_id: eq(f.parent)?,
        workflow_status_id: eq(f.state)?,
        title_equals: f.title.as_ref().and_then(|t| t.eq.clone()),
        title_contains: f.title.and_then(|t| t.contains_ignore_case),
        priority: f
            .priority
            .map(|p| verk_domain::Priority::from_linear_value(p.eq))
            .transpose()?
            .map(|p| p.as_str().to_string()),
        include_archived: Some(archived),
        ..Default::default()
    };
    let mut segments = Vec::new();
    let mut total = 0;
    for t in scope
        .teams
        .iter()
        .filter(|t| selected.as_ref().is_none_or(|id| id == &t.id))
    {
        let actor = scope.resolve(services, &t.id).await?;
        let count = issues::count_filtered_issues(&services.db, &actor, &query).await? as usize;
        segments.push((t, actor, total..total + count));
        total += count;
    }
    let Window {
        start,
        take: n,
        next,
    } = args.window(&signature, total)?;
    for (t, actor, range) in segments {
        let from = start.max(range.start);
        let to = (start + n).min(range.end);
        if from >= to {
            continue;
        }
        query.limit = Some((to - from) as i64);
        query.offset = Some((from - range.start) as i64);
        let list = issues::list_issues(&services.db, &actor, query.clone()).await?;
        out.extend(convert(services, &actor, &Team::from(t), list).await?);
    }
    let mut connection = Connection::new(start > 0, next);
    for (i, item) in out.into_iter().take(n).enumerate() {
        connection
            .edges
            .push(Edge::new(cursor(&signature, start + i + 1), item))
    }
    Ok(connection)
}

#[derive(SimpleObject, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Project {
    id: String,
    name: String,
    #[serde(rename = "summary")]
    description: String,
    status: String,
    start_date: Option<String>,
    target_date: Option<String>,
    revision: i64,
}
#[derive(SimpleObject, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cycle {
    id: String,
    name: String,
    number: Option<i64>,
    #[serde(rename = "startDate")]
    starts_at: String,
    #[serde(rename = "endDate")]
    ends_at: String,
    is_active: bool,
}
#[derive(SimpleObject, serde::Deserialize)]
struct IssueLabel {
    id: String,
    name: String,
    color: String,
}
#[derive(SimpleObject, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Comment {
    id: String,
    issue_id: String,
    body: String,
    parent_id: Option<String>,
    created_at: String,
    updated_at: String,
}
#[derive(InputObject)]
struct CommentCreateInput {
    issue_id: String,
    body: String,
    parent_id: Option<String>,
}
#[derive(SimpleObject)]
struct CommentPayload {
    success: bool,
    comment: Comment,
}

fn node<T: serde::de::DeserializeOwned>(value: serde_json::Value) -> Result<T> {
    serde_json::from_value(value)
        .map_err(|_| async_graphql::Error::new("Invalid record in the requested collection"))
}

fn page<T: async_graphql::OutputType + serde::de::DeserializeOwned>(
    ctx: &Context<'_>,
    key: &str,
    rows: Vec<serde_json::Value>,
    args: PageArgs,
) -> Result<Connection<String, T>> {
    let scope = ctx.data::<Scope>()?;
    let signature = verk_domain::sha256_hex(
        &serde_json::json!([
            scope.auth.principal.user_id,
            scope.teams.iter().map(|t| &t.id).collect::<Vec<_>>(),
            key
        ])
        .to_string(),
    );
    let Window {
        start: offset,
        take,
        next,
    } = args.window(&signature, rows.len())?;
    let mut connection = Connection::new(offset > 0, next);
    for (index, row) in rows.into_iter().enumerate().skip(offset).take(take) {
        connection
            .edges
            .push(Edge::new(cursor(&signature, index + 1), node::<T>(row)?));
    }
    Ok(connection)
}

async fn catalog<T: async_graphql::OutputType + serde::de::DeserializeOwned>(
    ctx: &Context<'_>,
    name: &str,
    team: Option<&str>,
    args: PageArgs,
) -> Result<Connection<String, T>> {
    let s = ctx.data::<AppServices>()?;
    let scope = ctx.data::<Scope>()?;
    let mut ids = std::collections::HashSet::new();
    let mut rows = vec![];
    for t in scope
        .teams
        .iter()
        .filter(|t| team.is_none_or(|id| t.id == id))
    {
        let actor = scope.resolve(s, &t.id).await?;
        let list = match name {
            "projects" => verk_services::planning::list_projects(&s.db, &actor).await?,
            "cycles" => verk_services::planning::list_cycles(&s.db, &actor).await?,
            "states" => verk_services::workflow::list_workflow_statuses(&s.db, &actor).await?,
            "labels" => issues::list_labels(&s.db, &actor).await?,
            _ => return Err("Unknown collection".into()),
        };
        for row in list {
            if let Some(id) = row["id"].as_str()
                && ids.insert(id.to_string())
            {
                rows.push(row)
            }
        }
    }
    page(ctx, &format!("{name}:{}", team.unwrap_or("*")), rows, args)
}

#[async_graphql::ComplexObject]
impl Issue {
    async fn labels(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, IssueLabel>> {
        page(
            ctx,
            &format!("labels:{}", self.id),
            self.label_nodes.clone(),
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
    }
    async fn comments(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, Comment>> {
        let s = ctx.data::<AppServices>()?;
        let actor = ctx.data::<Scope>()?.resolve(s, &self.team.id).await?;
        page(
            ctx,
            &format!("comments:{}", self.id),
            issues::list_comments(&s.db, &actor, &self.id).await?,
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
    }
    async fn children(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, Issue>> {
        let filter = IssueFilter {
            parent: Some(EntityFilter {
                id: StringComparator {
                    eq: Some(self.id.clone()),
                    ..Default::default()
                },
            }),
            ..Default::default()
        };
        connection(
            ctx,
            PageArgs {
                first,
                after,
                last,
                before,
            },
            Some(filter),
            Some(&self.team.id),
            false,
        )
        .await
    }
}
#[async_graphql::ComplexObject]
impl Team {
    async fn projects(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, Project>> {
        catalog(
            ctx,
            "projects",
            Some(&self.id),
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
        .await
    }

    async fn cycles(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, Cycle>> {
        catalog(
            ctx,
            "cycles",
            Some(&self.id),
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
        .await
    }

    async fn labels(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, IssueLabel>> {
        catalog(
            ctx,
            "labels",
            Some(&self.id),
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
        .await
    }

    async fn states(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, WorkflowState>> {
        catalog(
            ctx,
            "states",
            Some(&self.id),
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn issues(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
        filter: Option<IssueFilter>,
        include_archived: Option<bool>,
    ) -> Result<Connection<String, Issue>> {
        connection(
            ctx,
            PageArgs {
                first,
                after,
                last,
                before,
            },
            filter,
            Some(&self.id),
            include_archived.unwrap_or(false),
        )
        .await
    }
}
struct Query;
#[Object]
impl Query {
    async fn projects(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, Project>> {
        catalog(
            ctx,
            "projects",
            None,
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
        .await
    }

    async fn cycles(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, Cycle>> {
        catalog(
            ctx,
            "cycles",
            None,
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
        .await
    }

    async fn issue_labels(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, IssueLabel>> {
        catalog(
            ctx,
            "labels",
            None,
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
        .await
    }

    async fn workflow_states(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, WorkflowState>> {
        catalog(
            ctx,
            "states",
            None,
            PageArgs {
                first,
                after,
                last,
                before,
            },
        )
        .await
    }

    async fn viewer(&self, ctx: &Context<'_>) -> Result<User> {
        let p = &ctx.data::<Scope>()?.auth.principal;
        Ok(User {
            id: p.user_id.clone(),
            name: p.name.clone().unwrap_or_else(|| p.email.clone()),
            email: p.email.clone(),
        })
    }
    async fn teams(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
    ) -> Result<Connection<String, Team>> {
        let scope = ctx.data::<Scope>()?;
        let signature = verk_domain::sha256_hex(
            &serde_json::json!([
                "teams",
                scope.auth.principal.user_id,
                scope.teams.iter().map(|t| &t.id).collect::<Vec<_>>()
            ])
            .to_string(),
        );
        let Window {
            start,
            take: n,
            next,
        } = PageArgs {
            first,
            after,
            last,
            before,
        }
        .window(&signature, scope.teams.len())?;
        let mut result = Connection::new(start > 0, next);
        for (i, t) in scope.teams.iter().enumerate().skip(start).take(n) {
            result
                .edges
                .push(Edge::new(cursor(&signature, i + 1), Team::from(t)))
        }
        Ok(result)
    }
    async fn team(&self, ctx: &Context<'_>, id: String) -> Result<Option<Team>> {
        Ok(ctx
            .data::<Scope>()?
            .teams
            .iter()
            .find(|t| t.id == id)
            .map(Team::from))
    }
    #[allow(clippy::too_many_arguments)]
    async fn issues(
        &self,
        ctx: &Context<'_>,
        first: Option<i32>,
        after: Option<String>,
        last: Option<i32>,
        before: Option<String>,
        filter: Option<IssueFilter>,
        include_archived: Option<bool>,
    ) -> Result<Connection<String, Issue>> {
        connection(
            ctx,
            PageArgs {
                first,
                after,
                last,
                before,
            },
            filter,
            None,
            include_archived.unwrap_or(false),
        )
        .await
    }
    async fn issue(&self, ctx: &Context<'_>, id: String) -> Result<Issue> {
        lookup(ctx, &id).await
    }
    async fn organization(&self, ctx: &Context<'_>) -> Result<serde_json::Value> {
        let scope = ctx.data::<Scope>()?;
        let first = scope
            .teams
            .first()
            .ok_or_else(|| async_graphql::Error::new("Organization unavailable"))?;
        Ok(serde_json::json!({
            "id": first.workspace_id,
            "name": first.name,
            "urlKey": first.slug,
            "teamCount": scope.teams.len(),
        }))
    }
}
async fn lookup(ctx: &Context<'_>, id: &str) -> Result<Issue> {
    let scope = ctx.data::<Scope>()?;
    let services = ctx.data::<AppServices>()?;
    let (actor, dto) = scope.issue(services, id).await?;
    as_node(ctx, &actor, dto).await
}
async fn as_node(ctx: &Context<'_>, actor: &TeamActor, dto: IssueDto) -> Result<Issue> {
    let team = ctx
        .data::<Scope>()?
        .teams
        .iter()
        .find(|t| t.id == actor.team_id)
        .ok_or_else(|| async_graphql::Error::new("Team unavailable"))?;
    convert(
        ctx.data::<AppServices>()?,
        actor,
        &Team::from(team),
        vec![dto],
    )
    .await?
    .pop()
    .ok_or_else(|| async_graphql::Error::new("Issue unavailable"))
}
#[derive(InputObject)]
struct IssueCreateInput {
    team_id: String,
    title: String,
    description: Option<String>,
    state_id: Option<String>,
    priority: Option<i32>,
    assignee_id: Option<String>,
    project_id: Option<String>,
    cycle_id: Option<String>,
    parent_id: Option<String>,
    label_ids: Option<Vec<String>>,
}
#[derive(InputObject)]
struct IssueUpdateInput {
    title: Option<String>,
    description: Option<String>,
    state_id: Option<String>,
    priority: Option<i32>,
    assignee_id: MaybeUndefined<String>,
    project_id: MaybeUndefined<String>,
    cycle_id: MaybeUndefined<String>,
    parent_id: MaybeUndefined<String>,
    revision: Option<i64>,
    label_ids: Option<Vec<String>>,
}
#[derive(SimpleObject)]
struct IssuePayload {
    success: bool,
    issue: Issue,
}
#[derive(SimpleObject)]
struct DeletePayload {
    success: bool,
    entity_id: String,
}
#[derive(InputObject)]
struct ProjectCreateInput {
    team_id: String,
    name: String,
    summary: Option<String>,
    status: Option<String>,
    target_date: Option<String>,
}
#[derive(InputObject)]
struct CycleCreateInput {
    team_id: String,
    name: Option<String>,
    starts_at: String,
    ends_at: String,
}
#[derive(InputObject)]
struct LabelCreateInput {
    team_id: String,
    name: String,
    color: Option<String>,
}
#[derive(InputObject)]
struct CommentUpdateInput {
    body: String,
}
#[derive(InputObject)]
struct ProjectUpdateInput {
    team_id: String,
    name: Option<String>,
    summary: Option<String>,
    status: Option<String>,
    target_date: Option<String>,
}
fn patch(value: MaybeUndefined<String>) -> Option<Option<String>> {
    match value {
        MaybeUndefined::Undefined => None,
        MaybeUndefined::Null => Some(None),
        MaybeUndefined::Value(v) => Some(Some(v)),
    }
}
struct Mutation;
#[Object]
impl Mutation {
    async fn comment_create(
        &self,
        ctx: &Context<'_>,
        input: CommentCreateInput,
    ) -> Result<CommentPayload> {
        let s = ctx.data::<AppServices>()?;
        let (actor, issue) = ctx.data::<Scope>()?.issue(s, &input.issue_id).await?;
        let value = issues::add_comment(
            &s.db,
            &actor,
            &issue.id,
            &input.body,
            input.parent_id.as_deref(),
            s.config.webhook_allow_private,
        )
        .await?;
        Ok(CommentPayload {
            success: true,
            comment: node(value)?,
        })
    }
    async fn issue_archive(
        &self,
        ctx: &Context<'_>,
        id: String,
        revision: Option<i64>,
    ) -> Result<IssuePayload> {
        set_archived(ctx, id, true, revision).await
    }
    async fn issue_unarchive(
        &self,
        ctx: &Context<'_>,
        id: String,
        revision: Option<i64>,
    ) -> Result<IssuePayload> {
        set_archived(ctx, id, false, revision).await
    }

    async fn issue_create(
        &self,
        ctx: &Context<'_>,
        input: IssueCreateInput,
    ) -> Result<IssuePayload> {
        let s = ctx.data::<AppServices>()?;
        let actor = ctx.data::<Scope>()?.resolve(s, &input.team_id).await?;
        let dto = issues::create_issue(
            &s.db,
            &actor,
            CreateIssueInput {
                title: input.title,
                description: input.description,
                workflow_status_id: input.state_id,
                priority_value: input.priority,
                assignee_id: input.assignee_id,
                project_id: input.project_id,
                cycle_id: input.cycle_id,
                parent_id: input.parent_id,
                label_ids: input.label_ids,
                ..Default::default()
            },
            s.config.webhook_allow_private,
        )
        .await?;
        Ok(IssuePayload {
            success: true,
            issue: as_node(ctx, &actor, dto).await?,
        })
    }
    async fn issue_update(
        &self,
        ctx: &Context<'_>,
        id: String,
        input: IssueUpdateInput,
    ) -> Result<IssuePayload> {
        let s = ctx.data::<AppServices>()?;
        let (actor, old) = ctx.data::<Scope>()?.issue(s, &id).await?;
        let dto = issues::update_issue(
            &s.db,
            &actor,
            &old.id,
            UpdateIssueInput {
                title: input.title,
                description: input.description,
                workflow_status_id: input.state_id,
                priority_value: input.priority,
                assignee_id: patch(input.assignee_id),
                project_id: patch(input.project_id),
                cycle_id: patch(input.cycle_id),
                parent_id: patch(input.parent_id),
                revision: input.revision.or(Some(old.revision)),
                label_ids: input.label_ids,
                ..Default::default()
            },
            s.config.webhook_allow_private,
        )
        .await?;
        Ok(IssuePayload {
            success: true,
            issue: as_node(ctx, &actor, dto).await?,
        })
    }
    async fn issue_delete(&self, ctx: &Context<'_>, id: String) -> Result<DeletePayload> {
        let s = ctx.data::<AppServices>()?;
        let (actor, old) = ctx.data::<Scope>()?.issue(s, &id).await?;
        issues::delete_issue(
            &s.db,
            &actor,
            &old.id,
            false,
            s.config.webhook_allow_private,
        )
        .await?;
        Ok(DeletePayload {
            success: true,
            entity_id: old.id,
        })
    }
    async fn project_create(
        &self,
        ctx: &Context<'_>,
        input: ProjectCreateInput,
    ) -> Result<serde_json::Value> {
        let s = ctx.data::<AppServices>()?;
        let actor = ctx.data::<Scope>()?.resolve(s, &input.team_id).await?;
        let project = verk_services::planning::create_project(
            &s.db,
            &actor,
            &input.name,
            input.summary.as_deref(),
            input.status.as_deref(),
            None,
            input.target_date.as_deref(),
            s.config.webhook_allow_private,
        )
        .await?;
        Ok(serde_json::json!({ "success": true, "project": project }))
    }
    async fn cycle_create(
        &self,
        ctx: &Context<'_>,
        input: CycleCreateInput,
    ) -> Result<serde_json::Value> {
        let s = ctx.data::<AppServices>()?;
        let actor = ctx.data::<Scope>()?.resolve(s, &input.team_id).await?;
        let cycle = verk_services::planning::create_cycle(
            &s.db,
            &actor,
            input.name.as_deref().unwrap_or("Cycle"),
            &input.starts_at,
            &input.ends_at,
            false,
        )
        .await?;
        Ok(serde_json::json!({ "success": true, "cycle": cycle }))
    }
    async fn label_create(
        &self,
        ctx: &Context<'_>,
        input: LabelCreateInput,
    ) -> Result<serde_json::Value> {
        let s = ctx.data::<AppServices>()?;
        let actor = ctx.data::<Scope>()?.resolve(s, &input.team_id).await?;
        let label = verk_services::issues::create_label(
            &s.db,
            &actor,
            &input.name,
            Some(input.color.as_deref().unwrap_or("#6366f1")),
            None,
        )
        .await?;
        Ok(serde_json::json!({ "success": true, "issueLabel": label }))
    }
    async fn comment_update(
        &self,
        ctx: &Context<'_>,
        id: String,
        input: CommentUpdateInput,
    ) -> Result<CommentPayload> {
        let s = ctx.data::<AppServices>()?;
        let scope = ctx.data::<Scope>()?;
        for t in &scope.teams {
            let actor = scope.resolve(s, &t.id).await?;
            if let Ok(updated) =
                verk_services::issues_extra::update_comment(&s.db, &actor, &id, &input.body).await
            {
                return Ok(CommentPayload {
                    success: true,
                    comment: node(updated)?,
                });
            }
        }
        Err(async_graphql::Error::new("Comment unavailable"))
    }
    async fn project_update(
        &self,
        ctx: &Context<'_>,
        id: String,
        input: ProjectUpdateInput,
    ) -> Result<serde_json::Value> {
        let s = ctx.data::<AppServices>()?;
        let actor = ctx.data::<Scope>()?.resolve(s, &input.team_id).await?;
        let mut patch = serde_json::Map::new();
        if let Some(name) = input.name {
            patch.insert("name".into(), serde_json::Value::String(name));
        }
        if let Some(summary) = input.summary {
            patch.insert("summary".into(), serde_json::Value::String(summary));
        }
        if let Some(status) = input.status {
            patch.insert("status".into(), serde_json::Value::String(status));
        }
        if let Some(target_date) = input.target_date {
            patch.insert("targetDate".into(), serde_json::Value::String(target_date));
        }
        let project = verk_services::phase4_areas5_12::update_project(
            &s.db,
            &actor,
            &id,
            serde_json::Value::Object(patch),
        )
        .await?;
        Ok(serde_json::json!({ "success": true, "project": project }))
    }
}
pub async fn handler(
    State(services): State<AppServices>,
    headers: HeaderMap,
    req: GraphQLRequest,
) -> ApiResult<GraphQLResponse> {
    let auth = authenticate_request(&services, &headers).await?;
    auth.principal.require_scope("issues:read")?;
    let mut teams = crate::rest::credential_teams(&services, &auth).await?;
    if let Some(id) = headers
        .get("x-verk-workspace-id")
        .and_then(|h| h.to_str().ok())
    {
        teams.retain(|t| t.workspace_id == id);
    }
    teams.sort_by(|a, b| a.id.cmp(&b.id));
    let schema = Schema::build(Query, Mutation, EmptySubscription)
        .limit_depth(10)
        .limit_complexity(500)
        .data(services)
        .finish();
    Ok(schema
        .execute(req.into_inner().data(Scope { teams, auth }))
        .await
        .into())
}

async fn set_archived(
    ctx: &Context<'_>,
    id: String,
    archive: bool,
    revision: Option<i64>,
) -> Result<IssuePayload> {
    let s = ctx.data::<AppServices>()?;
    let (actor, issue) = ctx.data::<Scope>()?.issue(s, &id).await?;
    let dto = issues::archive_issue_checked(
        &s.db,
        &actor,
        &issue.id,
        archive,
        revision.or(Some(issue.revision)),
        s.config.webhook_allow_private,
    )
    .await?;
    Ok(IssuePayload {
        success: true,
        issue: as_node(ctx, &actor, dto).await?,
    })
}
