//! Extension manifests, scope validation, installation health/revocation, and external
//! connector ingestion/replay (Microsoft Teams, Jira, Figma/Design, Calendar).
use serde::Deserialize;
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

const ALLOWED_PROVIDERS: &[&str] = &[
    "slack", "github", "gitlab", "sentry", "teams", "jira", "figma", "calendar", "email",
];
fn provider_scopes(provider: &str) -> &'static [&'static str] {
    match provider {
        "github" | "gitlab" => &["reviews:read", "reviews:write"],
        "calendar" => &["calendar:sync", "issues:write"],
        _ => &["webhooks:receive", "issues:write"],
    }
}

pub fn catalog() -> Value {
    json!(
        ALLOWED_PROVIDERS
            .iter()
            .map(|provider| json!({
                "provider":provider,"version":"1.0","scopes":provider_scopes(provider)
            }))
            .collect::<Vec<_>>()
    )
}

fn storage(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}

async fn require_workspace_admin(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
) -> DomainResult<()> {
    let role: Option<String> = sqlx::query_scalar(
        r#"SELECT "role" FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "userId" = $2"#,
    )
    .bind(workspace_id)
    .bind(&principal.user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage)?;
    match role.as_deref() {
        Some("OWNER" | "ADMIN") => Ok(()),
        _ => Err(DomainError::forbidden(
            "Workspace admin access is required to manage extensions",
        )),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallExtensionInput {
    pub provider: String,
    #[serde(default)]
    pub manifest_version: Option<String>,
    #[serde(default)]
    pub manifest: Option<Value>,
    #[serde(default)]
    pub scopes: Vec<String>,
}

pub async fn install_extension(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    input: InstallExtensionInput,
) -> DomainResult<Value> {
    require_workspace_admin(db, principal, workspace_id).await?;
    let provider = input.provider.trim().to_ascii_lowercase();
    if !ALLOWED_PROVIDERS.contains(&provider.as_str()) {
        return Err(DomainError::validation(format!(
            "Unsupported extension provider: {provider}"
        )));
    }
    if input.scopes.is_empty() || input.scopes.len() > provider_scopes(&provider).len() {
        return Err(DomainError::validation("Choose the permissions to grant"));
    }
    for (index, scope) in input.scopes.iter().enumerate() {
        if !provider_scopes(&provider).contains(&scope.as_str())
            || input.scopes[..index].contains(scope)
        {
            return Err(DomainError::validation(format!(
                "Excessive or unknown extension scope: {scope}"
            )));
        }
    }
    let manifest_version = input.manifest_version.as_deref().unwrap_or("1.0");
    let manifest_json =
        json!({"provider":provider,"version":"1.0","scopes":provider_scopes(&provider)});
    if manifest_version != "1.0" || input.manifest.as_ref().is_some_and(|m| m != &manifest_json) {
        return Err(DomainError::validation(
            "The manifest does not match the extension catalog",
        ));
    }

    let now = now_ms();
    let id = new_id();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ExtensionInstallation"
            ("id", "workspaceId", "provider", "manifestVersion", "manifestJson", "grantedScopesJson",
             "status", "lastHealthCheckAt", "lastHealthError", "installedById", "revokedAt", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, NULL, $8, NULL, $9, $10)
        ON CONFLICT("workspaceId", "provider") DO UPDATE SET
            "manifestVersion" = excluded."manifestVersion",
            "manifestJson" = excluded."manifestJson",
            "grantedScopesJson" = excluded."grantedScopesJson",
            "status" = 'active',
            "lastHealthCheckAt" = excluded."lastHealthCheckAt",
            "lastHealthError" = NULL,
            "installedById" = excluded."installedById",
            "revokedAt" = NULL,
            "updatedAt" = excluded."updatedAt"
        "#,
    )
    .bind(&id)
    .bind(workspace_id)
    .bind(&provider)
    .bind(manifest_version)
    .bind(manifest_json.to_string())
    .bind(serde_json::to_string(&input.scopes).unwrap_or_else(|_| "[]".into()))
    .bind(now)
    .bind(&principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;

    get_extension_by_provider(db, workspace_id, &provider).await
}

pub async fn list_extensions(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
) -> DomainResult<Vec<Value>> {
    require_workspace_admin(db, principal, workspace_id).await?;
    let rows: Vec<(
        String,
        String,
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<String>,
        Option<i64>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "provider", "manifestVersion", "manifestJson", "grantedScopesJson",
               "status", "lastHealthCheckAt", "lastHealthError", "revokedAt", "createdAt", "updatedAt"
        FROM "ExtensionInstallation"
        WHERE "workspaceId" = $1
        ORDER BY "provider" ASC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;

    Ok(rows
        .into_iter()
        .map(
            |(id, provider, ver, manifest, scopes, status, checked, err, revoked, created, updated)| {
                json!({
                    "id": id,
                    "provider": provider,
                    "manifestVersion": ver,
                    "manifest": serde_json::from_str::<Value>(&manifest).unwrap_or_else(|_| json!({})),
                    "scopes": serde_json::from_str::<Vec<String>>(&scopes).unwrap_or_default(),
                    "status": status,
                    "lastHealthCheckAt": checked.map(ms_to_iso),
                    "lastHealthError": err,
                    "revokedAt": revoked.map(ms_to_iso),
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect())
}

async fn get_extension_by_provider(
    db: &Database,
    workspace_id: &str,
    provider: &str,
) -> DomainResult<Value> {
    let row: Option<(String, String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "provider", "manifestVersion", "grantedScopesJson", "status", "updatedAt"
        FROM "ExtensionInstallation"
        WHERE "workspaceId" = $1 AND "provider" = $2
        "#,
    )
    .bind(workspace_id)
    .bind(provider)
    .fetch_optional(db.reader())
    .await
    .map_err(storage)?;
    let (id, prov, ver, scopes, status, updated) =
        row.ok_or_else(|| DomainError::not_found("Extension installation not found"))?;
    Ok(json!({
        "id": id,
        "provider": prov,
        "manifestVersion": ver,
        "scopes": serde_json::from_str::<Vec<String>>(&scopes).unwrap_or_default(),
        "status": status,
        "updatedAt": ms_to_iso(updated),
    }))
}

pub async fn revoke_extension(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    installation_id: &str,
) -> DomainResult<Value> {
    require_workspace_admin(db, principal, workspace_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "ExtensionInstallation"
        SET "status" = 'revoked', "revokedAt" = $1, "updatedAt" = $2
        WHERE "id" = $3 AND "workspaceId" = $4
        "#,
    )
    .bind(now)
    .bind(now)
    .bind(installation_id)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Extension installation not found"));
    }
    // Fail any pending queued deliveries for the revoked installation immediately.
    sqlx::query(
        r#"
        UPDATE "ConnectorDelivery"
        SET "status" = 'failed', "errorSummary" = 'Installation revoked', "updatedAt" = $1
        WHERE "installationId" = $2 AND "status" = 'pending'
        "#,
    )
    .bind(now)
    .bind(installation_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;
    Ok(json!({ "id": installation_id, "status": "revoked", "revokedAt": ms_to_iso(now) }))
}

/// Import a provider event supplied by an authenticated administrator. Retain
/// only the normalized issue fields needed to retry an interrupted import.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportEvent {
    pub provider: String,
    pub delivery_id: String,
    pub payload: Value,
}

pub async fn import_event(
    db: &Database,
    actor: &verk_domain::TeamActor,
    input: ImportEvent,
) -> DomainResult<Value> {
    require_workspace_admin(db, &actor.principal, &actor.workspace_id).await?;
    verk_domain::assert_role(actor.role, verk_domain::Role::Admin)?;
    let p = &input.payload;
    let (title, body) = match input.provider.as_str() {
        "teams" => (&p["subject"], &p["body"]["content"]),
        "jira" => (
            &p["issue"]["fields"]["summary"],
            &p["issue"]["fields"]["description"],
        ),
        "figma" => (&p["file_name"], &p["comment"]),
        "calendar" => (&p["summary"], &p["description"]),
        _ => return Err(DomainError::validation("Unsupported event format")),
    };
    let title = title
        .as_str()
        .or_else(|| body.as_str())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .ok_or_else(|| DomainError::validation("This event is missing its title"))?;
    let key = input.delivery_id.trim();
    if key.is_empty() || key.len() > 256 {
        return Err(DomainError::validation("A delivery ID is required"));
    }
    let data = json!({"teamId":actor.team_id,"title":title.chars().take(200).collect::<String>(),
        "body":body.as_str().unwrap_or_default().chars().take(16000).collect::<String>()});
    let mut tx = db.begin_write().await?;
    let installation = authorized_install(&mut tx, &actor.workspace_id, &input.provider).await?;
    let now = now_ms();
    let id = new_id();
    let inserted=sqlx::query(r#"INSERT INTO "ConnectorDelivery"(id,"workspaceId","installationId",provider,"externalDeliveryId",direction,"payloadJson","createdAt","updatedAt")
        VALUES($1,$2,$3,$4,$5,'inbound',$6,$7,$8) ON CONFLICT("workspaceId",provider,"externalDeliveryId") DO NOTHING"#)
        .bind(&id).bind(&actor.workspace_id).bind(&installation).bind(&input.provider).bind(key)
        .bind(data.to_string()).bind(now).bind(now).execute(tx.conn()).await.map_err(storage)?;
    if inserted.rows_affected() == 0 {
        let (prior,status):(String,String)=sqlx::query_as(r#"SELECT id,status FROM "ConnectorDelivery" WHERE "workspaceId"=$1 AND provider=$2 AND "externalDeliveryId"=$3"#)
            .bind(&actor.workspace_id).bind(&input.provider).bind(key).fetch_one(tx.conn()).await.map_err(storage)?;
        return Ok(json!({"id":prior,"deduplicated":true,"status":status}));
    }
    tx.commit().await?;
    replay_connector_delivery(db, actor, &id).await
}

async fn authorized_install(
    tx: &mut verk_db::WriteTx,
    workspace: &str,
    provider: &str,
) -> DomainResult<String> {
    let scope = if provider == "calendar" {
        "calendar:sync"
    } else {
        "webhooks:receive"
    };
    sqlx::query_scalar(r#"SELECT id FROM "ExtensionInstallation" WHERE "workspaceId"=$1 AND provider=$2 AND status!='revoked'
        AND EXISTS(SELECT 1 FROM jsonb_array_elements_text("grantedScopesJson"::jsonb) AS elements(value) WHERE value='issues:write')
        AND EXISTS(SELECT 1 FROM jsonb_array_elements_text("grantedScopesJson"::jsonb) AS elements(value) WHERE value=$3)"#)
        .bind(workspace).bind(provider).bind(scope).fetch_optional(tx.conn()).await.map_err(storage)?
        .ok_or_else(||DomainError::forbidden("Grant event intake and issue creation access first"))
}

pub async fn list_connector_deliveries(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    installation_id: &str,
) -> DomainResult<Vec<Value>> {
    require_workspace_admin(db, principal, workspace_id).await?;
    let rows: Vec<(String, String, String, String, i64, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "provider", "externalDeliveryId", "status", "attempts", "errorSummary", "createdAt"
        FROM "ConnectorDelivery"
        WHERE "workspaceId" = $1 AND "installationId" = $2
        ORDER BY "createdAt" DESC
        LIMIT 100
        "#,
    )
    .bind(workspace_id)
    .bind(installation_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;

    Ok(rows
        .into_iter()
        .map(|(id, provider, ext_id, status, attempts, err, created)| {
            json!({
                "id": id,
                "provider": provider,
                "externalDeliveryId": ext_id,
                "status": status,
                "attempts": attempts,
                "errorSummary": err,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn replay_connector_delivery(
    db: &Database,
    actor: &verk_domain::TeamActor,
    id: &str,
) -> DomainResult<Value> {
    verk_domain::assert_role(actor.role, verk_domain::Role::Admin)?;
    require_workspace_admin(db, &actor.principal, &actor.workspace_id).await?;
    let mut tx = db.begin_write().await?;
    let (provider, raw, status, attempts): (String, String, String, i64) = sqlx::query_as(
        r#"SELECT provider,"payloadJson",status,attempts FROM "ConnectorDelivery"
         WHERE "workspaceId"=$1 AND id=$2 AND ("payloadJson"::jsonb->>'teamId')=$3"#,
    )
    .bind(&actor.workspace_id)
    .bind(id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?
    .ok_or_else(|| DomainError::not_found("Delivery not found for this team"))?;
    let installation = authorized_install(&mut tx, &actor.workspace_id, &provider).await?;
    if !matches!(status.as_str(), "pending" | "failed") {
        return Ok(json!({"id":id,"status":status,"deduplicated":true}));
    }
    let payload: Value =
        serde_json::from_str(&raw).map_err(|_| DomainError::validation("Invalid delivery"))?;
    let input = crate::issues::CreateIssueInput {
        title: payload["title"].as_str().unwrap_or_default().to_owned(),
        description: payload["body"].as_str().map(str::to_owned),
        ..Default::default()
    };
    let now = now_ms();
    let (issue, event) = match crate::issues::create_issue_tx(&mut tx, actor, input).await {
        Ok(pair) => pair,
        Err(error) => {
            tx.rollback().await?;
            let mut failed = db.begin_write().await?;
            sqlx::query(r#"UPDATE "ConnectorDelivery" SET attempts=attempts+1,status='failed',"errorSummary"='Issue creation failed',"updatedAt"=$1 WHERE id=$2 AND status IN ('pending','failed') AND attempts=$3"#)
                .bind(now).bind(id).bind(attempts).execute(failed.conn()).await.map_err(storage)?;
            sqlx::query(r#"UPDATE "ExtensionInstallation" SET status='degraded',"lastHealthCheckAt"=$1,"lastHealthError"='Issue creation failed' WHERE id=$2 AND status!='revoked' AND EXISTS(SELECT 1 FROM "ConnectorDelivery" WHERE id=$3 AND status='failed')"#)
                .bind(now).bind(&installation).bind(id).execute(failed.conn()).await.map_err(storage)?;
            failed.commit().await?;
            return Err(error);
        }
    };
    let result = if attempts == 0 {
        "processed"
    } else {
        "replayed"
    };
    sqlx::query(r#"UPDATE "ConnectorDelivery" SET status=$1,attempts=attempts+1,"errorSummary"=NULL,"updatedAt"=$2,"payloadJson"=$3 WHERE id=$4"#)
        .bind(result).bind(now).bind(json!({"teamId":actor.team_id,"issueId":issue}).to_string()).bind(id)
        .execute(tx.conn()).await.map_err(storage)?;
    sqlx::query(r#"UPDATE "ExtensionInstallation" SET status='active',"lastHealthCheckAt"=$1,"lastHealthError"=NULL WHERE id=$2"#)
        .bind(now).bind(installation).execute(tx.conn()).await.map_err(storage)?;
    tx.commit().await?;
    crate::events::dispatch_domain_event(db, false, &event).await;
    Ok(json!({"id":id,"status":result,"issueId":issue}))
}

// Existing installations may be configured through the legacy credential path.
// Once managed by the catalog, a revoked or reduced grant must take precedence.
pub(crate) async fn allow_intake_tx(
    tx: &mut verk_db::WriteTx,
    workspace: &str,
    provider: &str,
    require_installation: bool,
) -> DomainResult<()> {
    let grant:Option<(String,String)>=sqlx::query_as(r#"SELECT status,"grantedScopesJson" FROM "ExtensionInstallation" WHERE "workspaceId"=$1 AND provider=$2"#)
        .bind(workspace).bind(provider).fetch_optional(tx.conn()).await.map_err(storage)?;
    let Some((state, scopes)) = grant else {
        if require_installation {
            return Err(DomainError::forbidden("Install the extension first"));
        }
        return Ok(());
    };
    let allowed: Vec<String> = serde_json::from_str(&scopes).unwrap_or_default();
    if state != "active"
        || !["webhooks:receive", "issues:write"]
            .iter()
            .all(|scope| allowed.iter().any(|s| s.as_str() == *scope))
    {
        return Err(DomainError::forbidden(
            "Extension is inactive or missing intake permissions",
        ));
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlackMapping {
    slack_team_id: String,
    slack_channel_id: String,
    slack_user_id: String,
    user_id: String,
}

pub async fn slack_mappings(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows:Vec<(String,String,String,Option<String>,String,bool)>=sqlx::query_as(r#"
        SELECT s.id,s."slackTeamId",s."slackUserId",s."slackChannelId",s."userId",
           EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."teamId"=s."teamId" AND u.id=s."userId" AND m.role<>'GUEST' AND u.disabled=0)
        FROM "SlackIdentityMapping" s WHERE s."workspaceId"=$1 AND s."teamId"=$2 ORDER BY s."slackUserId"
    "#).bind(&actor.workspace_id).bind(&actor.team_id).fetch_all(db.reader()).await.map_err(storage)?;
    Ok(rows.into_iter().map(|(id,team,user,channel,uid,active)|json!({"id":id,"slackTeamId":team,"slackChannelId":channel,"slackUserId":user,"userId":uid,"active":active})).collect())
}

pub async fn map_slack_member(
    db: &Database,
    actor: &TeamActor,
    input: SlackMapping,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let team = input.slack_team_id.trim();
    let channel = input.slack_channel_id.trim();
    let user = input.slack_user_id.trim();
    if [team, channel, user]
        .iter()
        .any(|id| id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric()))
    {
        return Err(DomainError::validation(
            "Enter Slack workspace, channel and user IDs",
        ));
    }
    let mut tx = db.begin_write().await?;
    allow_intake_tx(&mut tx, &actor.workspace_id, "slack", true).await?;
    let eligible: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId"
        WHERE m."teamId"=$1 AND u.id=$2 AND m.role<>'GUEST' AND u.disabled=0)"#,
    )
    .bind(&actor.team_id)
    .bind(&input.user_id)
    .fetch_one(tx.conn())
    .await
    .map_err(storage)?;
    if !eligible {
        return Err(DomainError::validation("Select an active team member"));
    }
    let id = new_id();
    let now = now_ms();
    let conflict = || {
        DomainError::conflict(
            "Remove the existing Slack binding before changing the channel or user",
            None,
        )
    };
    let changed=sqlx::query(r#"UPDATE "Team" SET "slackTeamId"=$1,"slackChannelId"=$2,"updatedAt"=$3
        WHERE id=$4 AND "workspaceId"=$5 AND ("slackTeamId" IS NULL OR "slackTeamId"=$6) AND ("slackChannelId" IS NULL OR "slackChannelId"=$7)"#)
        .bind(team).bind(channel).bind(now).bind(&actor.team_id).bind(&actor.workspace_id).bind(team).bind(channel)
        .execute(tx.conn()).await.map_err(storage)?;
    if changed.rows_affected() != 1 {
        return Err(conflict());
    }
    let result = sqlx::query(
        r#"INSERT INTO "SlackIdentityMapping"
        (id,"workspaceId","teamId","slackTeamId","slackChannelId","slackUserId","userId","createdAt","updatedAt")
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT("workspaceId","slackTeamId","slackUserId") DO NOTHING"#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(team)
    .bind(channel)
    .bind(user)
    .bind(&input.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    if result.rows_affected() != 1 {
        return Err(conflict());
    }
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "slack.member_linked",
        "SlackIdentityMapping",
        &id,
        "Linked Slack member and channel",
    )
    .await?;
    tx.commit().await?;
    Ok(json!({"id":id}))
}

pub async fn unmap_slack_member(db: &Database, actor: &TeamActor, id: &str) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let changed = sqlx::query(
        r#"DELETE FROM "SlackIdentityMapping" WHERE id=$1 AND "workspaceId"=$2 AND "teamId"=$3"#,
    )
    .bind(id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    if changed.rows_affected() != 1 {
        return Err(DomainError::not_found("No matching Slack member"));
    }
    sqlx::query(r#"UPDATE "Team" SET "slackTeamId"=NULL,"slackChannelId"=NULL,"updatedAt"=$1 WHERE id=$2 AND NOT EXISTS(SELECT 1 FROM "SlackIdentityMapping" WHERE "teamId"="Team".id)"#)
        .bind(now_ms()).bind(&actor.team_id).execute(tx.conn()).await.map_err(storage)?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "slack.member_unlinked",
        "SlackIdentityMapping",
        id,
        "Removed Slack member binding",
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
