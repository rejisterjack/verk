use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms, sha256_hex,
};

pub async fn list_document_revisions(db: &Database, document_id: &str) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, i64, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "revisionNumber", "title", "kind", "changeSource", "createdAt"
        FROM "DocumentRevision"
        WHERE "documentId" = ?
        ORDER BY "revisionNumber" DESC
        LIMIT 100
        "#,
    )
    .bind(document_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, num, title, kind, source, created)| {
            json!({
                "id": id,
                "revisionNumber": num,
                "title": title,
                "kind": kind,
                "changeSource": source,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn restore_document_revision(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
    revision_id: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let rev: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "title", "body" FROM "DocumentRevision" WHERE "id" = ? AND "documentId" = ?"#,
    )
    .bind(revision_id)
    .bind(document_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((title, body)) = rev else {
        return Err(DomainError::not_found("Document revision not found"));
    };

    crate::knowledge::update_document(
        db,
        actor,
        document_id,
        Some(&title),
        Some(&body),
        None,
        None,
    )
    .await
}

pub async fn request_document_review(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
    reviewer_ids: Vec<String>,
    note: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let rev_id: Option<(Option<String>,)> =
        sqlx::query_as(r#"SELECT "currentRevisionId" FROM "Document" WHERE "id" = ?"#)
            .bind(document_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((Some(current_rev_id),)) = rev_id else {
        return Err(DomainError::validation(
            "Document has no revision to review",
        ));
    };

    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "DocumentReview"
            ("id", "documentId", "revisionId", "status", "requestedById", "reviewerIds", "note", "createdAt")
        VALUES (?, ?, ?, 'PENDING', ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(document_id)
    .bind(&current_rev_id)
    .bind(&actor.principal.user_id)
    .bind(serde_json::to_string(&reviewer_ids).unwrap_or_else(|_| "[]".to_string()))
    .bind(note)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let _ = sqlx::query(
        r#"UPDATE "Document" SET "lifecycle" = 'IN_REVIEW', "updatedAt" = ? WHERE "id" = ?"#,
    )
    .bind(now)
    .bind(document_id)
    .execute(tx.conn())
    .await;

    tx.commit().await?;
    Ok(json!({ "id": id, "status": "PENDING", "revisionId": current_rev_id }))
}

pub async fn decide_document_review(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
    review_id: &str,
    decision: &str,
    note: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let status = match decision.to_uppercase().as_str() {
        "APPROVED" | "APPROVE" => "APPROVED",
        "REJECTED" | "REJECT" => "REJECTED",
        _ => {
            return Err(DomainError::validation(
                "Decision must be APPROVED or REJECTED",
            ));
        }
    };
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let rev_row: Option<(String,)> = sqlx::query_as(
        r#"SELECT "revisionId" FROM "DocumentReview" WHERE "id" = ? AND "documentId" = ?"#,
    )
    .bind(review_id)
    .bind(document_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((rev_id,)) = rev_row else {
        return Err(DomainError::not_found("Review not found"));
    };

    sqlx::query(
        r#"UPDATE "DocumentReview" SET "status" = ?, "decidedById" = ?, "decidedAt" = ?, "note" = COALESCE(?, "note") WHERE "id" = ?"#,
    )
    .bind(status)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(note)
    .bind(review_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if status == "APPROVED" {
        let _ = sqlx::query(
            r#"UPDATE "Document" SET "lifecycle" = 'APPROVED', "approvedRevisionId" = ?, "updatedAt" = ? WHERE "id" = ?"#,
        )
        .bind(&rev_id)
        .bind(now)
        .bind(document_id)
        .execute(tx.conn())
        .await;
    }
    tx.commit().await?;
    Ok(json!({ "id": review_id, "status": status }))
}

/// Resolves a public knowledge share link token (`GET /api/share/{token}`).
pub async fn resolve_public_share_link(db: &Database, raw_token: &str) -> DomainResult<Value> {
    let hash = sha256_hex(raw_token);
    let now = now_ms();
    let row: Option<(String, Option<i64>, Option<i64>, String, String, String)> = sqlx::query_as(
        r#"
        SELECT l."id", l."expiresAt", l."revokedAt", d."id", d."title", d."body"
        FROM "DocumentShareLink" l
        JOIN "Document" d ON d."id" = l."documentId"
        WHERE l."tokenHash" = ? AND d."archivedAt" IS NULL
        "#,
    )
    .bind(&hash)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((link_id, expires_at, revoked_at, doc_id, title, body)) = row else {
        return Err(DomainError::not_found("Share link not found"));
    };
    if revoked_at.is_some() || expires_at.is_some_and(|e| e <= now) {
        return Err(DomainError::forbidden(
            "Share link has expired or been revoked",
        ));
    }

    if let Ok(mut tx) = db.begin_write().await {
        let _ = sqlx::query(
            r#"UPDATE "DocumentShareLink" SET "accessCount" = "accessCount" + 1, "lastAccessAt" = ? WHERE "id" = ?"#,
        )
        .bind(now)
        .bind(&link_id)
        .execute(tx.conn())
        .await;
        let _ = tx.commit().await;
    }

    Ok(json!({ "documentId": doc_id, "title": title, "body": body }))
}
