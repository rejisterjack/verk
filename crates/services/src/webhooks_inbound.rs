use hmac::{Hmac, Mac};
use regex::Regex;
use serde_json::{Value, json};
use sha2::Sha256;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, constant_time_eq, ms_to_iso, new_id, now_ms, sha256_hex,
    verify_webhook_signature,
};

/// Extracts all issue references matching `<KEY>-<NUM>` (e.g. `ENG-42`) from text.
pub fn extract_issue_keys(text: &str) -> Vec<(String, i64)> {
    let re = Regex::new(r"\b([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,7})\b").expect("valid regex");
    let mut out = Vec::new();
    for cap in re.captures_iter(text) {
        if let (Some(k), Some(n)) = (cap.get(1), cap.get(2))
            && let Ok(num) = n.as_str().parse::<i64>()
        {
            let pair = (k.as_str().to_uppercase(), num);
            if !out.contains(&pair) {
                out.push(pair);
            }
        }
    }
    out
}

/// Processes a GitHub `pull_request` webhook:
/// 1. Verifies HMAC-SHA256 `X-Hub-Signature-256` against the configured secret.
/// 2. Matches team by `githubRepo` (or team key in PR title/branch/body).
/// 3. Links the PR via `IssueLink` and auto-completes on merge when `githubMergeCompletes` is enabled.
pub async fn process_github_webhook(
    db: &Database,
    raw_body: &str,
    signature: Option<&str>,
    event_header: Option<&str>,
    signing_secret: Option<&str>,
) -> DomainResult<Value> {
    let secret = signing_secret
        .filter(|secret| !secret.is_empty())
        .ok_or_else(|| {
            DomainError::Unavailable(
                "GitHub webhooks are disabled (secret not configured)".to_string(),
            )
        })?;
    let sig = signature.unwrap_or("");
    if !verify_webhook_signature(secret, raw_body, sig) {
        return Err(DomainError::unauthorized(
            "Invalid GitHub webhook signature",
        ));
    }

    let payload: Value = serde_json::from_str(raw_body)
        .map_err(|_| DomainError::validation("Invalid JSON webhook payload"))?;

    if event_header.unwrap_or("pull_request") != "pull_request" {
        return Ok(json!({ "ok": true, "ignored": true }));
    }

    let pr = payload.get("pull_request").unwrap_or(&Value::Null);
    let title = pr.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let body = pr.get("body").and_then(|v| v.as_str()).unwrap_or("");
    let branch = pr
        .pointer("/head/ref")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let html_url = pr.get("html_url").and_then(|v| v.as_str()).unwrap_or("");
    let merged = pr.get("merged").and_then(|v| v.as_bool()).unwrap_or(false);
    let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("");

    let keys = extract_issue_keys(&format!("{title} {branch} {body}"));
    let repo = payload
        .pointer("/repository/full_name")
        .and_then(Value::as_str);
    link_merge_requests(
        db,
        keys,
        "github_pr",
        repo,
        html_url,
        title,
        action == "closed" && merged,
    )
    .await
}

/// Processes a GitLab Merge Request webhook with a required `X-Gitlab-Token`.
pub async fn process_gitlab_webhook(
    db: &Database,
    raw_body: &str,
    token_header: Option<&str>,
    signing_secret: Option<&str>,
) -> DomainResult<Value> {
    let secret = signing_secret
        .filter(|secret| !secret.is_empty())
        .ok_or_else(|| {
            DomainError::Unavailable(
                "GitLab webhooks are disabled (secret not configured)".to_string(),
            )
        })?;
    let supplied = token_header.unwrap_or("");
    if !constant_time_eq(secret.as_bytes(), supplied.as_bytes()) {
        return Err(DomainError::unauthorized("Invalid GitLab webhook token"));
    }

    let payload: Value = serde_json::from_str(raw_body)
        .map_err(|_| DomainError::validation("Invalid GitLab JSON payload"))?;
    let attrs = payload.get("object_attributes").unwrap_or(&Value::Null);
    let title = attrs.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let branch = attrs
        .get("source_branch")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let url = attrs.get("url").and_then(|v| v.as_str()).unwrap_or("");
    let state = attrs.get("state").and_then(|v| v.as_str()).unwrap_or("");

    let keys = extract_issue_keys(&format!("{title} {branch}"));
    let project = payload
        .pointer("/project/path_with_namespace")
        .and_then(Value::as_str);
    link_merge_requests(
        db,
        keys,
        "gitlab_mr",
        project,
        url,
        title,
        state == "merged",
    )
    .await
}

async fn link_merge_requests(
    db: &Database,
    keys: Vec<(String, i64)>,
    kind: &str,
    repository: Option<&str>,
    url: &str,
    title: &str,
    merged: bool,
) -> DomainResult<Value> {
    let mut linked = 0;
    let mut completed = 0;
    for (key, number) in keys {
        let mut tx = db.begin_write().await?;
        let matches: Vec<(String, String, bool)> = if kind == "github_pr" {
            let Some(repo_name) = repository.map(str::trim).filter(|r| !r.is_empty()) else {
                tx.rollback().await?;
                continue;
            };
            // Reconcile GitHub desktop connections: require a verified mapped GitHubRepository
            // (and active connected state — never let a legacy webhook bypass pause or revocation!).
            // When a workspace has no GitHubConnection at all, require an explicit non-empty Team.githubRepo match.
            sqlx::query_as(
                r#"
                SELECT i."id", i."teamId",
                       CASE WHEN EXISTS(SELECT 1 FROM "GitHubConnection" c WHERE c."workspaceId" = t."workspaceId")
                            THEN COALESCE((SELECT p."enableMergedCompletion" <> 0 AND p."killSwitch" = 0 FROM "GitHubTeamPolicy" p WHERE p."teamId" = t."id"), false)
                            ELSE t."githubMergeCompletes" <> 0
                       END
                FROM "Issue" i
                JOIN "Team" t ON t."id" = i."teamId"
                WHERE upper(t."key") = $1
                  AND i."number" = $2
                  AND i."archivedAt" IS NULL
                  AND (
                      EXISTS (
                          SELECT 1
                          FROM "GitHubRepository" r
                          JOIN "GitHubConnection" c ON c."id" = r."connectionId"
                          WHERE r."teamId" = t."id"
                            AND r."enabled" = 1
                            AND r."ownerTransferPending" = 0
                            AND c."state" = 'connected'
                            AND lower(r."fullName") = lower($3)
                            AND (r."projectId" IS NULL OR r."projectId" = i."projectId")
                      )
                      OR (
                          NOT EXISTS (SELECT 1 FROM "GitHubConnection" c WHERE c."workspaceId" = t."workspaceId")
                          AND nullif(trim(t."githubRepo"), '') IS NOT NULL
                          AND lower(t."githubRepo") = lower($3)
                      )
                  )
                LIMIT 2
                "#,
            )
            .bind(&key)
            .bind(number)
            .bind(repo_name)
            .fetch_all(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
        } else {
            // Reconcile GitLab webhooks with ScmConnection/ScmRepository when GitLab Desktop
            // is connected (preventing paused/revoked bypass), while keeping standalone legacy
            // GitLab webhook behavior intact when no ScmConnection exists for the workspace.
            sqlx::query_as(
                r#"
                SELECT i."id", i."teamId",
                       CASE WHEN EXISTS(SELECT 1 FROM "ScmConnection" c WHERE c."workspaceId" = t."workspaceId" AND c."provider" = 'gitlab')
                            THEN COALESCE((SELECT p."enableMergedCompletion" <> 0 AND p."killSwitch" = 0 FROM "ScmTeamPolicy" p WHERE p."teamId" = t."id" AND p."provider" = 'gitlab'), false)
                            ELSE true
                       END
                FROM "Issue" i JOIN "Team" t ON t."id" = i."teamId"
                WHERE upper(t."key") = $1 AND i."number" = $2 AND i."archivedAt" IS NULL
                  AND (
                      EXISTS (
                          SELECT 1
                          FROM "ScmRepository" r
                          JOIN "ScmConnection" c ON c."id" = r."connectionId"
                          WHERE r."teamId" = t."id" AND r."provider" = 'gitlab'
                            AND r."enabled" = 1 AND c."state" = 'connected'
                            AND lower(r."fullName") = lower($3)
                            AND (r."projectId" IS NULL OR r."projectId" = i."projectId")
                      )
                      OR (
                          NOT EXISTS (SELECT 1 FROM "ScmConnection" c WHERE c."workspaceId" = t."workspaceId" AND c."provider" = 'gitlab')
                          AND (nullif(t."gitlabProject", '') IS NULL OR lower(t."gitlabProject") = lower($3))
                      )
                  )
                LIMIT 2
                "#,
            )
            .bind(&key)
            .bind(number)
            .bind(repository)
            .fetch_all(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
        };
        let [(issue, team, auto_complete)] = matches.as_slice() else {
            tx.rollback().await?;
            continue;
        };
        if !url.is_empty() {
            let result = sqlx::query(
                r#"
                INSERT INTO "IssueLink" ("id","issueId","kind","url","title","createdAt")
                SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS (
                    SELECT 1 FROM "IssueLink" WHERE "issueId"=$7 AND "url"=$8
                )"#,
            )
            .bind(new_id())
            .bind(issue)
            .bind(kind)
            .bind(url)
            .bind(title)
            .bind(now_ms())
            .bind(issue)
            .bind(url)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            linked += result.rows_affected();
        }
        let event = if merged && *auto_complete {
            crate::issues::complete_merged_issue_tx(&mut tx, issue, team).await?
        } else {
            None
        };
        tx.commit().await?;
        if let Some(event) = event {
            completed += 1;
            crate::events::dispatch_domain_event(db, false, &event).await;
        }
    }
    Ok(json!({ "ok": true, "linked": linked, "completed": completed }))
}

/// Verifies Slack's signed request envelope and returns the Events API response.
pub fn process_slack_event(
    raw_body: &str,
    timestamp_header: Option<&str>,
    signature_header: Option<&str>,
    signing_secret: Option<&str>,
) -> DomainResult<Value> {
    verify_slack_request(raw_body, timestamp_header, signature_header, signing_secret)?;
    let body: Value = serde_json::from_str(raw_body)
        .map_err(|_| DomainError::validation("Invalid Slack JSON payload"))?;
    if body.get("type").and_then(Value::as_str) == Some("url_verification") {
        return Ok(json!({ "challenge": body["challenge"] }));
    }
    Ok(json!({ "ok": true }))
}

pub fn verify_slack_request(
    raw_body: &str,
    timestamp_header: Option<&str>,
    signature_header: Option<&str>,
    signing_secret: Option<&str>,
) -> DomainResult<()> {
    let secret = signing_secret
        .filter(|secret| !secret.is_empty())
        .ok_or_else(|| {
            DomainError::Unavailable(
                "Slack events are disabled (secret not configured)".to_string(),
            )
        })?;
    let timestamp = timestamp_header
        .and_then(|value| value.parse::<i64>().ok())
        .ok_or_else(|| DomainError::unauthorized("Invalid Slack request timestamp"))?;
    if (now_ms() / 1_000).abs_diff(timestamp) > 300 {
        return Err(DomainError::unauthorized("Expired Slack request timestamp"));
    }

    let signature = signature_header.unwrap_or("");
    let base = format!("v0:{timestamp}:{raw_body}");
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(base.as_bytes());
    let expected = format!("v0={}", hex::encode(mac.finalize().into_bytes()));
    if !constant_time_eq(expected.as_bytes(), signature.as_bytes()) {
        return Err(DomainError::unauthorized("Invalid Slack signature"));
    }

    Ok(())
}

/// Slack signs the original form bytes. Decode only after signature verification.
pub fn parse_slack_payload(raw: &str) -> DomainResult<Value> {
    let invalid = || DomainError::validation("Invalid Slack request");
    if raw.trim_start().starts_with('{') {
        return serde_json::from_str(raw).map_err(|_| invalid());
    }
    let mut fields = serde_json::Map::new();
    for (key, value) in url::form_urlencoded::parse(raw.as_bytes()) {
        if fields
            .insert(key.into_owned(), Value::String(value.into_owned()))
            .is_some()
        {
            return Err(invalid());
        }
    }
    if let Some(body) = fields.get("payload").and_then(Value::as_str) {
        return serde_json::from_str(body).map_err(|_| invalid());
    }
    Ok(Value::Object(fields))
}

/// Public Ask form lookup (`GET /api/ask/{token}`) and submission (`POST /api/ask/{token}`).
pub async fn lookup_ask_link(db: &Database, raw_token: &str) -> DomainResult<Value> {
    let hash = sha256_hex(raw_token);
    let row: Option<(String,i64,String,String,String)> = sqlx::query_as(
        r#"SELECT a."teamId",a.enabled,a.heading,t.name,t.slug FROM "AskLink" a JOIN "Team" t ON t.id=a."teamId" WHERE a."tokenHash"=$1
         UNION ALL SELECT f."teamId",f.enabled,f.heading,t.name,t.slug FROM "AskForm" f JOIN "Team" t ON t.id=f."teamId" WHERE f."tokenHash"=$2"#)
    .bind(&hash)
    .bind(&hash)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((team_id, enabled, heading, team_name, team_slug)) = row else {
        return Err(DomainError::not_found("Ask link not found"));
    };
    if enabled == 0 {
        return Err(DomainError::forbidden("Ask link is disabled"));
    }
    Ok(json!({
        "teamId": team_id,
        "teamName": team_name,
        "teamSlug": team_slug,
        "heading": heading,
    }))
}

pub async fn submit_public_ask(
    db: &Database,
    raw_token: &str,
    title: &str,
    description: &str,
    requester_email: Option<&str>,
) -> DomainResult<Value> {
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Err(DomainError::validation("Title is required"));
    }
    let requester_email = requester_email.map(str::trim).filter(|e| !e.is_empty());
    if let Some(email) = requester_email
        && (email.len() > 254
            || email.chars().any(|c| c.is_whitespace() || c.is_control())
            || !email.split_once('@').is_some_and(|(name, host)| {
                !name.is_empty() && !host.is_empty() && !host.contains('@')
            }))
    {
        return Err(DomainError::validation("Invalid email"));
    }
    if clean_title.len() > 500 || description.len() > 24000 {
        return Err(DomainError::validation("Request exceeds the length limit"));
    }
    crate::requests::submit(db, raw_token, clean_title, description, requester_email).await
}

// --- SCIM 2.0 Users & Groups CRUD ---

async fn ensure_scim_workspace(db: &Database, workspace_id: &str) -> DomainResult<()> {
    let exists: bool =
        sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Workspace" WHERE "id" = $1)"#)
            .bind(workspace_id)
            .fetch_one(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if !exists {
        return Err(DomainError::Unavailable(
            "SCIM workspace is not available".to_string(),
        ));
    }
    Ok(())
}

fn scim_user_resource(id: &str, email: &str, name: Option<&str>, disabled: i64) -> Value {
    json!({
        "schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"],
        "id": id,
        "userName": email,
        "displayName": name.unwrap_or(email),
        "active": disabled == 0,
    })
}

fn parse_scim_user_filter(filter: &str) -> DomainResult<String> {
    let mut parts = filter.split_whitespace();
    let attribute = parts.next().unwrap_or("");
    let operator = parts.next().unwrap_or("");
    let value = parts.next().unwrap_or("");
    if parts.next().is_some()
        || !attribute.eq_ignore_ascii_case("userName")
        || !operator.eq_ignore_ascii_case("eq")
        || value.len() < 2
        || !value.starts_with('"')
        || !value.ends_with('"')
    {
        return Err(DomainError::validation(
            "Unsupported SCIM filter; expected userName eq \"value\"",
        ));
    }
    let email = value[1..value.len() - 1].trim().to_lowercase();
    if email.is_empty() {
        return Err(DomainError::validation("SCIM filter value is required"));
    }
    Ok(email)
}

pub async fn scim_list_users_page(
    db: &Database,
    workspace_id: &str,
    filter: Option<&str>,
    start_index: usize,
    count: usize,
) -> DomainResult<Value> {
    ensure_scim_workspace(db, workspace_id).await?;
    if start_index == 0 {
        return Err(DomainError::validation(
            "SCIM startIndex must be at least 1",
        ));
    }
    if count > 200 {
        return Err(DomainError::validation("SCIM count cannot exceed 200"));
    }
    let filtered_email = filter.map(parse_scim_user_filter).transpose()?;
    let offset = start_index.saturating_sub(1) as i64;
    let count = count as i64;

    let total: i64 = if let Some(email) = filtered_email.as_deref() {
        sqlx::query_scalar(
            r#"
            SELECT COUNT(*) FROM "WorkspaceMember" wm
            JOIN "User" u ON u."id" = wm."userId"
            WHERE wm."workspaceId" = $1 AND lower(u."email") = $2
            "#,
        )
        .bind(workspace_id)
        .bind(email)
        .fetch_one(db.reader())
        .await
    } else {
        sqlx::query_scalar(r#"SELECT COUNT(*) FROM "WorkspaceMember" WHERE "workspaceId" = $1"#)
            .bind(workspace_id)
            .fetch_one(db.reader())
            .await
    }
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let rows: Vec<(String, String, Option<String>, i64)> =
        if let Some(email) = filtered_email.as_deref() {
            sqlx::query_as(
                r#"
                SELECT u."id", u."email", u."name", u."disabled"
                FROM "WorkspaceMember" wm
                JOIN "User" u ON u."id" = wm."userId"
                WHERE wm."workspaceId" = $1 AND lower(u."email") = $2
                ORDER BY u."createdAt" ASC, u."id" ASC
                LIMIT $3 OFFSET $4
                "#,
            )
            .bind(workspace_id)
            .bind(email)
            .bind(count)
            .bind(offset)
            .fetch_all(db.reader())
            .await
        } else {
            sqlx::query_as(
                r#"
                SELECT u."id", u."email", u."name", u."disabled"
                FROM "WorkspaceMember" wm
                JOIN "User" u ON u."id" = wm."userId"
                WHERE wm."workspaceId" = $1
                ORDER BY u."createdAt" ASC, u."id" ASC
                LIMIT $2 OFFSET $3
                "#,
            )
            .bind(workspace_id)
            .bind(count)
            .bind(offset)
            .fetch_all(db.reader())
            .await
        }
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let resources: Vec<Value> = rows
        .into_iter()
        .map(|(id, email, name, disabled)| {
            scim_user_resource(&id, &email, name.as_deref(), disabled)
        })
        .collect();
    Ok(json!({
        "schemas": ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
        "totalResults": total,
        "startIndex": start_index,
        "itemsPerPage": resources.len(),
        "Resources": resources,
    }))
}

pub async fn scim_get_user(
    db: &Database,
    workspace_id: &str,
    user_id: &str,
) -> DomainResult<Value> {
    ensure_scim_workspace(db, workspace_id).await?;
    let user: Option<(String, String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT u."id", u."email", u."name", u."disabled"
        FROM "WorkspaceMember" wm
        JOIN "User" u ON u."id" = wm."userId"
        WHERE wm."workspaceId" = $1 AND u."id" = $2
        "#,
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    user.map(|(id, email, name, disabled)| {
        scim_user_resource(&id, &email, name.as_deref(), disabled)
    })
    .ok_or_else(|| DomainError::not_found("SCIM user not found"))
}

pub async fn scim_delete_user(
    db: &Database,
    workspace_id: &str,
    user_id: &str,
) -> DomainResult<()> {
    ensure_scim_workspace(db, workspace_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    crate::scim::revoke_workspace(&mut tx, user_id, workspace_id).await?;
    sqlx::query(
        r#"
        DELETE FROM "Membership"
        WHERE "userId" = $1 AND "teamId" IN (
            SELECT "id" FROM "Team" WHERE "workspaceId" = $2
        )
        "#,
    )
    .bind(user_id)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let deleted =
        sqlx::query(r#"DELETE FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "userId" = $2"#)
            .bind(workspace_id)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if deleted.rows_affected() != 1 {
        return Err(DomainError::not_found("SCIM user not found"));
    }
    let remaining_workspaces: i64 =
        sqlx::query_scalar(r#"SELECT COUNT(*) FROM "WorkspaceMember" WHERE "userId" = $1"#)
            .bind(user_id)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if remaining_workspaces == 0 {
        crate::scim::revoke_account(&mut tx, user_id).await?;
        let disabled =
            sqlx::query(r#"UPDATE "User" SET "disabled" = 1, "updatedAt" = $1 WHERE "id" = $2"#)
                .bind(now)
                .bind(user_id)
                .execute(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        if disabled.rows_affected() != 1 {
            return Err(DomainError::not_found("SCIM user not found"));
        }
    }
    tx.commit().await
}

pub async fn scim_create_user(
    db: &Database,
    workspace_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    ensure_scim_workspace(db, workspace_id).await?;
    let email = body["userName"]
        .as_str()
        .or_else(|| body.pointer("/emails/0/value").and_then(|v| v.as_str()))
        .unwrap_or("")
        .trim()
        .to_lowercase();
    if !email.contains('@') {
        return Err(DomainError::validation(
            "Valid SCIM userName email required",
        ));
    }
    let display_name = body["displayName"].as_str().unwrap_or(&email).to_string();
    let active = body.get("active").and_then(|v| v.as_bool()).unwrap_or(true);
    let external_id = body.get("externalId").and_then(|v| v.as_str());
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    let existing: Option<(String, String, Option<String>, i64)> = sqlx::query_as(
        r#"SELECT "id", "email", "name", "disabled" FROM "User" WHERE lower("email") = $1"#,
    )
    .bind(&email)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((id, _, _, _)) = existing {
        let in_workspace: bool = sqlx::query_scalar(
            r#"
            SELECT EXISTS(
                SELECT 1 FROM "WorkspaceMember"
                WHERE "workspaceId" = $1 AND "userId" = $2
            )
            "#,
        )
        .bind(workspace_id)
        .bind(id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        return Err(DomainError::conflict(
            if in_workspace {
                "SCIM user already exists"
            } else {
                "SCIM user could not be created"
            },
            None,
        ));
    }

    let id = new_id();
    let disabled = if active { 0 } else { 1 };
    sqlx::query(
        r#"
        INSERT INTO "User" ("id", "email", "name", "disabled", "externalId", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(&id)
    .bind(&email)
    .bind(&display_name)
    .bind(disabled)
    .bind(external_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|_| DomainError::conflict("SCIM user could not be created", None))?;

    crate::entitlements::account(
        tx.conn(),
        workspace_id,
        crate::entitlements::Resource::Member,
        &id,
    )
    .await?;
    sqlx::query(
        r#"
        INSERT INTO "WorkspaceMember"
            ("id", "workspaceId", "userId", "role", "createdAt")
        VALUES ($1, $2, $3, 'MEMBER', $4) ON CONFLICT DO NOTHING"#,
    )
    .bind(new_id())
    .bind(workspace_id)
    .bind(&id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    let mut resource = scim_user_resource(&id, &email, Some(&display_name), disabled);
    resource["meta"] = json!({ "resourceType": "User", "created": ms_to_iso(now) });
    Ok(resource)
}

pub async fn scim_patch_user(
    db: &Database,
    workspace_id: &str,
    user_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    ensure_scim_workspace(db, workspace_id).await?;
    let invalid = || {
        DomainError::validation("Expected an add or replace operation with a boolean active value")
    };
    let mut requested_active = body
        .get("active")
        .map(|v| v.as_bool().ok_or_else(invalid))
        .transpose()?;
    if let Some(ops) = body.get("Operations").or_else(|| body.get("operations")) {
        for op in ops
            .as_array()
            .filter(|a| !a.is_empty())
            .ok_or_else(invalid)?
        {
            if !matches!(
                op["op"]
                    .as_str()
                    .unwrap_or_default()
                    .to_ascii_lowercase()
                    .as_str(),
                "replace" | "add"
            ) {
                return Err(invalid());
            }
            let value = match op.get("path") {
                Some(path)
                    if path
                        .as_str()
                        .is_some_and(|v| v.eq_ignore_ascii_case("active")) =>
                {
                    &op["value"]
                }
                None if op["value"].as_object().is_some_and(|o| o.len() == 1) => {
                    &op["value"]["active"]
                }
                _ => return Err(invalid()),
            };
            requested_active = Some(value.as_bool().ok_or_else(invalid)?);
        }
    }
    if requested_active.is_none() {
        return Err(invalid());
    }

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let user: Option<(String, String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT u."id", u."email", u."name", u."disabled"
        FROM "WorkspaceMember" wm
        JOIN "User" u ON u."id" = wm."userId"
        WHERE wm."workspaceId" = $1 AND u."id" = $2
        "#,
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((id, email, name, disabled)) = user else {
        return Err(DomainError::not_found("SCIM user not found"));
    };

    let mut resulting_disabled = disabled;
    if let Some(active) = requested_active {
        resulting_disabled = if active { 0 } else { 1 };
        if resulting_disabled != disabled {
            let other_workspace_count: i64 = sqlx::query_scalar(
                r#"
                SELECT COUNT(*) FROM "WorkspaceMember"
                WHERE "userId" = $1 AND "workspaceId" != $2
                "#,
            )
            .bind(user_id)
            .bind(workspace_id)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if other_workspace_count != 0 {
                return Err(DomainError::conflict(
                    "SCIM cannot change active state for a user shared with another workspace",
                    None,
                ));
            }
        }
        if !active {
            crate::scim::revoke_workspace(&mut tx, user_id, workspace_id).await?;
            crate::scim::revoke_account(&mut tx, user_id).await?;
        }
        let updated =
            sqlx::query(r#"UPDATE "User" SET "disabled" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
                .bind(resulting_disabled)
                .bind(now)
                .bind(user_id)
                .execute(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        if updated.rows_affected() != 1 {
            return Err(DomainError::not_found("SCIM user not found"));
        }
    }
    tx.commit().await?;
    Ok(scim_user_resource(
        &id,
        &email,
        name.as_deref(),
        resulting_disabled,
    ))
}

pub async fn scim_list_groups(db: &Database, workspace_id: &str) -> DomainResult<Value> {
    ensure_scim_workspace(db, workspace_id).await?;
    let teams: Vec<(String, String)> = sqlx::query_as(
        r#"SELECT "id", "name" FROM "Team" WHERE "workspaceId" = $1 ORDER BY "name" ASC"#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut resources = Vec::with_capacity(teams.len());
    for (tid, _) in teams {
        resources.push(crate::scim::scim_get_group(db, workspace_id, &tid).await?);
    }
    Ok(json!({
        "schemas": ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
        "totalResults": resources.len(),
        "startIndex": 1,
        "itemsPerPage": resources.len(),
        "Resources": resources,
    }))
}

/// Generates SAML 2.0 Service Provider metadata XML (`GET /api/auth/saml/metadata`).
pub fn build_saml_sp_metadata(base_url: &str) -> String {
    let entity_id = std::env::var("SAML_SP_ENTITY_ID")
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{base_url}/api/auth/saml/metadata"));
    let acs_url = format!("{base_url}/api/auth/saml/acs");
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="{entity_id}">
  <SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</NameIDFormat>
    <AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="{acs_url}" index="1"/>
  </SPSSODescriptor>
</EntityDescriptor>
"#
    )
}
