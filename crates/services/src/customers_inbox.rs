use serde_json::{Value, json};
use verk_db::{
    Database, ProgressTarget, compute_notification_thread, revoke_linked_progress,
    should_clear_progress_link,
};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex,
};

use crate::events::DomainEventRecord;

// --- Customers & Customer Requests ---

pub async fn list_customers(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("customers:read")?;
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(String, String, String, String, i64, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "domain", "tier", "arr", "status", "createdAt", "updatedAt"
        FROM "Customer"
        WHERE "teamId" = $1 AND "archivedAt" IS NULL
        ORDER BY "arr" DESC, "name" ASC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, domain, tier, arr, status, created, updated)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "domain": domain,
                "tier": tier,
                "arr": arr,
                "status": status,
                "revision": updated,
                "createdAt": ms_to_iso(created),
                "updatedAt": ms_to_iso(updated),
            })
        })
        .collect())
}

pub async fn get_customer(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
) -> DomainResult<Value> {
    actor.principal.require_scope("customers:read")?;
    assert_role(actor.role, Role::Member)?;
    let row: Option<(
        String,
        String,
        String,
        String,
        i64,
        String,
        Option<i64>,
        Option<String>,
        Option<String>,
        String,
        String,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "domain", "tier", "arr", "status", "size", "logoUrl",
               "ownerId", "domains", "externalIds", "createdAt", "updatedAt"
        FROM "Customer"
        WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL
        "#,
    )
    .bind(customer_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((
        id,
        name,
        domain,
        tier,
        arr,
        status,
        size,
        logo_url,
        owner_id,
        domains,
        external_ids,
        created,
        updated,
    )) = row
    else {
        return Err(DomainError::not_found("Customer not found"));
    };

    Ok(json!({
        "id": id,
        "name": name,
        "domain": domain,
        "tier": tier,
        "arr": arr,
        "status": status,
        "size": size,
        "logoUrl": logo_url,
        "ownerId": owner_id,
        "domains": serde_json::from_str::<Value>(&domains).unwrap_or_else(|_| json!([])),
        "externalIds": serde_json::from_str::<Value>(&external_ids).unwrap_or_else(|_| json!([])),
        "revision": updated,
        "createdAt": ms_to_iso(created),
        "updatedAt": ms_to_iso(updated),
    }))
}

pub async fn update_customer(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
    patch: &Value,
    expected_revision: Option<i64>,
) -> DomainResult<Value> {
    actor.principal.require_scope("customers:write")?;
    assert_role(actor.role, Role::Member)?;
    let expected_revision = expected_revision.ok_or_else(|| {
        DomainError::validation("If-Match or revision is required when updating a customer")
    })?;
    let mut tx = db.begin_write().await?;
    let current: Option<(String, String, String, i64, String, i64)> = sqlx::query_as(
        r#"
        SELECT "name", "domain", "tier", "arr", "status", "updatedAt"
        FROM "Customer"
        WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL
        "#,
    )
    .bind(customer_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((
        current_name,
        current_domain,
        current_tier,
        current_arr,
        current_status,
        current_rev,
    )) = current
    else {
        return Err(DomainError::not_found("Customer not found"));
    };
    if expected_revision != current_rev {
        return Err(DomainError::conflict(
            "Customer changed since it was read",
            Some(current_rev),
        ));
    }

    let name = patch
        .get("name")
        .map(|value| {
            value
                .as_str()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(ToOwned::to_owned)
                .ok_or_else(|| DomainError::validation("Customer name must be a non-empty string"))
        })
        .transpose()?
        .unwrap_or(current_name);
    let domain = optional_string_patch(patch, "domain")?.unwrap_or(current_domain);
    let tier = optional_string_patch(patch, "tier")?.unwrap_or(current_tier);
    let status = optional_string_patch(patch, "status")?.unwrap_or(current_status);
    if status.trim().is_empty() {
        return Err(DomainError::validation("Customer status cannot be empty"));
    }
    let arr = match patch.get("arr") {
        None => current_arr,
        Some(value) => value.as_i64().filter(|value| *value >= 0).ok_or_else(|| {
            DomainError::validation("Customer ARR must be a non-negative integer")
        })?,
    };
    if !patch.as_object().is_some_and(|body| {
        ["name", "domain", "tier", "arr", "status"]
            .iter()
            .any(|key| body.contains_key(*key))
    }) {
        return Err(DomainError::validation(
            "No supported customer fields were provided",
        ));
    }
    let next_revision = now_ms().max(current_rev.saturating_add(1));
    let result = sqlx::query(
        r#"
        UPDATE "Customer"
        SET "name" = $1, "domain" = $2, "tier" = $3, "arr" = $4, "status" = $5, "updatedAt" = $6
        WHERE "id" = $7 AND "teamId" = $8 AND "archivedAt" IS NULL AND "updatedAt" = $9
        "#,
    )
    .bind(&name)
    .bind(&domain)
    .bind(&tier)
    .bind(arr)
    .bind(&status)
    .bind(next_revision)
    .bind(customer_id)
    .bind(&actor.team_id)
    .bind(current_rev)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::conflict(
            "Customer changed since it was read",
            Some(current_rev),
        ));
    }
    tx.commit().await?;

    Ok(json!({
        "id": customer_id,
        "name": name,
        "domain": domain,
        "tier": tier,
        "arr": arr,
        "status": status,
        "revision": next_revision,
        "updatedAt": ms_to_iso(next_revision),
    }))
}

fn optional_string_patch(patch: &Value, key: &str) -> DomainResult<Option<String>> {
    match patch.get(key) {
        None => Ok(None),
        Some(Value::String(value)) => Ok(Some(value.trim().to_string())),
        Some(_) => Err(DomainError::validation(format!("{key} must be a string"))),
    }
}

pub async fn create_customer(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    domain: Option<&str>,
    tier: Option<&str>,
    arr: Option<i64>,
) -> DomainResult<Value> {
    actor.principal.require_scope("customers:write")?;
    assert_role(actor.role, Role::Member)?;
    let clean = name.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Customer name is required"));
    }
    let id = new_id();
    let now = now_ms();
    let dom = domain.unwrap_or("").trim();
    let tr = tier.unwrap_or("").trim();
    let arr_val = arr.unwrap_or(0).max(0);

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Customer"
            ("id", "teamId", "name", "domain", "tier", "arr", "status", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(clean)
    .bind(dom)
    .bind(tr)
    .bind(arr_val)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": clean,
        "domain": dom,
        "tier": tr,
        "arr": arr_val,
        "status": "active",
        "revision": now,
        "createdAt": ms_to_iso(now),
        "updatedAt": ms_to_iso(now),
    }))
}

pub async fn archive_customer(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
) -> DomainResult<()> {
    actor.principal.require_scope("customers:write")?;
    assert_role(actor.role, Role::Admin)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"UPDATE "Customer" SET "archivedAt" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
    )
    .bind(now)
    .bind(now)
    .bind(customer_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::not_found("Customer not found"));
    }
    // Trigger 5: revoke shared customer progress links
    revoke_linked_progress(tx.conn(), ProgressTarget::Customer, customer_id).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn create_customer_request(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
    body: &str,
    issue_id: Option<&str>,
    project_id: Option<&str>,
) -> DomainResult<Value> {
    actor.principal.require_scope("customers:write")?;
    assert_role(actor.role, Role::Member)?;
    let clean_body = body.trim();
    if clean_body.is_empty() {
        return Err(DomainError::validation("Customer request body is required"));
    }
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;

    let customer_exists: Option<(i64,)> = sqlx::query_as(
        r#"SELECT 1::bigint FROM "Customer" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
    )
    .bind(customer_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if customer_exists.is_none() {
        return Err(DomainError::not_found("Customer not found"));
    }

    if let Some(issue_id) = issue_id {
        let issue_exists: Option<(i64,)> = sqlx::query_as(
            r#"SELECT 1::bigint FROM "Issue" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
        )
        .bind(issue_id)
        .bind(&actor.team_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if issue_exists.is_none() {
            return Err(DomainError::not_found("Linked issue not found"));
        }
    }

    if let Some(project_id) = project_id {
        let project_exists: Option<(i64,)> = sqlx::query_as(
            r#"SELECT 1::bigint FROM "Project" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
        )
        .bind(project_id)
        .bind(&actor.team_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if project_exists.is_none() {
            return Err(DomainError::not_found("Linked project not found"));
        }
    }

    // Serialize retries with the original insert, including unlinked requests.
    let previous:Option<(String,i64)>=sqlx::query_as(r#"SELECT id,revision FROM "CustomerRequest" WHERE "customerId"=$1 AND "creatorId"=$2 AND "issueId" IS NOT DISTINCT FROM $3 AND "projectId" IS NOT DISTINCT FROM $4 AND body=$5 AND "archivedAt" IS NULL AND status='OPEN' ORDER BY "createdAt" DESC LIMIT 1"#)
        .bind(customer_id).bind(&actor.principal.user_id).bind(issue_id).bind(project_id).bind(clean_body).fetch_optional(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    if let Some((id, revision)) = previous {
        tx.commit().await?;
        return Ok(
            serde_json::json!({"id":id,"customerId":customer_id,"issueId":issue_id,"projectId":project_id,"body":clean_body,"status":"OPEN","revision":revision,"deduplicated":true}),
        );
    }
    sqlx::query(
        r#"
        INSERT INTO "CustomerRequest"
            ("id", "customerId", "issueId", "projectId", "creatorId", "body", "priority", "status", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, 'NONE', 'OPEN', $7, $8)
        "#,
    )
    .bind(&id)
    .bind(customer_id)
    .bind(issue_id)
    .bind(project_id)
    .bind(&actor.principal.user_id)
    .bind(clean_body)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "customerId": customer_id,
        "issueId": issue_id,
        "projectId": project_id,
        "body": clean_body,
        "priority": "NONE",
        "status": "OPEN",
        "revision": 0,
        "createdAt": ms_to_iso(now),
        "updatedAt": ms_to_iso(now),
    }))
}

type CustomerRequestRow = (
    String,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    String,
    String,
    String,
    Option<i64>,
    i64,
    i64,
    i64,
);

fn customer_request_value(row: CustomerRequestRow) -> Value {
    let (
        id,
        customer_id,
        issue_id,
        detached_issue_id,
        project_id,
        contact_id,
        creator_id,
        body,
        priority,
        status,
        archived_at,
        revision,
        created_at,
        updated_at,
    ) = row;
    json!({
        "id": id,
        "customerId": customer_id,
        "issueId": issue_id,
        "detachedIssueId": detached_issue_id,
        "projectId": project_id,
        "contactId": contact_id,
        "creatorId": creator_id,
        "body": body,
        "priority": priority,
        "status": status,
        "archivedAt": archived_at.map(ms_to_iso),
        "revision": revision,
        "createdAt": ms_to_iso(created_at),
        "updatedAt": ms_to_iso(updated_at),
    })
}

pub async fn list_customer_requests(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
    include_archived: bool,
) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("customers:read")?;
    assert_role(actor.role, Role::Member)?;
    let customer_exists: Option<(i64,)> = sqlx::query_as(
        r#"SELECT 1::bigint FROM "Customer" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
    )
    .bind(customer_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if customer_exists.is_none() {
        return Err(DomainError::not_found("Customer not found"));
    }
    let sql = if include_archived {
        r#"
        SELECT r."id", r."customerId", r."issueId", r."detachedIssueId", r."projectId",
               r."contactId", r."creatorId", r."body", r."priority", r."status",
               r."archivedAt", r."revision", r."createdAt", r."updatedAt"
        FROM "CustomerRequest" r
        JOIN "Customer" c ON c."id" = r."customerId"
        WHERE r."customerId" = $1 AND c."teamId" = $2 AND c."archivedAt" IS NULL
        ORDER BY r."createdAt" DESC
        "#
    } else {
        r#"
        SELECT r."id", r."customerId", r."issueId", r."detachedIssueId", r."projectId",
               r."contactId", r."creatorId", r."body", r."priority", r."status",
               r."archivedAt", r."revision", r."createdAt", r."updatedAt"
        FROM "CustomerRequest" r
        JOIN "Customer" c ON c."id" = r."customerId"
        WHERE r."customerId" = $1 AND c."teamId" = $2 AND c."archivedAt" IS NULL
          AND r."archivedAt" IS NULL
        ORDER BY r."createdAt" DESC
        "#
    };
    let rows: Vec<CustomerRequestRow> = sqlx::query_as(sql)
        .bind(customer_id)
        .bind(&actor.team_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows.into_iter().map(customer_request_value).collect())
}

pub async fn get_customer_request(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
    request_id: &str,
) -> DomainResult<Value> {
    actor.principal.require_scope("customers:read")?;
    assert_role(actor.role, Role::Member)?;
    let row: Option<CustomerRequestRow> = sqlx::query_as(
        r#"
        SELECT r."id", r."customerId", r."issueId", r."detachedIssueId", r."projectId",
               r."contactId", r."creatorId", r."body", r."priority", r."status",
               r."archivedAt", r."revision", r."createdAt", r."updatedAt"
        FROM "CustomerRequest" r
        JOIN "Customer" c ON c."id" = r."customerId"
        WHERE r."id" = $1 AND r."customerId" = $2 AND c."teamId" = $3
          AND c."archivedAt" IS NULL
        "#,
    )
    .bind(request_id)
    .bind(customer_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some(row) = row else {
        return Err(DomainError::not_found("Customer request not found"));
    };
    let mut request = customer_request_value(row);
    request["updates"] =
        json!(list_customer_request_updates(db, actor, customer_id, request_id).await?);
    Ok(request)
}

pub async fn list_customer_request_updates(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
    request_id: &str,
) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("customers:read")?;
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(
        String,
        Option<String>,
        String,
        String,
        i64,
        Option<i64>,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT u."id", u."authorId", u."status", u."body", u."published",
               u."withdrawnAt", u."replacesId", u."createdAt"
        FROM "CustomerRequestUpdate" u
        JOIN "CustomerRequest" r ON r."id" = u."requestId"
        JOIN "Customer" c ON c."id" = r."customerId"
        WHERE u."requestId" = $1 AND r."customerId" = $2 AND c."teamId" = $3
        ORDER BY u."createdAt" ASC
        "#,
    )
    .bind(request_id)
    .bind(customer_id)
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if rows.is_empty() {
        let request_exists: Option<(i64,)> = sqlx::query_as(
            r#"
            SELECT 1::bigint
            FROM "CustomerRequest" r
            JOIN "Customer" c ON c."id" = r."customerId"
            WHERE r."id" = $1 AND r."customerId" = $2 AND c."teamId" = $3
            "#,
        )
        .bind(request_id)
        .bind(customer_id)
        .bind(&actor.team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if request_exists.is_none() {
            return Err(DomainError::not_found("Customer request not found"));
        }
    }
    Ok(rows
        .into_iter()
        .map(
            |(id, author_id, status, body, published, withdrawn_at, replaces_id, created_at)| {
                json!({
                    "id": id,
                    "authorId": author_id,
                    "status": status,
                    "body": body,
                    "published": published != 0,
                    "withdrawnAt": withdrawn_at.map(ms_to_iso),
                    "replacesId": replaces_id,
                    "createdAt": ms_to_iso(created_at),
                })
            },
        )
        .collect())
}

pub async fn update_customer_request(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
    request_id: &str,
    patch: &Value,
    expected_revision: Option<i64>,
) -> DomainResult<Value> {
    actor.principal.require_scope("customers:write")?;
    assert_role(actor.role, Role::Member)?;
    let expected_revision = expected_revision.ok_or_else(|| {
        DomainError::validation("If-Match or revision is required when updating a customer request")
    })?;
    let mut tx = db.begin_write().await?;
    let current: Option<(
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        String,
        String,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT r."body", r."status", r."issueId", r."detachedIssueId", r."projectId",
               r."contactId", r."priority", r."customerId", r."revision"
        FROM "CustomerRequest" r
        JOIN "Customer" c ON c."id" = r."customerId"
        WHERE r."id" = $1 AND r."customerId" = $2 AND c."teamId" = $3
          AND r."archivedAt" IS NULL AND c."archivedAt" IS NULL
        "#,
    )
    .bind(request_id)
    .bind(customer_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((
        current_body,
        current_status,
        old_issue_id,
        current_detached_issue_id,
        old_project_id,
        old_contact_id,
        current_priority,
        current_customer_id,
        current_revision,
    )) = current
    else {
        return Err(DomainError::not_found("Customer request not found"));
    };
    if expected_revision != current_revision {
        return Err(DomainError::conflict(
            "Customer request changed since it was read",
            Some(current_revision),
        ));
    }

    let body = optional_string_patch(patch, "body")?.unwrap_or(current_body);
    if body.is_empty() {
        return Err(DomainError::validation(
            "Customer request body cannot be empty",
        ));
    }
    let status = optional_string_patch(patch, "status")?.unwrap_or(current_status);
    if status.is_empty() {
        return Err(DomainError::validation(
            "Customer request status cannot be empty",
        ));
    }
    let priority = optional_string_patch(patch, "priority")?
        .map(|value| value.to_uppercase())
        .unwrap_or(current_priority);
    if !matches!(
        priority.as_str(),
        "NONE" | "URGENT" | "HIGH" | "MEDIUM" | "LOW"
    ) {
        return Err(DomainError::validation("Invalid customer request priority"));
    }
    let issue_id = nullable_id_patch(patch, "issueId")?.unwrap_or(old_issue_id.clone());
    let project_id = nullable_id_patch(patch, "projectId")?.unwrap_or(old_project_id.clone());
    let contact_id = nullable_id_patch(patch, "contactId")?.unwrap_or(old_contact_id);
    let update_body = optional_string_patch(patch, "updateBody")?;
    if update_body.as_deref().is_some_and(str::is_empty) {
        return Err(DomainError::validation(
            "Customer request update body cannot be empty",
        ));
    }
    let published = match patch.get("published") {
        None => false,
        Some(Value::Bool(value)) => *value,
        Some(_) => return Err(DomainError::validation("published must be a boolean")),
    };
    if published {
        let allowed:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "CustomerRequest" WHERE id=$1 AND "customerId"=$2 AND "updatesEnabled"=1 AND "shareDigest" IS NOT NULL AND ("shareExpiresAt" IS NULL OR "shareExpiresAt">$3) AND "archivedAt" IS NULL)"#)
            .bind(request_id).bind(customer_id).bind(now_ms()).fetch_one(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
        if !allowed || update_body.is_none() {
            return Err(DomainError::forbidden(
                "Updates need an active progress link and recipient permission",
            ));
        }
    }
    let has_request_patch = patch.as_object().is_some_and(|body| {
        [
            "body",
            "status",
            "priority",
            "issueId",
            "projectId",
            "contactId",
        ]
        .iter()
        .any(|key| body.contains_key(*key))
    });
    if !has_request_patch && update_body.is_none() {
        return Err(DomainError::validation(
            "No supported customer request fields were provided",
        ));
    }

    validate_request_links(
        tx.conn(),
        &actor.team_id,
        customer_id,
        issue_id.as_deref(),
        project_id.as_deref(),
        contact_id.as_deref(),
    )
    .await?;
    let detached_issue_id = if issue_id != old_issue_id {
        issue_id.is_none().then(|| old_issue_id.clone()).flatten()
    } else {
        current_detached_issue_id
    };
    let clear_share = should_clear_progress_link(
        old_issue_id.as_deref(),
        issue_id.as_deref(),
        old_project_id.as_deref(),
        project_id.as_deref(),
        &current_customer_id,
        customer_id,
        None,
        detached_issue_id.as_deref(),
    );
    let now = now_ms();
    let result = sqlx::query(
        r#"
        UPDATE "CustomerRequest"
        SET "body" = $1, "status" = $2, "priority" = $3, "issueId" = $4,
            "detachedIssueId" = $5, "projectId" = $6, "contactId" = $7,
            "shareDigest" = CASE WHEN $8 THEN NULL ELSE "shareDigest" END,
            "shareExpiresAt" = CASE WHEN $9 THEN NULL ELSE "shareExpiresAt" END,
            "revision" = "revision" + 1, "updatedAt" = $10
        WHERE "id" = $11 AND "customerId" = $12 AND "revision" = $13 AND "archivedAt" IS NULL
          AND EXISTS (SELECT 1 FROM "Customer" c WHERE c."id" = "CustomerRequest"."customerId" AND c."teamId" = $14 AND c."archivedAt" IS NULL)
        "#,
    )
    .bind(&body)
    .bind(&status)
    .bind(&priority)
    .bind(&issue_id)
    .bind(&detached_issue_id)
    .bind(&project_id)
    .bind(&contact_id)
    .bind(clear_share)
    .bind(clear_share)
    .bind(now)
    .bind(request_id)
    .bind(customer_id)
    .bind(current_revision)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::conflict(
            "Customer request changed since it was read",
            Some(current_revision),
        ));
    }
    if let Some(update_body) = update_body {
        sqlx::query(
            r#"
            INSERT INTO "CustomerRequestUpdate"
                ("id", "requestId", "authorId", "status", "body", "published", "createdAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            "#,
        )
        .bind(new_id())
        .bind(request_id)
        .bind(&actor.principal.user_id)
        .bind(&status)
        .bind(update_body)
        .bind(i64::from(published))
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    get_customer_request(db, actor, customer_id, request_id).await
}

pub async fn archive_customer_request(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
    request_id: &str,
    expected_revision: Option<i64>,
) -> DomainResult<Value> {
    actor.principal.require_scope("customers:write")?;
    assert_role(actor.role, Role::Member)?;
    let expected_revision = expected_revision.ok_or_else(|| {
        DomainError::validation(
            "If-Match or revision is required when archiving a customer request",
        )
    })?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"
        UPDATE "CustomerRequest"
        SET "archivedAt" = $1, "shareDigest" = NULL, "shareExpiresAt" = NULL,
            "revision" = "revision" + 1, "updatedAt" = $2
        WHERE "id" = $3 AND "customerId" = $4 AND "revision" = $5 AND "archivedAt" IS NULL
          AND EXISTS (SELECT 1 FROM "Customer" c WHERE c."id" = "CustomerRequest"."customerId" AND c."teamId" = $6 AND c."archivedAt" IS NULL)
        "#,
    )
    .bind(now)
    .bind(now)
    .bind(request_id)
    .bind(customer_id)
    .bind(expected_revision)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        let current: Option<(i64,)> = sqlx::query_as(
            r#"
            SELECT r."revision"
            FROM "CustomerRequest" r
            JOIN "Customer" c ON c."id" = r."customerId"
            WHERE r."id" = $1 AND r."customerId" = $2 AND c."teamId" = $3 AND r."archivedAt" IS NULL
            "#,
        )
        .bind(request_id)
        .bind(customer_id)
        .bind(&actor.team_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        return match current {
            Some((revision,)) => Err(DomainError::conflict(
                "Customer request changed since it was read",
                Some(revision),
            )),
            None => Err(DomainError::not_found("Customer request not found")),
        };
    }
    tx.commit().await?;
    Ok(json!({
        "id": request_id,
        "archivedAt": ms_to_iso(now),
        "revision": expected_revision + 1,
    }))
}

fn nullable_id_patch(patch: &Value, key: &str) -> DomainResult<Option<Option<String>>> {
    match patch.get(key) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(value)) if !value.trim().is_empty() => {
            Ok(Some(Some(value.trim().to_string())))
        }
        Some(_) => Err(DomainError::validation(format!(
            "{key} must be a non-empty string or null"
        ))),
    }
}

async fn validate_request_links(
    conn: &mut sqlx::PgConnection,
    team_id: &str,
    customer_id: &str,
    issue_id: Option<&str>,
    project_id: Option<&str>,
    contact_id: Option<&str>,
) -> DomainResult<()> {
    if let Some(issue_id) = issue_id {
        let exists: Option<(i64,)> = sqlx::query_as(
            r#"SELECT 1::bigint FROM "Issue" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
        )
        .bind(issue_id)
        .bind(team_id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if exists.is_none() {
            return Err(DomainError::not_found("Linked issue not found"));
        }
    }
    if let Some(project_id) = project_id {
        let exists: Option<(i64,)> = sqlx::query_as(
            r#"SELECT 1::bigint FROM "Project" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
        )
        .bind(project_id)
        .bind(team_id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if exists.is_none() {
            return Err(DomainError::not_found("Linked project not found"));
        }
    }
    if let Some(contact_id) = contact_id {
        let exists: Option<(i64,)> = sqlx::query_as(
            r#"
            SELECT 1::bigint
            FROM "CustomerContact" cc
            JOIN "Customer" c ON c."id" = cc."customerId"
            WHERE cc."id" = $1 AND cc."customerId" = $2 AND c."teamId" = $3 AND c."archivedAt" IS NULL
            "#,
        )
        .bind(contact_id)
        .bind(customer_id)
        .bind(team_id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if exists.is_none() {
            return Err(DomainError::not_found("Customer contact not found"));
        }
    }
    Ok(())
}

pub async fn share_customer_request_progress(
    db: &Database,
    actor: &TeamActor,
    request_id: &str,
    expires_in_days: Option<i64>,
) -> DomainResult<Value> {
    actor.principal.require_scope("customers:write")?;
    assert_role(actor.role, Role::Member)?;
    if expires_in_days.is_some_and(|days| days <= 0) {
        return Err(DomainError::validation(
            "Progress share duration must be positive",
        ));
    }
    let token = random_token(24);
    let digest = sha256_hex(&token);
    let now = now_ms();
    let expires = expires_in_days
        .map(|days| {
            days.checked_mul(86_400_000)
                .and_then(|duration| now.checked_add(duration))
                .ok_or_else(|| DomainError::validation("Progress share duration is too large"))
        })
        .transpose()?;
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"
        UPDATE "CustomerRequest"
        SET "shareDigest" = $1, "shareExpiresAt" = $2, "revision" = "revision" + 1, "updatedAt" = $3
        WHERE "id" = $4 AND "archivedAt" IS NULL
          AND EXISTS (
              SELECT 1
              FROM "Customer" c
              WHERE c."id" = "CustomerRequest"."customerId"
                AND c."teamId" = $5
                AND c."archivedAt" IS NULL
          )
          AND (
              "issueId" IS NULL OR EXISTS (
                  SELECT 1
                  FROM "Issue" i
                  WHERE i."id" = "CustomerRequest"."issueId"
                    AND i."teamId" = $6
                    AND i."archivedAt" IS NULL AND i.visibility='TEAM'
              )
          )
          AND (
              "projectId" IS NULL OR EXISTS (
                  SELECT 1
                  FROM "Project" p
                  WHERE p."id" = "CustomerRequest"."projectId"
                    AND p."teamId" = $7
                    AND p."archivedAt" IS NULL
              )
          )
        "#,
    )
    .bind(&digest)
    .bind(expires)
    .bind(now)
    .bind(request_id)
    .bind(&actor.team_id)
    .bind(&actor.team_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::not_found("Customer request not found"));
    }
    tx.commit().await?;

    Ok(serde_json::json!({
        "requestId": request_id,
        "token": token,
        "expiresAt": expires.map(ms_to_iso),
    }))
}

// --- Public Ask Links ---

pub async fn rotate_ask_link(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    actor.principal.require_scope("customers:write")?;
    assert_role(actor.role, Role::Admin)?;
    let token = random_token(20);
    let hash = sha256_hex(&token);
    let prefix = token.chars().take(8).collect::<String>();
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "AskLink" ("teamId", "tokenHash", "prefix", "enabled", "heading", "createdAt", "rotatedAt")
        VALUES ($1, $2, $3, 1, '', $4, $5)
        ON CONFLICT ("teamId") DO UPDATE SET
            "tokenHash" = excluded."tokenHash",
            "prefix" = excluded."prefix",
            "enabled" = 1, "rotatedAt" = excluded."rotatedAt"
        "#,
    )
    .bind(&actor.team_id)
    .bind(&hash)
    .bind(&prefix)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "ask.link_rotated",
        "AskLink",
        &actor.team_id,
        "Rotated public request link",
    )
    .await?;
    tx.commit().await?;

    Ok(serde_json::json!({ "token": token, "prefix": prefix, "enabled": true }))
}

// --- Inbox Notifications (Trigger 4: threadKey + surfacedAt) ---

pub async fn create_notification(
    db: &Database,
    user_id: &str,
    team_id: &str,
    issue_id: Option<&str>,
    notif_type: &str,
    title: &str,
    body: &str,
) -> DomainResult<String> {
    let mut tx = db.begin_write().await?;
    let id = create_notification_tx(&mut tx, user_id, team_id, issue_id, notif_type, title, body)
        .await?;
    tx.commit().await?;
    Ok(id)
}

pub(crate) async fn create_notification_tx(
    tx: &mut verk_db::WriteTx,
    user_id: &str,
    team_id: &str,
    issue_id: Option<&str>,
    notif_type: &str,
    title: &str,
    body: &str,
) -> DomainResult<String> {
    let id = new_id();
    let now = now_ms();
    let (thread_key, surfaced_at) =
        compute_notification_thread(&id, issue_id, now, None, None, None);

    sqlx::query(
        r#"
        INSERT INTO "Notification"
            ("id", "userId", "teamId", "issueId", "type", "title", "body",
             "threadKey", "surfacedAt", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        "#,
    )
    .bind(&id)
    .bind(user_id)
    .bind(team_id)
    .bind(issue_id)
    .bind(notif_type)
    .bind(title)
    .bind(body)
    .bind(&thread_key)
    .bind(surfaced_at)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    crate::delivery::queue_inbox_tx(tx, user_id, team_id, &id, now).await?;
    Ok(id)
}

pub async fn list_inbox(
    db: &Database,
    actor: &TeamActor,
    include_archived: bool,
) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("notifications:read")?;
    // Apply current membership and issue restrictions before paging the inbox.
    let sql = r#"
        SELECT n.id,n."issueId",n.type,n.title,n.body,n."threadKey",
               n."readAt",n."snoozedUntil",n."archivedAt",n."surfacedAt",n."createdAt",(SELECT d.id FROM "DashboardDigest" g JOIN "Dashboard" d ON d.id=g."dashboardId" WHERE g."notificationId"=n.id AND g."userId"=n."userId" AND d."teamId"=n."teamId" AND (d.shared=1 OR d."ownerId"=n."userId"))
        FROM "Notification" n
        JOIN "Membership" m ON m."userId"=n."userId" AND m."teamId"=n."teamId"
        JOIN "User" u ON u.id=m."userId" AND u.disabled=0
        LEFT JOIN "Issue" i ON i.id=n."issueId" AND i."teamId"=n."teamId"
        WHERE n."userId"=$1 AND n."teamId"=$2 AND ($3 OR n."archivedAt" IS NULL)
        AND (n."issueId" IS NULL OR (
            i.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL) AND
            (i.visibility<>'RESTRICTED' OR m.role IN ('OWNER','ADMIN') OR n."userId" IN (i."creatorId",i."assigneeId"))
            AND (m.role<>'GUEST' OR jsonb_array_length(m."guestProjectIds"::jsonb)=0
                 OR i."projectId" IN (SELECT value FROM jsonb_array_elements_text(m."guestProjectIds"::jsonb) AS elements(value)))
        ))
        ORDER BY n."surfacedAt" DESC,n.id DESC
        LIMIT 100
    "#;

    let rows: Vec<(
        String,
        Option<String>,
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
        Option<String>,
    )> = sqlx::query_as(sql)
        .bind(&actor.principal.user_id)
        .bind(&actor.team_id)
        .bind(include_archived)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(
                id,
                issue_id,
                ntype,
                title,
                body,
                thread_key,
                read_at,
                snoozed,
                archived,
                surfaced,
                created,
                dashboard,
            )| {
                serde_json::json!({
                    "id": id,
                    "issueId": issue_id,"dashboardId":dashboard,
                    "type": ntype,
                    "title": title,
                    "body": body,
                    "threadKey": thread_key,
                    "readAt": read_at.map(ms_to_iso),
                    "snoozedUntil": snoozed.map(ms_to_iso),
                    "archivedAt": archived.map(ms_to_iso),
                    "surfacedAt": ms_to_iso(surfaced),
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect())
}

/// Desktop notifications contain only opaque references. Re-read this feed on
/// activation so an old notification cannot reveal a revoked or snoozed issue.
pub async fn desktop_notifications(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let now = now_ms();
    let preferences = get_notification_preferences(db, actor).await?;
    let mut muted = value_string_list(&preferences, "mutedTypes");
    muted.extend(value_string_list(&preferences, "browserMuted"));
    let entries = list_inbox(db, actor, false)
        .await?
        .into_iter()
        .filter_map(|item| {
            let kind = item["type"].as_str()?;
            let surfaced = item["surfacedAt"]
                .as_str()
                .and_then(verk_domain::parse_iso_to_ms)?;
            let snoozed = item["snoozedUntil"]
                .as_str()
                .and_then(verk_domain::parse_iso_to_ms)
                .unwrap_or(0);
            if !item["readAt"].is_null()
                || snoozed > now
                || surfaced > now
                || muted
                    .iter()
                    .any(|t| t.eq_ignore_ascii_case(kind) || t == "*")
            {
                return None;
            }
            Some(json!({"id":item["id"],"issueId":item["issueId"],"at":surfaced.max(snoozed)}))
        })
        .collect::<Vec<_>>();
    Ok(
        json!({"userId":actor.principal.user_id,"slug":actor.team_slug,"notifications":entries,"now":now}),
    )
}

pub async fn mark_notification(
    db: &Database,
    actor: &TeamActor,
    notification_id: &str,
    read: Option<bool>,
    archive: Option<bool>,
) -> DomainResult<()> {
    update_notification(db, actor, notification_id, read, archive, None).await?;
    Ok(())
}

pub async fn update_notification(
    db: &Database,
    actor: &TeamActor,
    notification_id: &str,
    read: Option<bool>,
    archive: Option<bool>,
    snoozed_until: Option<Option<i64>>,
) -> DomainResult<Value> {
    actor.principal.require_scope("notifications:write")?;
    if read.is_none() && archive.is_none() && snoozed_until.is_none() {
        return Err(DomainError::validation(
            "No supported notification fields were provided",
        ));
    }
    let now = now_ms();
    if snoozed_until.flatten().is_some_and(|until| until <= now) {
        return Err(DomainError::validation(
            "snoozedUntil must be in the future or null",
        ));
    }
    let mut tx = db.begin_write().await?;
    let current: Option<(
        Option<String>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "issueId", "readAt", "archivedAt", "snoozedUntil", "unsnoozedAt",
               "surfacedAt", "createdAt"
        FROM "Notification"
        WHERE "id" = $1 AND "userId" = $2 AND "teamId" = $3
        "#,
    )
    .bind(notification_id)
    .bind(&actor.principal.user_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((
        issue_id,
        current_read,
        current_archive,
        current_snoozed,
        old_unsnoozed,
        current_surfaced,
        created_at,
    )) = current
    else {
        return Err(DomainError::not_found("Notification not found"));
    };
    let read_at = read
        .map(|value| value.then_some(now))
        .unwrap_or(current_read);
    let archived_at = archive
        .map(|value| value.then_some(now))
        .unwrap_or(current_archive);
    let next_snoozed = snoozed_until.unwrap_or(current_snoozed);
    let unsnoozed_at = match snoozed_until {
        Some(Some(_)) => None,
        Some(None) => Some(now),
        None => old_unsnoozed,
    };
    let (thread_key, surfaced_at) = compute_notification_thread(
        notification_id,
        issue_id.as_deref(),
        created_at,
        old_unsnoozed,
        unsnoozed_at,
        Some(current_surfaced),
    );
    let result = sqlx::query(
        r#"
        UPDATE "Notification"
        SET "readAt" = $1, "archivedAt" = $2, "snoozedUntil" = $3, "unsnoozedAt" = $4,
            "threadKey" = $5, "surfacedAt" = $6, "updatedAt" = $7
        WHERE "id" = $8 AND "userId" = $9 AND "teamId" = $10
        "#,
    )
    .bind(read_at)
    .bind(archived_at)
    .bind(next_snoozed)
    .bind(unsnoozed_at)
    .bind(thread_key)
    .bind(surfaced_at)
    .bind(now)
    .bind(notification_id)
    .bind(&actor.principal.user_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::not_found("Notification not found"));
    }
    tx.commit().await?;

    Ok(json!({
        "id": notification_id,
        "readAt": read_at.map(ms_to_iso),
        "archivedAt": archived_at.map(ms_to_iso),
        "snoozedUntil": next_snoozed.map(ms_to_iso),
        "surfacedAt": ms_to_iso(surfaced_at),
    }))
}

pub async fn mark_all_notifications(
    db: &Database,
    actor: &TeamActor,
    read: Option<bool>,
    archive: Option<bool>,
    snoozed_until: Option<Option<i64>>,
) -> DomainResult<u64> {
    actor.principal.require_scope("notifications:write")?;
    if read.is_none() && archive.is_none() && snoozed_until.is_none() {
        return Err(DomainError::validation(
            "No supported notification fields were provided",
        ));
    }
    let now = now_ms();
    if snoozed_until.flatten().is_some_and(|until| until <= now) {
        return Err(DomainError::validation(
            "snoozedUntil must be in the future or null",
        ));
    }
    let read_at = read.map(|value| value.then_some(now));
    let archived_at = archive.map(|value| value.then_some(now));
    let snooze_set = snoozed_until.is_some();
    let snoozed_at = snoozed_until.flatten();
    let unsnoozing = matches!(snoozed_until, Some(None));
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"
        UPDATE "Notification"
        SET "readAt" = CASE WHEN $1 THEN $2 ELSE "readAt" END,
            "archivedAt" = CASE WHEN $3 THEN $4 ELSE "archivedAt" END,
            "snoozedUntil" = CASE WHEN $5 THEN $6 ELSE "snoozedUntil" END,
            "unsnoozedAt" = CASE WHEN $7 THEN $8 WHEN $9 THEN NULL ELSE "unsnoozedAt" END,
            "surfacedAt" = CASE WHEN $10 THEN $11 ELSE "surfacedAt" END,
            "updatedAt" = $12
        WHERE "userId" = $13 AND "teamId" = $14
          AND ("archivedAt" IS NULL OR $15)
          AND (CASE WHEN $16 THEN "snoozedUntil" IS NOT NULL AND "snoozedUntil">$17
               ELSE "snoozedUntil" IS NULL OR "snoozedUntil"<=$18 END)
        "#,
    )
    .bind(read.is_some())
    .bind(read_at.flatten())
    .bind(archive.is_some())
    .bind(archived_at.flatten())
    .bind(snooze_set)
    .bind(snoozed_at)
    .bind(unsnoozing)
    .bind(now)
    .bind(snoozed_at.is_some())
    .bind(unsnoozing)
    .bind(unsnoozing)
    .bind(now)
    .bind(now)
    .bind(&actor.principal.user_id)
    .bind(&actor.team_id)
    .bind(archive == Some(false))
    .bind(unsnoozing)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(result.rows_affected())
}

pub async fn get_notification_preferences(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    actor.principal.require_scope("notifications:read")?;
    let mut conn = db
        .reader()
        .acquire()
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    read_preferences(&mut conn, actor).await
}

async fn read_preferences(conn: &mut sqlx::PgConnection, actor: &TeamActor) -> DomainResult<Value> {
    let row: Option<(String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "mutedTypes", "emailMuted", "browserMuted", "emailMode", "updatedAt"
        FROM "NotificationPreference"
        WHERE "userId" = $1
        "#,
    )
    .bind(&actor.principal.user_id)
    .fetch_optional(conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((muted, email, browser, mode, updated)) = row else {
        return Ok(json!({
            "mutedTypes": [],
            "emailMuted": [],
            "browserMuted": [], "emailMode":"off",
            "updatedAt": null,
        }));
    };
    Ok(json!({
        "mutedTypes": parse_string_list(&muted),
        "emailMuted": parse_string_list(&email),
        "browserMuted": parse_string_list(&browser), "emailMode":mode,
        "updatedAt": ms_to_iso(updated),
    }))
}

pub async fn save_notification_preferences(
    db: &Database,
    actor: &TeamActor,
    muted_types: Option<Vec<String>>,
    email_muted: Option<Vec<String>>,
    browser_muted: Option<Vec<String>>,
    email_mode: Option<&str>,
) -> DomainResult<Value> {
    actor.principal.require_scope("notifications:write")?;
    if muted_types.is_none()
        && email_muted.is_none()
        && browser_muted.is_none()
        && email_mode.is_none()
    {
        return Err(DomainError::validation(
            "No notification preference fields were provided",
        ));
    }
    let mut tx = db.begin_write().await?;
    let current = read_preferences(tx.conn(), actor).await?;
    let mode = email_mode
        .or_else(|| current["emailMode"].as_str())
        .unwrap_or("off");
    if !matches!(mode, "off" | "immediate" | "daily") {
        return Err(DomainError::validation("Unknown inbox delivery mode"));
    }
    if mode != "off" && email_mode.is_some() && actor.principal.via != verk_domain::AuthVia::Session
    {
        return Err(DomainError::forbidden("Sign in to enable mail delivery"));
    }
    let muted = normalize_string_list(
        muted_types.unwrap_or_else(|| value_string_list(&current, "mutedTypes")),
    );
    let email = normalize_string_list(
        email_muted.unwrap_or_else(|| value_string_list(&current, "emailMuted")),
    );
    let browser = normalize_string_list(
        browser_muted.unwrap_or_else(|| value_string_list(&current, "browserMuted")),
    );
    let muted_json =
        serde_json::to_string(&muted).map_err(|e| DomainError::Internal(e.to_string()))?;
    let email_json =
        serde_json::to_string(&email).map_err(|e| DomainError::Internal(e.to_string()))?;
    let browser_json =
        serde_json::to_string(&browser).map_err(|e| DomainError::Internal(e.to_string()))?;
    let now = now_ms();
    sqlx::query(
        r#"
        INSERT INTO "NotificationPreference"
            ("userId", "mutedTypes", "emailMuted", "browserMuted", "emailMode", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT ("userId") DO UPDATE SET
            "mutedTypes" = excluded."mutedTypes",
            "emailMuted" = excluded."emailMuted",
            "browserMuted" = excluded."browserMuted",
            "emailMode"=excluded."emailMode",
            "updatedAt" = excluded."updatedAt"
        "#,
    )
    .bind(&actor.principal.user_id)
    .bind(muted_json)
    .bind(email_json)
    .bind(browser_json)
    .bind(mode)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({
        "mutedTypes": muted,
        "emailMuted": email,
        "browserMuted": browser, "emailMode":mode,
        "updatedAt": ms_to_iso(now),
    }))
}

fn parse_string_list(raw: &str) -> Vec<String> {
    serde_json::from_str(raw).unwrap_or_default()
}

fn value_string_list(value: &Value, key: &str) -> Vec<String> {
    value[key]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(ToOwned::to_owned)
        .collect()
}

fn normalize_string_list(values: Vec<String>) -> Vec<String> {
    let mut values = values
        .into_iter()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();
    values.sort();
    values.dedup();
    values
}

pub async fn handle_notification_event(
    db: &Database,
    event: &DomainEventRecord,
) -> DomainResult<()> {
    match event.event_type.as_str() {
        "issue.created" | "issue.updated" => {
            if let Some(assignee) = event.payload.get("assigneeId").and_then(|v| v.as_str())
                && event.actor_id.as_deref() != Some(assignee)
            {
                let title = event
                    .payload
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Issue");
                create_notification(
                    db,
                    assignee,
                    &event.team_id,
                    event.resource_id.as_deref(),
                    "ASSIGNED",
                    &format!("Assigned: {title}"),
                    "",
                )
                .await?;
            }
        }
        "comment.created" => {
            if let Some(issue_id) = event.payload.get("issueId").and_then(|v| v.as_str()) {
                let subs: Vec<(String,)> = sqlx::query_as(
                    r#"SELECT "userId" FROM "IssueSubscription" WHERE "issueId" = $1"#,
                )
                .bind(issue_id)
                .fetch_all(db.reader())
                .await
                .unwrap_or_default();
                let title = event
                    .payload
                    .get("issueTitle")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Issue");
                let body = event
                    .payload
                    .get("body")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                for (uid,) in subs {
                    if event.actor_id.as_deref() == Some(uid.as_str()) {
                        continue;
                    }
                    let _ = create_notification(
                        db,
                        &uid,
                        &event.team_id,
                        Some(issue_id),
                        "COMMENTED",
                        &format!("New comment on {title}"),
                        &body.chars().take(200).collect::<String>(),
                    )
                    .await;
                }
            }
        }
        _ => {}
    }
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandFilter {
    status: Option<String>,
    priority: Option<String>,
    tier: Option<String>,
    project_id: Option<String>,
}
pub async fn demand(db: &Database, actor: &TeamActor, query: DemandFilter) -> DomainResult<Value> {
    actor.principal.require_scope("customers:read")?;
    assert_role(actor.role, Role::Member)?;
    let rows:Vec<(String,String,String,i64,i64)>=sqlx::query_as(r#"SELECT c.id,c.name,c.tier,c.arr,COUNT(DISTINCT r.id)
     FROM "Customer" c JOIN "CustomerRequest" r ON r."customerId"=c.id LEFT JOIN "Issue" i ON i.id=r."issueId" AND i."teamId"=c."teamId"
     WHERE c."teamId"=$1 AND c."archivedAt" IS NULL AND r."archivedAt" IS NULL AND ($2::text IS NULL OR r.status=$2)
     AND ($3::text IS NULL OR r.priority=$3) AND ($4::text IS NULL OR c.tier=$4) AND ($5::text IS NULL OR r."projectId"=$5)
     AND (r."issueId" IS NULL OR (i.id IS NOT NULL AND ($6 OR i.visibility='TEAM' OR i."assigneeId"=$7 OR i."creatorId"=$7)
         AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)))
     GROUP BY c.id ORDER BY COUNT(DISTINCT r.id) DESC,c.arr DESC,c.id"#)
        .bind(&actor.team_id).bind(query.status).bind(query.priority).bind(query.tier).bind(query.project_id)
        .bind(actor.role.satisfies(Role::Admin)).bind(&actor.principal.user_id).fetch_all(db.reader()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    let arr = rows.iter().map(|r| i128::from(r.3)).sum::<i128>();
    let requests = rows.iter().map(|r| r.4).sum::<i64>();
    let arr = i64::try_from(arr)
        .map_err(|_| DomainError::validation("Customer revenue exceeds the report range"))?;
    Ok(
        serde_json::json!({"arr":arr,"requests":requests,"customers":rows.len(),"rows":rows.into_iter().map(|(id,name,tier,arr,count)|serde_json::json!({"id":id,"name":name,"tier":tier,"arr":arr,"requests":count})).collect::<Vec<_>>()}),
    )
}
