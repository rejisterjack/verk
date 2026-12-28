use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms, sha256_hex,
};

use crate::knowledge::{KnowledgeCapability, require_document_capability};

pub async fn list_document_revisions(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
) -> DomainResult<Vec<Value>> {
    require_document_capability(db, actor, document_id, KnowledgeCapability::View).await?;
    let rows: Vec<(String, i64, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "revisionNumber", "title", "kind", "changeSource", "createdAt"
        FROM "DocumentRevision"
        WHERE "documentId" = $1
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
    expected_revision: i64,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    require_document_capability(db, actor, document_id, KnowledgeCapability::Edit).await?;
    let rev: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "title", "body" FROM "DocumentRevision" WHERE "id" = $1 AND "documentId" = $2"#,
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
        Some(expected_revision),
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
    require_document_capability(db, actor, document_id, KnowledgeCapability::Edit).await?;
    if reviewer_ids.is_empty() {
        return Err(DomainError::validation("At least one reviewer is required"));
    }
    let mut reviewers = reviewer_ids;
    reviewers.sort();
    reviewers.dedup();
    for reviewer_id in &reviewers {
        let eligible: Option<i64> = sqlx::query_scalar(
            r#"
            SELECT 1::bigint FROM "Membership"
            WHERE "teamId" = $1 AND "userId" = $2 AND "role" IN ('OWNER', 'ADMIN', 'MEMBER')
            "#,
        )
        .bind(&actor.team_id)
        .bind(reviewer_id)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if eligible.is_none() {
            return Err(DomainError::validation(
                "Reviewers must be current non-guest team members",
            ));
        }
    }

    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let rev_id: Option<(Option<String>,)> = sqlx::query_as(
        r#"SELECT "currentRevisionId" FROM "Document" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(document_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((Some(current_rev_id),)) = rev_id else {
        return Err(DomainError::validation(
            "Document has no revision to review",
        ));
    };
    sqlx::query(
        r#"UPDATE "DocumentReview" SET "status" = 'CANCELLED', "decidedAt" = $1 WHERE "documentId" = $2 AND "status" = 'PENDING'"#,
    )
    .bind(now)
    .bind(document_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(
        r#"
        INSERT INTO "DocumentReview"
            ("id", "documentId", "revisionId", "status", "requestedById", "reviewerIds", "note", "createdAt")
        VALUES ($1, $2, $3, 'PENDING', $4, $5, $6, $7)
        "#,
    )
    .bind(&id)
    .bind(document_id)
    .bind(&current_rev_id)
    .bind(&actor.principal.user_id)
    .bind(serde_json::to_string(&reviewers).unwrap_or_else(|_| "[]".to_string()))
    .bind(note)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let _ = sqlx::query(
        r#"UPDATE "Document" SET "lifecycle" = 'IN_REVIEW', "reviewDueAt" = NULL, "updatedAt" = $1 WHERE "id" = $2 AND "teamId" = $3"#,
    )
    .bind(now)
    .bind(document_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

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
    require_document_capability(db, actor, document_id, KnowledgeCapability::View).await?;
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
    let rev_row: Option<(String, String, Option<String>)> = sqlx::query_as(
        r#"
        SELECT r."revisionId", r."reviewerIds", d."currentRevisionId"
        FROM "DocumentReview" r
        JOIN "Document" d ON d."id" = r."documentId"
        WHERE r."id" = $1 AND r."documentId" = $2 AND r."status" = 'PENDING' AND d."teamId" = $3
        "#,
    )
    .bind(review_id)
    .bind(document_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((rev_id, reviewer_ids, current_revision_id)) = rev_row else {
        return Err(DomainError::not_found("Review not found"));
    };
    let reviewers: Vec<String> = serde_json::from_str(&reviewer_ids).unwrap_or_default();
    if !reviewers.iter().any(|id| id == &actor.principal.user_id) {
        return Err(DomainError::forbidden(
            "Only an assigned reviewer may decide this review",
        ));
    }
    if current_revision_id.as_deref() != Some(&rev_id) {
        return Err(DomainError::conflict(
            "Review revision is no longer current",
            None,
        ));
    }

    sqlx::query(
        r#"UPDATE "DocumentReview" SET "status" = $1, "decidedById" = $2, "decidedAt" = $3, "note" = COALESCE($4, "note") WHERE "id" = $5"#,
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
        sqlx::query(
            r#"
            UPDATE "Document"
            SET "lifecycle" = 'APPROVED', "approvedRevisionId" = $1,
                "reviewDueAt" = CASE
                    WHEN COALESCE("reviewIntervalDays", (SELECT "reviewIntervalDays" FROM "KnowledgeSpace" WHERE "id" = "Document"."spaceId")) IS NULL THEN NULL
                    ELSE $2 + COALESCE("reviewIntervalDays", (SELECT "reviewIntervalDays" FROM "KnowledgeSpace" WHERE "id" = "Document"."spaceId")) * 86400000
                END,
                "updatedAt" = $3
            WHERE "id" = $4 AND "teamId" = $5 AND "currentRevisionId" = $6
            "#,
        )
        .bind(&rev_id)
        .bind(now)
        .bind(now)
        .bind(document_id)
        .bind(&actor.team_id)
        .bind(&rev_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    } else {
        sqlx::query(
            r#"UPDATE "Document" SET "lifecycle" = 'DRAFT', "reviewDueAt" = NULL, "updatedAt" = $1 WHERE "id" = $2 AND "teamId" = $3"#,
        )
        .bind(now)
        .bind(document_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    Ok(json!({ "id": review_id, "status": status }))
}

/// Resolves a public knowledge share link token (`GET /api/share/{token}`).
pub async fn resolve_public_share_link(db: &Database, raw_token: &str) -> DomainResult<Value> {
    let hash = sha256_hex(raw_token);
    let now = now_ms();
    let row: Option<(
        String,
        Option<i64>,
        Option<i64>,
        String,
        String,
        String,
        String,
    )> = sqlx::query_as(
        r#"
        SELECT l."id", l."expiresAt", l."revokedAt", d."id", r."title", r."body", l."scope"
        FROM "DocumentShareLink" l
        JOIN "Document" d ON d."id" = l."documentId"
        JOIN "DocumentRevision" r ON r."id" = d."approvedRevisionId" AND r."documentId" = d."id"
        WHERE l."tokenHash" = $1 AND d."archivedAt" IS NULL AND d."approvedRevisionId" IS NOT NULL
        "#,
    )
    .bind(&hash)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((link_id, expires_at, revoked_at, doc_id, title, body, scope)) = row else {
        return Err(DomainError::not_found("Share link not found"));
    };
    if revoked_at.is_some() || expires_at.is_some_and(|e| e <= now) {
        return Err(DomainError::not_found("Share link not found"));
    }

    if let Ok(mut tx) = db.begin_write().await {
        let _ = sqlx::query(
            r#"UPDATE "DocumentShareLink" SET "accessCount" = "accessCount" + 1, "lastAccessAt" = $1 WHERE "id" = $2"#,
        )
        .bind(now)
        .bind(&link_id)
        .execute(tx.conn())
        .await;
        let _ = tx.commit().await;
    }

    Ok(json!({ "documentId": doc_id, "title": title, "body": body, "scope": scope }))
}

#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewReminderResult {
    pub scanned: usize,
    pub reminded: usize,
    pub already_reminded: usize,
    pub skipped: usize,
}

/// Creates owner and pending-reviewer reminders at most once per document, recipient, and UTC day.
pub async fn send_review_reminders(
    db: &Database,
    team_id: &str,
    due_before_ms: i64,
) -> DomainResult<ReviewReminderResult> {
    let documents: Vec<(String, String, Option<String>, Option<String>)> = sqlx::query_as(
        r#"
        SELECT "id", "title", "ownerId", "workspaceId"
        FROM "Document"
        WHERE "teamId" = $1 AND "archivedAt" IS NULL
          AND "reviewDueAt" IS NOT NULL AND "reviewDueAt" <= $2
        ORDER BY "id" ASC
        "#,
    )
    .bind(team_id)
    .bind(due_before_ms)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut result = ReviewReminderResult {
        scanned: documents.len(),
        ..Default::default()
    };
    let day = due_before_ms.div_euclid(86_400_000);

    for (document_id, title, owner_id, workspace_id) in documents {
        let outbound_enabled = if let Some(workspace_id) = workspace_id.as_deref() {
            sqlx::query_scalar::<_, Option<i64>>(
                r#"SELECT "outboundEffects" FROM "WorkspaceControl" WHERE "workspaceId" = $1"#,
            )
            .bind(workspace_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
            .flatten()
            .unwrap_or(1)
                != 0
        } else {
            true
        };
        if !outbound_enabled {
            result.skipped += 1;
            continue;
        }

        let mut recipients = owner_id.into_iter().collect::<Vec<_>>();
        let reviewer_rows: Vec<(String,)> = sqlx::query_as(
            r#"SELECT "reviewerIds" FROM "DocumentReview" WHERE "documentId" = $1 AND "status" = 'PENDING'"#,
        )
        .bind(&document_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        for (raw,) in reviewer_rows {
            recipients.extend(serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default());
        }
        recipients.sort();
        recipients.dedup();
        if recipients.is_empty() {
            result.skipped += 1;
            continue;
        }

        for user_id in recipients {
            let delivery_key = format!("knowledge-review:{document_id}:{user_id}:{day}");
            let notification_id = new_id();
            let now = now_ms();
            let mut tx = db.begin_write().await?;
            let inserted = sqlx::query(
                r#"
                INSERT INTO "Notification"
                    ("id", "userId", "teamId", "issueId", "type", "title", "body",
                     "threadKey", "deliveryKey", "surfacedAt", "createdAt", "updatedAt")
                VALUES ($1, $2, $3, NULL, 'REMINDER', $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING"#,
            )
            .bind(&notification_id)
            .bind(&user_id)
            .bind(team_id)
            .bind("Knowledge review due")
            .bind(format!("Review \"{title}\" to keep it current."))
            .bind(&delivery_key)
            .bind(&delivery_key)
            .bind(now)
            .bind(now)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
            .rows_affected();
            if inserted > 0 {
                crate::delivery::queue_inbox_tx(&mut tx, &user_id, team_id, &notification_id, now)
                    .await?;
            }
            tx.commit().await?;
            if inserted == 0 {
                result.already_reminded += 1;
            } else {
                result.reminded += 1;
            }
        }
    }
    Ok(result)
}

#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionCompactionResult {
    pub documents_scanned: usize,
    pub autosaves_scanned: usize,
    pub deleted: usize,
    pub protected: usize,
    pub unique: usize,
}

/// Deletes only old AUTOSAVE revisions that are byte-identical to a newer surviving revision.
/// Current, approved, review, phase, and context-snapshot references are always retained.
pub async fn compact_document_revisions(
    db: &Database,
    team_id: &str,
    older_than_ms: i64,
) -> DomainResult<RevisionCompactionResult> {
    let documents: Vec<(String,)> =
        sqlx::query_as(r#"SELECT "id" FROM "Document" WHERE "teamId" = $1 ORDER BY "id" ASC"#)
            .bind(team_id)
            .fetch_all(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut result = RevisionCompactionResult {
        documents_scanned: documents.len(),
        ..Default::default()
    };

    for (document_id,) in documents {
        let mut tx = db.begin_write().await?;
        let candidates: Vec<(String, String, String, i64)> = sqlx::query_as(
            r#"
            SELECT "id", "title", "body", "revisionNumber"
            FROM "DocumentRevision"
            WHERE "documentId" = $1 AND "kind" = 'AUTOSAVE' AND "createdAt" < $2
            ORDER BY "revisionNumber" ASC, "id" ASC
            "#,
        )
        .bind(&document_id)
        .bind(older_than_ms)
        .fetch_all(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        result.autosaves_scanned += candidates.len();

        for (revision_id, title, body, revision_number) in candidates {
            let protected: i64 = sqlx::query_scalar(
                r#"
                SELECT CASE WHEN
                    EXISTS (SELECT 1 FROM "Document" WHERE "id" = $1 AND ("currentRevisionId" = $2 OR "approvedRevisionId" = $3))
                    OR EXISTS (SELECT 1 FROM "DocumentReview" WHERE "revisionId" = $4)
                    OR EXISTS (SELECT 1 FROM "PhaseRequirement" WHERE "documentRevisionId" = $5)
                    OR EXISTS (SELECT 1 FROM "ContextSnapshotItem" WHERE "revisionId" = $6)
                THEN 1::bigint ELSE 0 END
                "#,
            )
            .bind(&document_id)
            .bind(&revision_id)
            .bind(&revision_id)
            .bind(&revision_id)
            .bind(&revision_id)
            .bind(&revision_id)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if protected != 0 {
                result.protected += 1;
                continue;
            }
            let newer_duplicate: i64 = sqlx::query_scalar(
                r#"
                SELECT count(*) FROM "DocumentRevision"
                WHERE "documentId" = $1 AND "revisionNumber" > $2 AND "title" = $3 AND "body" = $4
                "#,
            )
            .bind(&document_id)
            .bind(revision_number)
            .bind(&title)
            .bind(&body)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if newer_duplicate == 0 {
                result.unique += 1;
                continue;
            }
            result.deleted += sqlx::query(
                r#"DELETE FROM "DocumentRevision" WHERE "id" = $1 AND "documentId" = $2 AND "kind" = 'AUTOSAVE'"#,
            )
            .bind(&revision_id)
            .bind(&document_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
            .rows_affected() as usize;
        }
        tx.commit().await?;
    }
    Ok(result)
}
