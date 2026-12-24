use regex::Regex;
use serde_json::{Value, json};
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
/// 1. Verifies HMAC-SHA256 `X-Hub-Signature-256` against `GITHUB_WEBHOOK_SECRET` (when configured).
/// 2. Matches team by `githubRepo` (or team key in PR title/branch/body).
/// 3. Links the PR via `IssueLink` and auto-completes on merge when `githubMergeCompletes` is enabled.
pub async fn process_github_webhook(
    db: &Database,
    raw_body: &str,
    signature: Option<&str>,
    event_header: Option<&str>,
) -> DomainResult<Value> {
    if let Ok(secret) = std::env::var("GITHUB_WEBHOOK_SECRET")
        && !secret.is_empty()
    {
        let sig = signature.unwrap_or("");
        if !verify_webhook_signature(&secret, raw_body, sig) {
            return Err(DomainError::unauthorized(
                "Invalid GitHub webhook signature",
            ));
        }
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
    let mut linked = 0usize;
    let mut completed = 0usize;
    let now = now_ms();

    for (team_key, issue_num) in keys {
        let row: Option<(String, i64)> = sqlx::query_as(
            r#"
            SELECT i."id", t."githubMergeCompletes"
            FROM "Issue" i
            JOIN "Team" t ON t."id" = i."teamId"
            WHERE upper(COALESCE(t."key", '')) = ? AND i."number" = ?
            LIMIT 1
            "#,
        )
        .bind(&team_key)
        .bind(issue_num)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

        let Some((issue_id, merge_completes)) = row else {
            continue;
        };

        let mut tx = db.begin_write().await?;
        if !html_url.is_empty() {
            let exists: Option<(String,)> =
                sqlx::query_as(r#"SELECT "id" FROM "IssueLink" WHERE "issueId" = ? AND "url" = ?"#)
                    .bind(&issue_id)
                    .bind(html_url)
                    .fetch_optional(tx.conn())
                    .await
                    .ok()
                    .flatten();

            if exists.is_none() {
                let _ = sqlx::query(
                    r#"
                    INSERT INTO "IssueLink" ("id", "issueId", "kind", "url", "title", "createdAt")
                    VALUES (?, ?, 'github_pr', ?, ?, ?)
                    "#,
                )
                .bind(new_id())
                .bind(&issue_id)
                .bind(html_url)
                .bind(title)
                .bind(now)
                .execute(tx.conn())
                .await;
            }
            linked += 1;
        }

        if action == "closed" && merged && merge_completes != 0 {
            let _ = sqlx::query(
                r#"
                UPDATE "Issue"
                SET "status" = 'DONE', "completedAt" = COALESCE("completedAt", ?),
                    "revision" = "revision" + 1, "updatedAt" = ?
                WHERE "id" = ? AND "status" != 'DONE'
                "#,
            )
            .bind(now)
            .bind(now)
            .bind(&issue_id)
            .execute(tx.conn())
            .await;
            completed += 1;
        }
        tx.commit().await?;
    }

    Ok(json!({ "ok": true, "linked": linked, "completed": completed }))
}

/// Processes a GitLab Merge Request webhook (`X-Gitlab-Token` verified when configured).
pub async fn process_gitlab_webhook(
    db: &Database,
    raw_body: &str,
    token_header: Option<&str>,
) -> DomainResult<Value> {
    if let Ok(secret) = std::env::var("GITLAB_WEBHOOK_SECRET")
        && !secret.is_empty()
    {
        let supplied = token_header.unwrap_or("");
        if !constant_time_eq(secret.as_bytes(), supplied.as_bytes()) {
            return Err(DomainError::unauthorized("Invalid GitLab webhook token"));
        }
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
    let mut linked = 0usize;
    let now = now_ms();

    for (team_key, issue_num) in keys {
        let issue_id: Option<String> = sqlx::query_scalar(
            r#"
            SELECT i."id" FROM "Issue" i
            JOIN "Team" t ON t."id" = i."teamId"
            WHERE upper(COALESCE(t."key", '')) = ? AND i."number" = ?
            LIMIT 1
            "#,
        )
        .bind(&team_key)
        .bind(issue_num)
        .fetch_optional(db.reader())
        .await
        .ok()
        .flatten();

        if let Some(iid) = issue_id {
            let mut tx = db.begin_write().await?;
            if !url.is_empty() {
                let _ = sqlx::query(
                    r#"INSERT OR IGNORE INTO "IssueLink" ("id", "issueId", "kind", "url", "title", "createdAt") VALUES (?, ?, 'gitlab_mr', ?, ?, ?)"#,
                )
                .bind(new_id())
                .bind(&iid)
                .bind(url)
                .bind(title)
                .bind(now)
                .execute(tx.conn())
                .await;
                linked += 1;
            }
            if state == "merged" {
                let _ = sqlx::query(
                    r#"UPDATE "Issue" SET "status" = 'DONE', "completedAt" = COALESCE("completedAt", ?), "revision" = "revision" + 1, "updatedAt" = ? WHERE "id" = ?"#,
                )
                .bind(now)
                .bind(now)
                .bind(&iid)
                .execute(tx.conn())
                .await;
            }
            tx.commit().await?;
        }
    }

    Ok(json!({ "ok": true, "linked": linked }))
}

/// Public Ask form lookup (`GET /api/ask/{token}`) and submission (`POST /api/ask/{token}`).
pub async fn lookup_ask_link(db: &Database, raw_token: &str) -> DomainResult<Value> {
    let hash = sha256_hex(raw_token);
    let row: Option<(String, i64, String, String, String)> = sqlx::query_as(
        r#"
        SELECT a."teamId", a."enabled", a."heading", t."name", t."slug"
        FROM "AskLink" a
        JOIN "Team" t ON t."id" = a."teamId"
        WHERE a."tokenHash" = ?
        "#,
    )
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
    let info = lookup_ask_link(db, raw_token).await?;
    let team_id = info["teamId"].as_str().unwrap_or("");
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Err(DomainError::validation("Title is required"));
    }

    // Attribute to the team's first owner/admin as creator while preserving external requester
    let owner_id: Option<String> = sqlx::query_scalar(
        r#"SELECT "userId" FROM "Membership" WHERE "teamId" = ? ORDER BY CASE "role" WHEN 'OWNER' THEN 0 WHEN 'ADMIN' THEN 1 ELSE 2 END LIMIT 1"#,
    )
    .bind(team_id)
    .fetch_optional(db.reader())
    .await
    .ok()
    .flatten();

    let Some(creator_id) = owner_id else {
        return Err(DomainError::Internal("Team has no owner".to_string()));
    };

    let now = now_ms();
    let issue_id = new_id();
    let full_desc = match requester_email.filter(|e| !e.trim().is_empty()) {
        Some(em) => format!("{description}\n\n---\nSubmitted via Ask by: {}", em.trim()),
        None => description.to_string(),
    };

    let mut tx = db.begin_write().await?;
    let (next_num,): (i64,) = sqlx::query_as(
        r#"UPDATE "Team" SET "issueCounter" = "issueCounter" + 1, "updatedAt" = ? WHERE "id" = ? RETURNING "issueCounter""#,
    )
    .bind(now)
    .bind(team_id)
    .fetch_one(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(
        r#"
        INSERT INTO "Issue"
            ("id", "teamId", "number", "title", "description", "status", "priority", "estimate",
             "visibility", "order", "revision", "creatorId", "triageAt", "externalCreator",
             "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, 'BACKLOG', 'NONE', 'NONE', 'TEAM', 1000, 0, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&issue_id)
    .bind(team_id)
    .bind(next_num)
    .bind(clean_title)
    .bind(&full_desc)
    .bind(&creator_id)
    .bind(now)
    .bind(requester_email)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(json!({ "ok": true, "issueId": issue_id, "number": next_num }))
}

// --- SCIM 2.0 Users & Groups CRUD ---

pub async fn scim_create_user(db: &Database, body: &Value) -> DomainResult<Value> {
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
    let id = new_id();
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "User" ("id", "email", "name", "disabled", "externalId", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&email)
    .bind(&display_name)
    .bind(if active { 0 } else { 1 })
    .bind(external_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::conflict(format!("User already exists: {e}"), None))?;
    tx.commit().await?;

    Ok(json!({
        "schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"],
        "id": id,
        "userName": email,
        "displayName": display_name,
        "active": active,
        "meta": { "resourceType": "User", "created": ms_to_iso(now) }
    }))
}

pub async fn scim_patch_user(db: &Database, user_id: &str, body: &Value) -> DomainResult<Value> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    if let Some(active) = body.get("active").and_then(|v| v.as_bool()) {
        sqlx::query(r#"UPDATE "User" SET "disabled" = ?, "updatedAt" = ? WHERE "id" = ?"#)
            .bind(if active { 0 } else { 1 })
            .bind(now)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(ops) = body.get("Operations").and_then(|v| v.as_array()) {
        for op in ops {
            let path = op.get("path").and_then(|v| v.as_str()).unwrap_or("");
            if path.eq_ignore_ascii_case("active")
                && let Some(active) = op.get("value").and_then(|v| v.as_bool())
            {
                let _ = sqlx::query(
                    r#"UPDATE "User" SET "disabled" = ?, "updatedAt" = ? WHERE "id" = ?"#,
                )
                .bind(if active { 0 } else { 1 })
                .bind(now)
                .bind(user_id)
                .execute(tx.conn())
                .await;
            }
        }
    }
    tx.commit().await?;
    Ok(json!({ "schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"], "id": user_id }))
}

pub async fn scim_list_groups(db: &Database) -> DomainResult<Value> {
    let teams: Vec<(String, String)> =
        sqlx::query_as(r#"SELECT "id", "name" FROM "Team" ORDER BY "name" ASC"#)
            .fetch_all(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut resources = Vec::with_capacity(teams.len());
    for (tid, name) in teams {
        let members: Vec<(String, String)> = sqlx::query_as(
            r#"SELECT u."id", u."email" FROM "Membership" m JOIN "User" u ON u."id" = m."userId" WHERE m."teamId" = ?"#,
        )
        .bind(&tid)
        .fetch_all(db.reader())
        .await
        .unwrap_or_default();

        resources.push(json!({
            "schemas": ["urn:ietf:params:scim:schemas:core:2.0:Group"],
            "id": tid,
            "displayName": name,
            "members": members.into_iter().map(|(uid, email)| json!({ "value": uid, "display": email })).collect::<Vec<_>>(),
        }));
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
