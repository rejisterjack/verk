//! Optional workspace limits. Count live rows under the same writer as the mutation.
use serde::Deserialize;
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, Principal, Role, new_id, now_ms};

fn storage(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Workspace usage unavailable".into())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Limits {
    enforcement_enabled: bool,
    max_members: Option<i64>,
    max_teams: Option<i64>,
    max_issues: Option<i64>,
    max_storage_bytes: Option<i64>,
}

pub async fn usage(db: &Database, p: &Principal, workspace: &str) -> DomainResult<Value> {
    let (id, _) =
        crate::auth::resolve_workspace_role(db, &p.user_id, workspace, Role::Admin).await?;
    let (enabled,members,teams,issues,bytes,member_count,team_count,issue_count,size):(bool,Option<i64>,Option<i64>,Option<i64>,Option<i64>,i64,i64,i64,i64)=sqlx::query_as(
        "SELECT coalesce(e.enforcementEnabled,0),e.maxMembers,e.maxTeams,e.maxIssues,e.maxStorageBytes,
        (SELECT count(*) FROM WorkspaceMember WHERE workspaceId=w.id),
        (SELECT count(*) FROM Team WHERE workspaceId=w.id),
        (SELECT count(*) FROM Issue i JOIN Team t ON t.id=i.teamId WHERE t.workspaceId=w.id),
        (SELECT coalesce(sum(a.size),0) FROM Attachment a JOIN Issue i ON i.id=a.issueId JOIN Team t ON t.id=i.teamId WHERE t.workspaceId=w.id)
        FROM Workspace w LEFT JOIN WorkspaceEntitlement e ON e.workspaceId=w.id WHERE w.id=?")
        .bind(id).fetch_one(db.reader()).await.map_err(storage)?;
    Ok(
        json!({"enforcementEnabled":enabled,"maxMembers":members,"maxTeams":teams,"maxIssues":issues,"maxStorageBytes":bytes,
        "used":{"members":member_count,"teams":team_count,"issues":issue_count,"storageBytes":size}}),
    )
}

pub async fn set_limits(
    db: &Database,
    p: &Principal,
    workspace: &str,
    limits: Limits,
) -> DomainResult<Value> {
    if [limits.max_members, limits.max_teams, limits.max_issues]
        .into_iter()
        .flatten()
        .any(|n| n < 1)
        || limits.max_storage_bytes.is_some_and(|n| n < 0)
    {
        return Err(DomainError::validation(
            "Counts must be positive and storage cannot be negative",
        ));
    }
    let mut tx = db.begin_write().await?;
    let allowed:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM WorkspaceMember WHERE workspaceId=? AND userId=? AND role IN ('ADMIN','OWNER'))")
        .bind(workspace).bind(&p.user_id).fetch_one(tx.conn()).await.map_err(storage)?;
    if !allowed {
        return Err(DomainError::forbidden(
            "Workspace administrator access required",
        ));
    }
    sqlx::query("INSERT INTO WorkspaceEntitlement(workspaceId,enforcementEnabled,maxMembers,maxTeams,maxIssues,maxStorageBytes,updatedById,updatedAt)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(workspaceId) DO UPDATE SET
        enforcementEnabled=excluded.enforcementEnabled,maxMembers=excluded.maxMembers,maxTeams=excluded.maxTeams,
        maxIssues=excluded.maxIssues,maxStorageBytes=excluded.maxStorageBytes,updatedById=excluded.updatedById,updatedAt=excluded.updatedAt")
        .bind(workspace).bind(limits.enforcement_enabled).bind(limits.max_members).bind(limits.max_teams)
        .bind(limits.max_issues).bind(limits.max_storage_bytes).bind(&p.user_id).bind(now_ms())
        .execute(tx.conn()).await.map_err(storage)?;
    tx.commit().await?;
    usage(db, p, workspace).await
}

pub(crate) enum Resource {
    Member,
    Team,
    Issue,
    Attachment(i64),
}

pub(crate) async fn account(
    conn: &mut sqlx::SqliteConnection,
    ws: &str,
    resource: Resource,
    key: &str,
) -> DomainResult<()> {
    let limits:Option<(Option<i64>,Option<i64>,Option<i64>,Option<i64>,bool)>=sqlx::query_as(
        "SELECT maxMembers,maxTeams,maxIssues,maxStorageBytes,enforcementEnabled FROM WorkspaceEntitlement WHERE workspaceId=?")
        .bind(ws).fetch_optional(&mut *conn).await.map_err(storage)?;
    let Some((members, teams, issues, bytes, enforce)) = limits else {
        return Ok(());
    };
    let (metric, max, delta, query) = match resource {
        Resource::Member => (
            "members",
            members,
            1,
            "SELECT count(*) FROM WorkspaceMember WHERE workspaceId=?",
        ),
        Resource::Team => (
            "teams",
            teams,
            1,
            "SELECT count(*) FROM Team WHERE workspaceId=?",
        ),
        Resource::Issue => (
            "issues",
            issues,
            1,
            "SELECT count(*) FROM Issue i JOIN Team t ON t.id=i.teamId WHERE t.workspaceId=?",
        ),
        Resource::Attachment(n) => (
            "storageBytes",
            bytes,
            n,
            "SELECT coalesce(sum(a.size),0) FROM Attachment a JOIN Issue i ON i.id=a.issueId JOIN Team t ON t.id=i.teamId WHERE t.workspaceId=?",
        ),
    };
    if enforce && let Some(cap) = max {
        let used: i64 = sqlx::query_scalar(query)
            .bind(ws)
            .fetch_one(&mut *conn)
            .await
            .map_err(storage)?;
        if used > cap - delta {
            return Err(DomainError::forbidden(format!(
                "Workspace limit reached for {metric}"
            )));
        }
    }
    sqlx::query("INSERT INTO WorkspaceUsageEvent(id,workspaceId,metric,delta,dedupeKey,periodKey,createdAt)
        VALUES(?,?,?,?,?,strftime('%Y-%m','now'),?) ON CONFLICT(workspaceId,metric,dedupeKey) DO NOTHING")
        .bind(new_id()).bind(ws).bind(metric).bind(delta).bind(key).bind(now_ms()).execute(conn).await.map_err(storage)?;
    Ok(())
}
