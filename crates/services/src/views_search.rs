use serde_json::{Map, Value};
use sqlx::{Postgres, QueryBuilder};
use verk_db::{Database, remove_search_document_fts, sync_search_document_fts};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, can_see_issue, guest_can_see_project,
    ms_to_iso, new_id, now_ms, parse_search_query, to_tsquery,
};

use crate::events::DomainEventRecord;

// --- Saved Views ---

const MAX_VIEW_NAME: usize = 80;
const MAX_FILTER_DEPTH: usize = 4;
const MAX_FILTER_CONDITIONS: usize = 40;
const MAX_FILTER_VALUES: usize = 50;
const FAVORITE_KINDS: &[&str] = &["issue", "project", "cycle", "doc", "view", "initiative"];
const MAX_FAVORITES: i64 = 60;

fn validate_view_name(name: &str) -> DomainResult<&str> {
    let clean = name.trim();
    if clean.is_empty() || clean.chars().count() > MAX_VIEW_NAME {
        return Err(DomainError::validation(
            "View name must be between 1 and 80 characters",
        ));
    }
    Ok(clean)
}

fn validate_filter(filter: &Value) -> DomainResult<()> {
    let object = filter
        .as_object()
        .ok_or_else(|| DomainError::validation("View filter must be an object"))?;
    if object.get("version") == Some(&Value::from(2)) {
        let node = object
            .get("filter")
            .ok_or_else(|| DomainError::validation("Version 2 view filters require filter"))?;
        let mut conditions = 0;
        validate_filter_node(node, 1, &mut conditions)?;
        return Ok(());
    }

    const LEGACY_KEYS: &[&str] = &[
        "status",
        "priority",
        "cycleId",
        "assigneeId",
        "projectId",
        "workflowStatusId",
        "labelGroup",
        "search",
    ];
    for (key, value) in object {
        if !LEGACY_KEYS.contains(&key.as_str()) {
            return Err(DomainError::validation(format!(
                "Unsupported view filter field: {key}"
            )));
        }
        if !value.is_string() && !value.is_null() {
            return Err(DomainError::validation(format!(
                "View filter field {key} must be a string"
            )));
        }
    }
    if let Some(status) = object.get("status").and_then(Value::as_str)
        && !["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"].contains(&status)
    {
        return Err(DomainError::validation("Invalid status view filter"));
    }
    if let Some(priority) = object.get("priority").and_then(Value::as_str)
        && !["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"].contains(&priority)
    {
        return Err(DomainError::validation("Invalid priority view filter"));
    }
    Ok(())
}

fn validate_filter_node(node: &Value, depth: usize, conditions: &mut usize) -> DomainResult<()> {
    let object = node
        .as_object()
        .ok_or_else(|| DomainError::validation("Filter nodes must be objects"))?;
    if let Some(rules) = object.get("rules") {
        if depth > MAX_FILTER_DEPTH {
            return Err(DomainError::validation(
                "Filter groups are nested too deeply",
            ));
        }
        if !matches!(object.get("op").and_then(Value::as_str), Some("and" | "or")) {
            return Err(DomainError::validation("Filter group op must be and or or"));
        }
        let rules = rules
            .as_array()
            .ok_or_else(|| DomainError::validation("Filter group rules must be a list"))?;
        for rule in rules {
            validate_filter_node(rule, depth + 1, conditions)?;
        }
        return Ok(());
    }

    const FIELDS: &[&str] = &[
        "status",
        "priority",
        "estimate",
        "assignee",
        "creator",
        "subscriber",
        "project",
        "cycle",
        "milestone",
        "parent",
        "workflow_status",
        "label",
        "label_group",
        "title",
        "description",
        "number",
        "created",
        "updated",
        "due",
        "start",
        "blocked",
        "has_sub_issues",
    ];
    const OPS: &[&str] = &[
        "is",
        "is_not",
        "in",
        "not_in",
        "is_empty",
        "is_not_empty",
        "includes_any",
        "includes_all",
        "includes_none",
        "contains",
        "not_contains",
        "gt",
        "gte",
        "lt",
        "lte",
        "before",
        "after",
        "on",
        "within_last",
        "within_next",
        "older_than",
    ];
    let field = object.get("field").and_then(Value::as_str).unwrap_or("");
    let op = object.get("op").and_then(Value::as_str).unwrap_or("");
    if !FIELDS.contains(&field) || !OPS.contains(&op) {
        return Err(DomainError::validation("Invalid view filter condition"));
    }
    *conditions += 1;
    if *conditions > MAX_FILTER_CONDITIONS {
        return Err(DomainError::validation(
            "A filter can have at most 40 conditions",
        ));
    }
    if matches!(
        op,
        "in" | "not_in" | "includes_any" | "includes_all" | "includes_none"
    ) {
        let values = object
            .get("value")
            .and_then(Value::as_array)
            .ok_or_else(|| {
                DomainError::validation("List filter operators require a non-empty list")
            })?;
        if values.is_empty() || values.len() > MAX_FILTER_VALUES {
            return Err(DomainError::validation(
                "Filter lists must contain between 1 and 50 values",
            ));
        }
    }
    Ok(())
}

fn validate_layout(layout: Option<&str>) -> DomainResult<&'static str> {
    match layout.unwrap_or("LIST").to_uppercase().as_str() {
        "LIST" => Ok("LIST"),
        "BOARD" => Ok("BOARD"),
        _ => Err(DomainError::validation("Layout must be LIST or BOARD")),
    }
}

pub async fn list_views(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(
        String,
        String,
        String,
        String,
        i64,
        i64,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "name", "filterJson", "layout", "pinned", "shared", "ownerId", "createdAt"
            FROM "SavedView"
            WHERE "teamId" = $1 AND ("shared" = 1 OR "ownerId" = $2)
            ORDER BY "pinned" DESC, "name" ASC
            "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    rows.into_iter()
        .map(
            |(id, name, filter_json, layout, pinned, shared, owner, created)| {
                let filter = serde_json::from_str::<Value>(&filter_json).map_err(|e| {
                    DomainError::Internal(format!("Saved view {id} has invalid filter JSON: {e}"))
                })?;
                Ok(serde_json::json!({
                    "id": id,
                    "name": name,
                    "filter": filter,
                    "filterJson": filter_json,
                    "layout": layout,
                    "pinned": pinned != 0,
                    "shared": shared != 0,
                    "ownerId": owner,
                    "createdAt": ms_to_iso(created),
                }))
            },
        )
        .collect()
}

pub async fn create_view(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    filter: Value,
    layout: Option<&str>,
    pinned: bool,
    shared: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let name = validate_view_name(name)?;
    validate_filter(&filter)?;
    let id = new_id();
    let now = now_ms();
    let layout_val = validate_layout(layout)?;
    let filter_str = serde_json::to_string(&filter)
        .map_err(|e| DomainError::validation(format!("Invalid view filter: {e}")))?;
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "SavedView"
            ("id", "teamId", "name", "filterJson", "layout", "pinned", "shared", "ownerId", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(name)
    .bind(&filter_str)
    .bind(layout_val)
    .bind(if pinned { 1 } else { 0 })
    .bind(if shared { 1 } else { 0 })
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": name,
        "filter": filter,
        "filterJson": filter_str,
        "layout": layout_val,
        "pinned": pinned,
        "shared": shared,
        "ownerId": actor.principal.user_id,
        "createdAt": ms_to_iso(now),
    }))
}

#[allow(clippy::too_many_arguments)]
pub async fn update_view(
    db: &Database,
    actor: &TeamActor,
    view_id: &str,
    name: Option<&str>,
    filter: Option<Value>,
    layout: Option<&str>,
    pinned: Option<bool>,
    shared: Option<bool>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let name = name.map(validate_view_name).transpose()?;
    if let Some(filter) = filter.as_ref() {
        validate_filter(filter)?;
    }
    let layout = layout
        .map(|value| validate_layout(Some(value)))
        .transpose()?;
    if name.is_none()
        && filter.is_none()
        && layout.is_none()
        && pinned.is_none()
        && shared.is_none()
    {
        return Err(DomainError::validation("No view fields to update"));
    }

    let mut tx = db.begin_write().await?;
    let existing: Option<(Option<String>,)> =
        sqlx::query_as(r#"SELECT "ownerId" FROM "SavedView" WHERE "id" = $1 AND "teamId" = $2"#)
            .bind(view_id)
            .bind(&actor.team_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((owner_id,)) = existing else {
        return Err(DomainError::not_found("View not found"));
    };
    if owner_id.as_deref() != Some(&actor.principal.user_id) && !actor.role.satisfies(Role::Admin) {
        return Err(DomainError::forbidden(
            "Only the view owner or a team admin can update this view",
        ));
    }

    let filter_json = filter
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| DomainError::validation(format!("Invalid view filter: {e}")))?;
    let now = now_ms();
    sqlx::query(
        r#"
        UPDATE "SavedView"
        SET "name" = COALESCE($1, "name"),
            "filterJson" = COALESCE($2, "filterJson"),
            "layout" = COALESCE($3, "layout"),
            "pinned" = COALESCE($4, "pinned"),
            "shared" = COALESCE($5, "shared"),
            "updatedAt" = $6
        WHERE "id" = $7 AND "teamId" = $8
        "#,
    )
    .bind(name)
    .bind(filter_json)
    .bind(layout)
    .bind(pinned.map(i64::from))
    .bind(shared.map(i64::from))
    .bind(now)
    .bind(view_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let row: (String, String, String, i64, i64, Option<String>, i64) = sqlx::query_as(
        r#"
        SELECT "name", "filterJson", "layout", "pinned", "shared", "ownerId", "updatedAt"
        FROM "SavedView" WHERE "id" = $1
        "#,
    )
    .bind(view_id)
    .fetch_one(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    let filter_value = serde_json::from_str::<Value>(&row.1)
        .map_err(|e| DomainError::Internal(format!("Stored view filter is invalid: {e}")))?;
    Ok(serde_json::json!({
        "id": view_id,
        "name": row.0,
        "filter": filter_value,
        "filterJson": row.1,
        "layout": row.2,
        "pinned": row.3 != 0,
        "shared": row.4 != 0,
        "ownerId": row.5,
        "updatedAt": ms_to_iso(row.6),
    }))
}

pub async fn delete_view(db: &Database, actor: &TeamActor, view_id: &str) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let existing: Option<(Option<String>,)> =
        sqlx::query_as(r#"SELECT "ownerId" FROM "SavedView" WHERE "id" = $1 AND "teamId" = $2"#)
            .bind(view_id)
            .bind(&actor.team_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((owner_id,)) = existing else {
        return Err(DomainError::not_found("View not found"));
    };
    if owner_id.as_deref() != Some(&actor.principal.user_id) && !actor.role.satisfies(Role::Admin) {
        return Err(DomainError::forbidden(
            "Only the view owner or a team admin can delete this view",
        ));
    }
    sqlx::query(r#"DELETE FROM "SavedView" WHERE "id" = $1 AND "teamId" = $2"#)
        .bind(view_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}

// --- Favorites ---

pub async fn list_favorites(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, Option<String>, f64)> = sqlx::query_as(
        r#"
        SELECT "id", "kind", "targetId", "folder", "position"
        FROM "Favorite"
        WHERE "teamId" = $1 AND "userId" = $2
        ORDER BY "position" ASC, "createdAt" ASC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut favorites = Vec::new();
    for (id, kind, target_id, folder, pos) in rows {
        if favorite_target_visible(db, actor, &kind, &target_id).await? {
            favorites.push(serde_json::json!({
                "id": id,
                "kind": kind,
                "targetId": target_id,
                "folder": folder,
                "position": pos,
            }));
        }
    }
    Ok(favorites)
}

async fn favorite_target_visible(
    db: &Database,
    actor: &TeamActor,
    kind: &str,
    target_id: &str,
) -> DomainResult<bool> {
    if !FAVORITE_KINDS.contains(&kind) || target_id.is_empty() || target_id.len() > 40 {
        return Ok(false);
    }
    match kind {
        "issue" => {
            let row: Option<(String, Option<String>, String, Option<String>)> = sqlx::query_as(
                r#"
                SELECT "visibility", "projectId", "creatorId", "assigneeId"
                FROM "Issue" WHERE "id" = $1 AND "teamId" = $2
                "#,
            )
            .bind(target_id)
            .bind(&actor.team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(
                row.is_some_and(|(visibility, project_id, creator_id, assignee_id)| {
                    can_see_issue(
                        actor.role,
                        &actor.principal.user_id,
                        &actor.guest_project_ids,
                        &visibility,
                        project_id.as_deref(),
                        &creator_id,
                        assignee_id.as_deref(),
                    )
                }),
            )
        }
        "project" => {
            let exists: Option<(String,)> =
                sqlx::query_as(r#"SELECT "id" FROM "Project" WHERE "id" = $1 AND "teamId" = $2"#)
                    .bind(target_id)
                    .bind(&actor.team_id)
                    .fetch_optional(db.reader())
                    .await
                    .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(exists.is_some()
                && guest_can_see_project(actor.role, &actor.guest_project_ids, Some(target_id)))
        }
        "doc" => {
            let row: Option<(Option<String>,)> = sqlx::query_as(
                r#"SELECT "projectId" FROM "Document" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
            )
            .bind(target_id)
            .bind(&actor.team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(row.is_some_and(|(project_id,)| {
                guest_can_see_project(actor.role, &actor.guest_project_ids, project_id.as_deref())
            }))
        }
        "view" => {
            let exists: Option<(i64, Option<String>)> = sqlx::query_as(
                r#"SELECT "shared", "ownerId" FROM "SavedView" WHERE "id" = $1 AND "teamId" = $2"#,
            )
            .bind(target_id)
            .bind(&actor.team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(exists.is_some_and(|(shared, owner)| {
                shared != 0 || owner.as_deref() == Some(&actor.principal.user_id)
            }))
        }
        "cycle" | "initiative" => {
            if actor.role == Role::Guest && !actor.guest_project_ids.is_empty() {
                return Ok(false);
            }
            let table = if kind == "cycle" {
                "Cycle"
            } else {
                "Initiative"
            };
            let query = format!(r#"SELECT "id" FROM "{table}" WHERE "id" = $1 AND "teamId" = $2"#);
            let exists: Option<(String,)> = sqlx::query_as(&query)
                .bind(target_id)
                .bind(&actor.team_id)
                .fetch_optional(db.reader())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(exists.is_some())
        }
        _ => Ok(false),
    }
}

pub async fn toggle_favorite(
    db: &Database,
    actor: &TeamActor,
    kind: &str,
    target_id: &str,
    folder: Option<&str>,
) -> DomainResult<Value> {
    if !FAVORITE_KINDS.contains(&kind) {
        return Err(DomainError::validation("Unsupported favorite kind"));
    }
    if target_id.is_empty() || target_id.len() > 40 {
        return Err(DomainError::validation("Favorite targetId is required"));
    }
    let folder = folder.map(str::trim).filter(|value| !value.is_empty());
    if folder.is_some_and(|value| value.chars().count() > 40) {
        return Err(DomainError::validation(
            "Favorite folder must be at most 40 characters",
        ));
    }
    let existing: Option<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "Favorite" WHERE "teamId" = $1 AND "userId" = $2 AND "kind" = $3 AND "targetId" = $4"#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(kind)
    .bind(target_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if existing.is_none() && !favorite_target_visible(db, actor, kind, target_id).await? {
        return Err(DomainError::not_found("Nothing to favorite there"));
    }
    let mut tx = db.begin_write().await?;

    let favorited = if let Some((fid,)) = existing {
        sqlx::query(r#"DELETE FROM "Favorite" WHERE "id" = $1"#)
            .bind(&fid)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        false
    } else {
        let (count, max_position): (i64, Option<f64>) = sqlx::query_as(
            r#"SELECT COUNT(*), MAX("position") FROM "Favorite" WHERE "teamId" = $1 AND "userId" = $2"#,
        )
        .bind(&actor.team_id)
        .bind(&actor.principal.user_id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if count >= MAX_FAVORITES {
            return Err(DomainError::validation("You can have at most 60 favorites"));
        }
        sqlx::query(
            r#"
            INSERT INTO "Favorite" ("id", "userId", "teamId", "kind", "targetId", "folder", "position", "createdAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            "#,
        )
        .bind(new_id())
        .bind(&actor.principal.user_id)
        .bind(&actor.team_id)
        .bind(kind)
        .bind(target_id)
        .bind(folder)
        .bind(max_position.unwrap_or(0.0) + 1.0)
        .bind(now_ms())
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        true
    };
    tx.commit().await?;
    Ok(serde_json::json!({ "favorited": favorited }))
}

pub async fn set_favorite_folder(
    db: &Database,
    actor: &TeamActor,
    favorite_id: &str,
    folder: Option<&str>,
) -> DomainResult<()> {
    let folder = folder.map(str::trim).filter(|value| !value.is_empty());
    if folder.is_some_and(|value| value.chars().count() > 40) {
        return Err(DomainError::validation(
            "Favorite folder must be at most 40 characters",
        ));
    }
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"UPDATE "Favorite" SET "folder" = $1 WHERE "id" = $2 AND "teamId" = $3 AND "userId" = $4"#,
    )
    .bind(folder)
    .bind(favorite_id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::not_found("Favorite not found"));
    }
    tx.commit().await
}

pub async fn reorder_favorites(
    db: &Database,
    actor: &TeamActor,
    ordered_ids: &[String],
) -> DomainResult<()> {
    if ordered_ids.len() > MAX_FAVORITES as usize {
        return Err(DomainError::validation("Too many favorite ids"));
    }
    let unique: std::collections::HashSet<&str> = ordered_ids.iter().map(String::as_str).collect();
    if unique.len() != ordered_ids.len() {
        return Err(DomainError::validation("Favorite ids must be unique"));
    }
    let mut tx = db.begin_write().await?;
    let owned: Vec<(String,)> =
        sqlx::query_as(r#"SELECT "id" FROM "Favorite" WHERE "teamId" = $1 AND "userId" = $2"#)
            .bind(&actor.team_id)
            .bind(&actor.principal.user_id)
            .fetch_all(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let owned: std::collections::HashSet<String> = owned.into_iter().map(|(id,)| id).collect();
    if ordered_ids.len() != owned.len() || ordered_ids.iter().any(|id| !owned.contains(id)) {
        return Err(DomainError::validation(
            "orderedIds must contain every favorite owned by the user",
        ));
    }
    for (index, id) in ordered_ids.iter().enumerate() {
        sqlx::query(r#"UPDATE "Favorite" SET "position" = $1 WHERE "id" = $2"#)
            .bind((index + 1) as f64)
            .bind(id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await
}

// --- My Issues ---

#[derive(sqlx::FromRow)]
struct MyIssueRow {
    team_id: String,
    team_key: String,
    team_slug: String,
    id: String,
    number: i64,
    title: String,
    status: String,
    priority: String,
    revision: i64,
    updated_at: i64,
}

#[derive(serde::Deserialize, serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum TabLayout {
    #[default]
    List,
    Cards,
}

#[derive(serde::Deserialize, serde::Serialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TabSettings {
    #[serde(default)]
    pub layout: TabLayout,
    #[serde(default)]
    pub hide_priority: bool,
    pub open_only: bool,
    pub unread_only: bool,
    pub compact: bool,
}

fn validate_tab(tab: &str) -> DomainResult<()> {
    if !matches!(tab, "assigned" | "created" | "subscribed" | "activity") {
        return Err(DomainError::validation("Invalid my-issues tab"));
    }
    Ok(())
}

pub async fn tab_settings(
    db: &Database,
    actor: &TeamActor,
    tab: &str,
) -> DomainResult<TabSettings> {
    validate_tab(tab)?;
    let row:Option<(bool,bool,bool,String,bool)>=sqlx::query_as(r#"SELECT coalesce(("filtersJson"::jsonb->>'openOnly')::boolean,false),coalesce(("filtersJson"::jsonb->>'unreadOnly')::boolean,false),coalesce(("layoutJson"::jsonb->>'compact')::boolean,false),
        coalesce("layoutJson"::jsonb->>'layout','list'),coalesce(("layoutJson"::jsonb->>'hidePriority')::boolean,false)
        FROM "PersonalTabPreference" p JOIN "Team" t ON t.id=p."teamId"
        JOIN "Membership" m ON m."teamId"=t.id AND m."userId"=p."userId"
        WHERE p."userId"=$1 AND t."workspaceId"=$2 AND p."tabKey"=$3
          AND ($4 OR t.id=$5)
        ORDER BY p."updatedAt" DESC, p."teamId" LIMIT 1"#)
        .bind(&actor.principal.user_id).bind(&actor.workspace_id).bind(tab)
        .bind(actor.principal.via == verk_domain::AuthVia::Session).bind(&actor.team_id)
        .fetch_optional(db.reader()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    let (open_only, unread_only, compact, layout, hide_priority) = row.unwrap_or_default();
    Ok(TabSettings {
        layout: if layout == "cards" {
            TabLayout::Cards
        } else {
            TabLayout::List
        },
        hide_priority,
        open_only,
        unread_only,
        compact,
    })
}

pub async fn set_tab_settings(
    db: &Database,
    actor: &TeamActor,
    tab: &str,
    input: TabSettings,
) -> DomainResult<TabSettings> {
    validate_tab(tab)?;
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"INSERT INTO "PersonalTabPreference"("userId","teamId","tabKey","layoutJson","filtersJson","updatedAt") VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT("userId","teamId","tabKey") DO UPDATE SET "layoutJson"=excluded."layoutJson","filtersJson"=excluded."filtersJson","updatedAt"=excluded."updatedAt""#)
        .bind(&actor.principal.user_id).bind(&actor.team_id).bind(tab)
        .bind(serde_json::json!({"compact":input.compact,"layout":input.layout,"hidePriority":input.hide_priority}).to_string())
        .bind(serde_json::json!({"openOnly":input.open_only,"unreadOnly":input.unread_only}).to_string())
        .bind(now_ms()).execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(input)
}

pub async fn list_my_issues(
    db: &Database,
    workspace: bool,
    actor: &TeamActor,
    tab: &str,
    open_only: bool,
    unread_only: bool,
    page: i64,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:read")?;
    validate_tab(tab)?;
    if !(0..=10_000).contains(&page) {
        return Err(DomainError::validation(
            "My-issues page must be between 0 and 10000",
        ));
    }

    let mut query = QueryBuilder::<Postgres>::new(
        r#"SELECT t.id AS team_id,t.key AS team_key,t.slug AS team_slug,i."id" AS id, i."number" AS number, i."title" AS title,
                  i."status" AS status, i."priority" AS priority, i."revision" AS revision,
                  i."updatedAt" AS updated_at
           FROM "Issue" i JOIN "Team" t ON t.id=i."teamId"
           JOIN "Membership" m ON m."teamId"=t.id AND m."userId"="#,
    );
    query
        .push_bind(&actor.principal.user_id)
        .push(r#" WHERE t."workspaceId"="#)
        .push_bind(&actor.workspace_id);
    let aggregate = workspace && actor.principal.via == verk_domain::AuthVia::Session;
    if aggregate {
        // Apply each membership's visibility rules before the global order and limit.
        query.push(
            r#" AND (m.role <> 'GUEST' OR m."guestProjectIds"::jsonb = '[]'::jsonb
              OR m."guestProjectIds"::jsonb @> jsonb_build_array(i."projectId"))
            AND (m.role IN ('OWNER','ADMIN') OR i.visibility <> 'RESTRICTED'
              OR i."creatorId"=m."userId" OR i."assigneeId"=m."userId")"#,
        );
    } else {
        query.push(r#" AND t.id="#).push_bind(&actor.team_id);
    }
    query.push(
        r#" AND i."archivedAt" IS NULL AND NOT EXISTS (
        SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL) AND "#,
    );
    match tab {
        "assigned" => {
            query
                .push(r#"i."assigneeId" = "#)
                .push_bind(&actor.principal.user_id);
        }
        "created" => {
            query
                .push(r#"i."creatorId" = "#)
                .push_bind(&actor.principal.user_id);
        }
        "subscribed" => {
            query
                .push(
                    r#"EXISTS (SELECT 1 FROM "IssueSubscription" s WHERE s."issueId" = i."id" AND s."userId" = "#,
                )
                .push_bind(&actor.principal.user_id)
                .push(")");
        }
        "activity" => {
            query
                .push(
                    r#"(EXISTS (SELECT 1 FROM "IssueActivity" a WHERE a."issueId" = i."id" AND a."actorId" = "#,
                )
                .push_bind(&actor.principal.user_id)
                .push(
                    r#") OR EXISTS (SELECT 1 FROM "Comment" c WHERE c."issueId" = i."id" AND c."authorId" = "#,
                )
                .push_bind(&actor.principal.user_id)
                .push("))");
        }
        _ => unreachable!(),
    }
    if open_only {
        query.push(r#" AND i."status" NOT IN ('DONE', 'CANCELLED')"#);
    }
    if unread_only {
        query
            .push(
                r#" AND EXISTS (SELECT 1 FROM "Notification" n WHERE n."issueId" = i."id" AND n."userId" = "#,
            )
            .push_bind(&actor.principal.user_id)
            .push(r#" AND n."readAt" IS NULL)"#);
    }
    if !aggregate && actor.role == Role::Guest && !actor.guest_project_ids.is_empty() {
        query.push(r#" AND i."projectId" IN ("#);
        let mut separated = query.separated(", ");
        for project_id in &actor.guest_project_ids {
            separated.push_bind(project_id);
        }
        separated.push_unseparated(")");
    }
    if !aggregate && !actor.role.satisfies(Role::Admin) {
        query
            .push(r#" AND (i."visibility" != 'RESTRICTED' OR i."creatorId" = "#)
            .push_bind(&actor.principal.user_id)
            .push(r#" OR i."assigneeId" = "#)
            .push_bind(&actor.principal.user_id)
            .push(")");
    }
    query
        .push(r#" ORDER BY i."updatedAt" DESC, i."id" DESC LIMIT 51 OFFSET "#)
        .push_bind(page * 50);
    let mut rows: Vec<MyIssueRow> = query
        .build_query_as()
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let more = rows.len() > 50;
    rows.truncate(50);
    let issues: Vec<Value> = rows
        .into_iter()
        .map(|row| {
            serde_json::json!({
                "id": row.id,
                "number": row.number,
                "identifier": format!("{}-{}", row.team_key, row.number),
                "teamId": row.team_id, "teamSlug":row.team_slug,
                "title": row.title,
                "status": row.status,
                "priority": row.priority,
                "revision": row.revision,
                "updatedAt": ms_to_iso(row.updated_at),
            })
        })
        .collect();
    Ok(serde_json::json!({ "issues": issues, "more": more, "page": page }))
}

// --- Full-Text Search (PostgreSQL text search) ---

#[derive(sqlx::FromRow)]
struct SearchRow {
    id: String,
    kind: String,
    resource_id: String,
    issue_id: Option<String>,
    issue_number: Option<i64>,
    title: String,
    body: String,
    archived_at: Option<i64>,
}

fn push_string_filter<'a>(
    query: &mut QueryBuilder<'a, Postgres>,
    column: &str,
    values: &'a [String],
) {
    if values.is_empty() {
        return;
    }
    query.push(" AND ").push(column).push(" IN (");
    let mut separated = query.separated(", ");
    for value in values {
        separated.push_bind(value);
    }
    separated.push_unseparated(")");
}

pub async fn search_team(
    db: &Database,
    actor: &TeamActor,
    raw_query: &str,
    limit: i64,
) -> DomainResult<Vec<Value>> {
    if raw_query.chars().count() > 200 {
        return Err(DomainError::validation(
            "Search query must be at most 200 characters",
        ));
    }
    let parsed = parse_search_query(raw_query);
    let lim = limit.clamp(1, 100);
    const STATUSES: &[&str] = &["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"];
    const PRIORITIES: &[&str] = &["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"];
    if parsed
        .status
        .iter()
        .any(|value| !STATUSES.contains(&value.as_str()))
    {
        return Err(DomainError::validation("Invalid status search filter"));
    }
    if parsed
        .priority
        .iter()
        .any(|value| !PRIORITIES.contains(&value.as_str()))
    {
        return Err(DomainError::validation("Invalid priority search filter"));
    }

    let fts_expr = to_tsquery(&parsed);
    let visible_doc_ids: Vec<String> =
        if parsed.kind.is_empty() || parsed.kind.iter().any(|kind| kind == "doc") {
            crate::knowledge::list_documents(db, actor)
                .await?
                .into_iter()
                .filter_map(|document| document["id"].as_str().map(ToOwned::to_owned))
                .collect()
        } else {
            Vec::new()
        };
    if fts_expr.is_none() && (!parsed.terms.is_empty() || !parsed.phrases.is_empty()) {
        return Ok(Vec::new());
    }
    let mut rows = search_rows(db, actor, &parsed, &visible_doc_ids, fts_expr, lim, None).await?;
    let mut approximate = false;
    if rows.is_empty()
        && parsed.phrases.is_empty()
        && parsed.terms.len() == 1
        && parsed.terms[0].chars().all(char::is_alphabetic)
    {
        let needle: Vec<char> = parsed.terms[0].to_lowercase().chars().collect();
        if (4..=32).contains(&needle.len()) {
            rows = search_rows(
                db,
                actor,
                &parsed,
                &visible_doc_ids,
                None,
                lim,
                Some(&needle),
            )
            .await?;
            approximate = true;
        }
    }
    let mut out = Vec::new();
    for row in rows {
        out.push(serde_json::json!({
            "id": row.id,
            "kind": row.kind,
            "resourceId": row.resource_id,
            "issueId": row.issue_id,
            "issueNumber": row.issue_number,
            "identifier": row.issue_number.map(|n| format!("{}-{n}", actor.team_key)),
            "title": row.title,
            "snippet": row.body, "approximate":approximate,
            "archivedAt": row.archived_at.map(ms_to_iso),
        }));
    }

    Ok(out)
}

async fn search_rows(
    db: &Database,
    actor: &TeamActor,
    parsed: &verk_domain::ParsedSearchQuery,
    visible_doc_ids: &[String],
    fts_expr: Option<String>,
    lim: i64,
    typo: Option<&[char]>,
) -> DomainResult<Vec<SearchRow>> {
    let mut query = QueryBuilder::<Postgres>::new(
        r#"SELECT d."id" AS id, d."kind" AS kind, d."resourceId" AS resource_id,
                  d."issueId" AS issue_id, d."issueNumber" AS issue_number,
                  d."title" AS title, substr(d."body",1,180) AS body, d."archivedAt" AS archived_at
           "#,
    );
    if fts_expr.is_some() {
        query.push(
            r#"FROM "SearchDocumentFts" f
               JOIN "SearchDocument" d ON d."id" = f.doc_id
               LEFT JOIN "Issue" i ON i."id" = d."issueId" AND i."teamId" = d."teamId"
               WHERE f.team_id = "#,
        );
    } else {
        query.push(
            r#"FROM "SearchDocument" d
               LEFT JOIN "Issue" i ON i."id" = d."issueId" AND i."teamId" = d."teamId"
               WHERE d."teamId" = "#,
        );
    }
    query.push_bind(&actor.team_id);
    let exact = match parsed.terms.as_slice() {
        [term] if parsed.phrases.is_empty() => term.split_once('-').and_then(|(key, number)| {
            if key.eq_ignore_ascii_case(&actor.team_key)
                && number.bytes().all(|b| b.is_ascii_digit())
            {
                number.parse::<i64>().ok().filter(|n| *n > 0)
            } else {
                None
            }
        }),
        _ => None,
    };
    if let Some(fts_expr) = fts_expr.as_ref() {
        query
            .push(" AND (f.document @@ to_tsquery('simple', ")
            .push_bind(fts_expr)
            .push(")");
        if let Some(number) = exact {
            query
                .push(r#" OR (d."kind" = 'issue' AND i."number" = "#)
                .push_bind(number)
                .push(")");
        }
        query.push(")");
    }

    // Exclude stale issue/comment rows and apply all visibility rules before rank and LIMIT.
    query.push(r#" AND (d."issueId" IS NULL OR (i."id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" gone WHERE gone."issueId"=i.id AND gone."purgedAt" IS NULL)))"#);
    if actor.role == Role::Guest && !actor.guest_project_ids.is_empty() {
        query.push(r#" AND COALESCE(i."projectId", d."projectId") IN ("#);
        let mut separated = query.separated(", ");
        for project_id in &actor.guest_project_ids {
            separated.push_bind(project_id);
        }
        separated.push_unseparated(")");
    }
    if visible_doc_ids.is_empty() {
        query.push(r#" AND d."kind" != 'doc'"#);
    } else {
        query.push(r#" AND (d."kind" != 'doc' OR d."resourceId" IN ("#);
        let mut separated = query.separated(", ");
        for document_id in visible_doc_ids {
            separated.push_bind(document_id);
        }
        separated.push_unseparated("))");
    }
    if !actor.role.satisfies(Role::Admin) {
        query
            .push(
                r#" AND (
                    COALESCE(i."visibility", CASE WHEN d."isRestricted" = 1 THEN 'RESTRICTED' ELSE 'TEAM' END) != 'RESTRICTED'
                    OR COALESCE(i."creatorId", d."creatorId") = "#,
            )
            .push_bind(&actor.principal.user_id)
            .push(r#" OR COALESCE(i."assigneeId", d."assigneeId") = "#)
            .push_bind(&actor.principal.user_id)
            .push(")");
    }
    push_string_filter(&mut query, r#"d."kind""#, &parsed.kind);
    push_string_filter(&mut query, r#"i."status""#, &parsed.status);
    push_string_filter(&mut query, r#"i."priority""#, &parsed.priority);
    if let Some(archived) = parsed.is_archived {
        query.push(if archived {
            r#" AND COALESCE(i."archivedAt", d."archivedAt") IS NOT NULL"#
        } else {
            r#" AND COALESCE(i."archivedAt", d."archivedAt") IS NULL"#
        });
    }
    if !parsed.assignee.is_empty() {
        query.push(
            r#" AND EXISTS (
                SELECT 1 FROM "User" au
                WHERE au."id" = i."assigneeId" AND ("#,
        );
        for (index, value) in parsed.assignee.iter().enumerate() {
            if index > 0 {
                query.push(" OR ");
            }
            if value.eq_ignore_ascii_case("me") {
                query
                    .push(r#"au."id" = "#)
                    .push_bind(&actor.principal.user_id);
            } else {
                query
                    .push(r#"au."id" = "#)
                    .push_bind(value)
                    .push(r#" OR lower(COALESCE(au."name", '')) = lower("#)
                    .push_bind(value)
                    .push(")")
                    .push(r#" OR lower(au."email") = lower("#)
                    .push_bind(value)
                    .push(")");
            }
        }
        query.push("))");
    }
    if !parsed.label.is_empty() {
        query.push(
            r#" AND EXISTS (
                SELECT 1 FROM "IssueLabel" il JOIN "Label" l ON l."id" = il."labelId"
                WHERE il."issueId" = i."id" AND ("#,
        );
        for (index, value) in parsed.label.iter().enumerate() {
            if index > 0 {
                query.push(" OR ");
            }
            query
                .push(r#"l."id" = "#)
                .push_bind(value)
                .push(r#" OR lower(l."name") = lower("#)
                .push_bind(value)
                .push(")");
        }
        query.push("))");
    }
    if !parsed.project.is_empty() {
        query.push(
            r#" AND EXISTS (
                SELECT 1 FROM "Project" p
                WHERE p."id" = COALESCE(i."projectId", d."projectId") AND p."teamId" = d."teamId" AND ("#,
        );
        for (index, value) in parsed.project.iter().enumerate() {
            if index > 0 {
                query.push(" OR ");
            }
            query
                .push(r#"p."id" = "#)
                .push_bind(value)
                .push(r#" OR lower(p."name") = lower("#)
                .push_bind(value)
                .push(")");
        }
        query.push("))");
    }
    if let Some(expr) = fts_expr.as_ref() {
        query.push(" ORDER BY ");
        if let Some(number) = exact {
            query
                .push(r#"(d."kind" = 'issue' AND i."number" = "#)
                .push_bind(number)
                .push(") DESC NULLS LAST, ");
        }
        query
            .push("ts_rank(f.document, to_tsquery('simple', ")
            .push_bind(expr)
            .push(r#")) DESC, d."updatedAt" DESC,d."id" ASC"#);
    } else {
        query.push(r#" ORDER BY d."updatedAt" DESC,d."id" ASC"#);
    }
    if let Some(needle) = typo {
        use futures::TryStreamExt;
        let mut stream = query.build_query_as::<SearchRow>().fetch(db.reader());
        let mut matches = Vec::new();
        while let Some(row) = stream
            .try_next()
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
        {
            if row
                .title
                .split(|c: char| !c.is_alphanumeric() && c != '-' && c != '_' && c != '#')
                .any(|word| verk_domain::search_word_near(needle, word))
            {
                matches.push(row);
                if matches.len() >= lim as usize {
                    break;
                }
            }
        }
        return Ok(matches);
    }
    query.push(" LIMIT ").push_bind(lim);
    let rows: Vec<SearchRow> = query
        .build_query_as()
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows)
}

#[allow(clippy::too_many_arguments)]
pub async fn upsert_search_doc(
    db: &Database,
    team_id: &str,
    kind: &str,
    resource_id: &str,
    issue_id: Option<&str>,
    issue_number: Option<i64>,
    project_id: Option<&str>,
    creator_id: Option<&str>,
    assignee_id: Option<&str>,
    is_restricted: bool,
    title: &str,
    body: &str,
    archived_at: Option<i64>,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    upsert_search_doc_in_tx(
        &mut tx,
        team_id,
        kind,
        resource_id,
        issue_id,
        issue_number,
        project_id,
        creator_id,
        assignee_id,
        is_restricted,
        title,
        body,
        archived_at,
    )
    .await?;
    tx.commit().await
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn upsert_search_doc_in_tx(
    tx: &mut verk_db::WriteTx,
    team_id: &str,
    kind: &str,
    resource_id: &str,
    issue_id: Option<&str>,
    issue_number: Option<i64>,
    project_id: Option<&str>,
    creator_id: Option<&str>,
    assignee_id: Option<&str>,
    is_restricted: bool,
    title: &str,
    body: &str,
    archived_at: Option<i64>,
) -> DomainResult<()> {
    let now = now_ms();
    let existing: Option<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "SearchDocument" WHERE "teamId" = $1 AND "kind" = $2 AND "resourceId" = $3"#,
    )
    .bind(team_id)
    .bind(kind)
    .bind(resource_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let doc_id = if let Some((eid,)) = existing {
        sqlx::query(
            r#"
            UPDATE "SearchDocument"
            SET "issueId" = $1, "issueNumber" = $2, "projectId" = $3, "creatorId" = $4,
                "assigneeId" = $5, "isRestricted" = $6, "title" = $7, "body" = $8,
                "archivedAt" = $9, "updatedAt" = $10
            WHERE "id" = $11
            "#,
        )
        .bind(issue_id)
        .bind(issue_number)
        .bind(project_id)
        .bind(creator_id)
        .bind(assignee_id)
        .bind(if is_restricted { 1 } else { 0 })
        .bind(title)
        .bind(body)
        .bind(archived_at)
        .bind(now)
        .bind(&eid)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        eid
    } else {
        let fresh = new_id();
        sqlx::query(
            r#"
            INSERT INTO "SearchDocument"
                ("id", "teamId", "kind", "resourceId", "issueId", "issueNumber", "projectId",
                 "creatorId", "assigneeId", "isRestricted", "title", "body", "archivedAt",
                 "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
            "#,
        )
        .bind(&fresh)
        .bind(team_id)
        .bind(kind)
        .bind(resource_id)
        .bind(issue_id)
        .bind(issue_number)
        .bind(project_id)
        .bind(creator_id)
        .bind(assignee_id)
        .bind(if is_restricted { 1 } else { 0 })
        .bind(title)
        .bind(body)
        .bind(archived_at)
        .bind(now)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        fresh
    };

    // Trigger 6: sync full-text table inside the same write transaction
    sync_search_document_fts(tx.conn(), &doc_id, team_id, kind, title, body).await?;
    Ok(())
}

pub async fn remove_search_doc(
    db: &Database,
    team_id: &str,
    kind: &str,
    resource_id: &str,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let ids: Vec<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "SearchDocument" WHERE "teamId" = $1 AND "kind" = $2 AND "resourceId" = $3"#,
    )
    .bind(team_id)
    .bind(kind)
    .bind(resource_id)
    .fetch_all(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    for (doc_id,) in ids {
        remove_search_document_fts(tx.conn(), &doc_id).await?;
        sqlx::query(r#"DELETE FROM "SearchDocument" WHERE "id" = $1"#)
            .bind(&doc_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn search_index_health(db: &Database, team_id: &str) -> DomainResult<Value> {
    let (total, issue_documents, oldest_indexed_at): (i64, i64, Option<i64>) = sqlx::query_as(
        r#"
        SELECT COUNT(*),
               COALESCE(SUM(CASE WHEN "kind" = 'issue' THEN 1 ELSE 0 END), 0),
               MIN("updatedAt")
        FROM "SearchDocument" WHERE "teamId" = $1
        "#,
    )
    .bind(team_id)
    .fetch_one(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let (source_issues,): (i64,) =
        sqlx::query_as(r#"SELECT COUNT(*) FROM "Issue" WHERE "teamId" = $1"#)
            .bind(team_id)
            .fetch_one(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let (pending_jobs,): (i64,) = sqlx::query_as(
        r#"
        SELECT COUNT(*) FROM "BackgroundJob"
        WHERE "teamId" = $1 AND "kind" LIKE 'search.%' AND "status" IN ('queued', 'running')
        "#,
    )
    .bind(team_id)
    .fetch_one(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let by_kind: Vec<(String, i64)> = sqlx::query_as(
        r#"SELECT "kind", COUNT(*) FROM "SearchDocument" WHERE "teamId" = $1 GROUP BY "kind""#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let by_kind: Map<String, Value> = by_kind
        .into_iter()
        .map(|(kind, count)| (kind, Value::from(count)))
        .collect();
    Ok(serde_json::json!({
        "healthy": issue_documents >= source_issues,
        "total": total,
        "sourceIssues": source_issues,
        "indexedIssues": issue_documents,
        "byKind": by_kind,
        "oldestIndexedAt": oldest_indexed_at.map(ms_to_iso),
        "pendingJobs": pending_jobs,
    }))
}

pub async fn handle_search_event(db: &Database, event: &DomainEventRecord) -> DomainResult<()> {
    let Some(res_id) = event.resource_id.as_deref() else {
        return Ok(());
    };
    match event.event_type.as_str() {
        "issue.created" | "issue.updated" | "issue.archived" | "issue.restored" => {
            let row: Option<(
                i64,
                String,
                String,
                String,
                Option<String>,
                String,
                Option<String>,
                Option<i64>,
            )> = sqlx::query_as(
                r#"
                SELECT "number", "title", "description", "visibility", "projectId",
                       "creatorId", "assigneeId", "archivedAt"
                FROM "Issue" WHERE "id" = $1
                "#,
            )
            .bind(res_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

            if let Some((num, title, desc, vis, proj, creator, assignee, archived)) = row {
                upsert_search_doc(
                    db,
                    &event.team_id,
                    "issue",
                    res_id,
                    Some(res_id),
                    Some(num),
                    proj.as_deref(),
                    Some(&creator),
                    assignee.as_deref(),
                    vis == "RESTRICTED",
                    &title,
                    &desc,
                    archived,
                )
                .await?;
            }
        }
        "issue.deleted" => {
            remove_search_doc(db, &event.team_id, "issue", res_id).await?;
        }
        "comment.created" | "comment.updated" => {
            let row: Option<(
                String,
                String,
                i64,
                String,
                Option<String>,
                String,
                Option<String>,
                Option<i64>,
                String,
            )> = sqlx::query_as(
                r#"
                    SELECT c."body", i."id", i."number", i."title", i."projectId",
                           i."creatorId", i."assigneeId", i."archivedAt", i."visibility"
                    FROM "Comment" c JOIN "Issue" i ON i."id" = c."issueId"
                    WHERE c."id" = $1 AND i."teamId" = $2
                    "#,
            )
            .bind(res_id)
            .bind(&event.team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if let Some((
                body,
                issue_id,
                number,
                title,
                project_id,
                creator_id,
                assignee_id,
                archived_at,
                visibility,
            )) = row
            {
                upsert_search_doc(
                    db,
                    &event.team_id,
                    "comment",
                    res_id,
                    Some(&issue_id),
                    Some(number),
                    project_id.as_deref(),
                    Some(&creator_id),
                    assignee_id.as_deref(),
                    visibility == "RESTRICTED",
                    &title,
                    &body,
                    archived_at,
                )
                .await?;
            }
        }
        "comment.deleted" => {
            remove_search_doc(db, &event.team_id, "comment", res_id).await?;
        }
        "project.created" | "project.updated" => {
            let row: Option<(String, String, Option<i64>)> =
                sqlx::query_as(
                    r#"SELECT "name", "summary", "archivedAt" FROM "Project" WHERE "id" = $1 AND "teamId" = $2"#,
                )
                    .bind(res_id)
                    .bind(&event.team_id)
                    .fetch_optional(db.reader())
                    .await
                    .map_err(|e| DomainError::Internal(e.to_string()))?;
            if let Some((name, summary, archived_at)) = row {
                upsert_search_doc(
                    db,
                    &event.team_id,
                    "project",
                    res_id,
                    None,
                    None,
                    Some(res_id),
                    None,
                    None,
                    false,
                    &name,
                    &summary,
                    archived_at,
                )
                .await?;
            }
        }
        "project.deleted" => {
            remove_search_doc(db, &event.team_id, "project", res_id).await?;
        }
        "document.created" | "document.updated" | "document.archived" => {
            let row: Option<(String, String, Option<String>, Option<i64>)> = sqlx::query_as(
                r#"SELECT "title", "body", "projectId", "archivedAt" FROM "Document" WHERE "id" = $1 AND "teamId" = $2"#,
            )
            .bind(res_id)
            .bind(&event.team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if let Some((title, body, project_id, archived_at)) = row {
                upsert_search_doc(
                    db,
                    &event.team_id,
                    "doc",
                    res_id,
                    None,
                    None,
                    project_id.as_deref(),
                    event.actor_id.as_deref(),
                    None,
                    false,
                    &title,
                    &body,
                    archived_at,
                )
                .await?;
            }
        }
        "document.deleted" => {
            remove_search_doc(db, &event.team_id, "doc", res_id).await?;
        }
        _ => {}
    }
    Ok(())
}

pub async fn reindex_team(db: &Database, team_id: &str) -> DomainResult<usize> {
    let issues: Vec<(
        String,
        i64,
        String,
        String,
        String,
        Option<String>,
        String,
        Option<String>,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "number", "title", "description", "visibility", "projectId",
               "creatorId", "assigneeId", "archivedAt"
        FROM "Issue" WHERE "teamId" = $1
        "#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut count = issues.len();
    for (id, num, title, desc, vis, proj, creator, assignee, archived) in issues {
        upsert_search_doc(
            db,
            team_id,
            "issue",
            &id,
            Some(&id),
            Some(num),
            proj.as_deref(),
            Some(&creator),
            assignee.as_deref(),
            vis == "RESTRICTED",
            &title,
            &desc,
            archived,
        )
        .await?;
    }

    let comments: Vec<(
        String,
        String,
        String,
        i64,
        Option<String>,
        String,
        Option<String>,
        String,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        SELECT c."id", c."body", i."id", i."number", i."projectId", i."creatorId",
               i."assigneeId", i."visibility", i."archivedAt"
        FROM "Comment" c JOIN "Issue" i ON i."id" = c."issueId"
        WHERE i."teamId" = $1
        "#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    count += comments.len();
    for (
        id,
        body,
        issue_id,
        number,
        project_id,
        creator_id,
        assignee_id,
        visibility,
        archived_at,
    ) in comments
    {
        let (title,): (String,) = sqlx::query_as(r#"SELECT "title" FROM "Issue" WHERE "id" = $1"#)
            .bind(&issue_id)
            .fetch_one(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        upsert_search_doc(
            db,
            team_id,
            "comment",
            &id,
            Some(&issue_id),
            Some(number),
            project_id.as_deref(),
            Some(&creator_id),
            assignee_id.as_deref(),
            visibility == "RESTRICTED",
            &title,
            &body,
            archived_at,
        )
        .await?;
    }

    let projects: Vec<(String, String, String, Option<i64>)> = sqlx::query_as(
        r#"SELECT "id", "name", "summary", "archivedAt" FROM "Project" WHERE "teamId" = $1"#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    count += projects.len();
    for (id, name, summary, archived_at) in projects {
        upsert_search_doc(
            db,
            team_id,
            "project",
            &id,
            None,
            None,
            Some(&id),
            None,
            None,
            false,
            &name,
            &summary,
            archived_at,
        )
        .await?;
    }

    let documents: Vec<(String, String, String, Option<String>, Option<i64>)> = sqlx::query_as(
        r#"SELECT "id", "title", "body", "projectId", "archivedAt" FROM "Document" WHERE "teamId" = $1"#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    count += documents.len();
    for (id, title, body, project_id, archived_at) in documents {
        upsert_search_doc(
            db,
            team_id,
            "doc",
            &id,
            None,
            None,
            project_id.as_deref(),
            None,
            None,
            false,
            &title,
            &body,
            archived_at,
        )
        .await?;
    }

    let initiatives: Vec<(String, String)> =
        sqlx::query_as(r#"SELECT "id", "name" FROM "Initiative" WHERE "teamId" = $1"#)
            .bind(team_id)
            .fetch_all(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    count += initiatives.len();
    for (id, name) in initiatives {
        upsert_search_doc(
            db,
            team_id,
            "initiative",
            &id,
            None,
            None,
            None,
            None,
            None,
            false,
            &name,
            "",
            None,
        )
        .await?;
    }

    let cycles: Vec<(String, String, i64, i64, Option<i64>)> = sqlx::query_as(
        r#"SELECT "id", "name", "startDate", "endDate", "archivedAt" FROM "Cycle" WHERE "teamId" = $1"#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    count += cycles.len();
    for (id, name, start_date, end_date, archived_at) in cycles {
        let body = format!("{} to {}", ms_to_iso(start_date), ms_to_iso(end_date));
        upsert_search_doc(
            db,
            team_id,
            "cycle",
            &id,
            None,
            None,
            None,
            None,
            None,
            false,
            &name,
            &body,
            archived_at,
        )
        .await?;
    }

    let releases: Vec<(String, String, String, Option<i64>)> = sqlx::query_as(
        r#"SELECT "id", "name", "description", "archivedAt" FROM "Release" WHERE "teamId" = $1"#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    count += releases.len();
    for (id, name, description, archived_at) in releases {
        upsert_search_doc(
            db,
            team_id,
            "release",
            &id,
            None,
            None,
            None,
            None,
            None,
            false,
            &name,
            &description,
            archived_at,
        )
        .await?;
    }

    let customers: Vec<(String, String, String, Option<i64>)> = sqlx::query_as(
        r#"SELECT "id", "name", "domain", "archivedAt" FROM "Customer" WHERE "teamId" = $1"#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    count += customers.len();
    for (id, name, domain, archived_at) in customers {
        upsert_search_doc(
            db,
            team_id,
            "customer",
            &id,
            None,
            None,
            None,
            None,
            None,
            false,
            &name,
            &domain,
            archived_at,
        )
        .await?;
    }

    let people: Vec<(String, Option<String>, String)> = sqlx::query_as(
        r#"
        SELECT u."id", u."name", u."email"
        FROM "Membership" m JOIN "User" u ON u."id" = m."userId"
        WHERE m."teamId" = $1
        "#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    count += people.len();
    for (id, name, email) in people {
        let title = name.as_deref().unwrap_or(&email);
        upsert_search_doc(
            db, team_id, "person", &id, None, None, None, None, None, false, title, &email, None,
        )
        .await?;
    }

    let stale: Vec<(String, String)> = sqlx::query_as(
        r#"
        SELECT d."kind", d."resourceId"
        FROM "SearchDocument" d
        WHERE d."teamId" = $1 AND (
            (d."kind" = 'issue' AND NOT EXISTS (
                SELECT 1 FROM "Issue" i WHERE i."id" = d."resourceId" AND i."teamId" = d."teamId" AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" x WHERE x."issueId"=i.id AND x."purgedAt" IS NULL)
            )) OR
            (d."kind" = 'comment' AND NOT EXISTS (
                SELECT 1 FROM "Comment" c JOIN "Issue" i ON i."id" = c."issueId"
                WHERE c."id" = d."resourceId" AND i."teamId" = d."teamId" AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" x WHERE x."issueId"=i.id AND x."purgedAt" IS NULL)
            )) OR
            (d."kind" = 'project' AND NOT EXISTS (
                SELECT 1 FROM "Project" p WHERE p."id" = d."resourceId" AND p."teamId" = d."teamId"
            )) OR
            (d."kind" = 'doc' AND NOT EXISTS (
                SELECT 1 FROM "Document" x WHERE x."id" = d."resourceId" AND x."teamId" = d."teamId"
            )) OR
            (d."kind" = 'initiative' AND NOT EXISTS (
                SELECT 1 FROM "Initiative" n WHERE n."id" = d."resourceId" AND n."teamId" = d."teamId"
            )) OR
            (d."kind" = 'cycle' AND NOT EXISTS (
                SELECT 1 FROM "Cycle" c WHERE c."id" = d."resourceId" AND c."teamId" = d."teamId"
            )) OR
            (d."kind" = 'release' AND NOT EXISTS (
                SELECT 1 FROM "Release" r WHERE r."id" = d."resourceId" AND r."teamId" = d."teamId"
            )) OR
            (d."kind" = 'customer' AND NOT EXISTS (
                SELECT 1 FROM "Customer" c WHERE c."id" = d."resourceId" AND c."teamId" = d."teamId"
            )) OR
            (d."kind" = 'person' AND NOT EXISTS (
                SELECT 1 FROM "Membership" m WHERE m."userId" = d."resourceId" AND m."teamId" = d."teamId"
            ))
        )
        "#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    for (kind, resource_id) in stale {
        remove_search_doc(db, team_id, &kind, &resource_id).await?;
    }
    Ok(count)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SearchRepairResult {
    Repaired,
    Deleted,
    Unchanged,
}

struct CanonicalSearchDocument {
    issue_id: Option<String>,
    issue_number: Option<i64>,
    project_id: Option<String>,
    creator_id: Option<String>,
    assignee_id: Option<String>,
    is_restricted: bool,
    title: String,
    body: String,
    archived_at: Option<i64>,
}

/// Rebuilds one search row from its canonical resource under an explicit team scope.
/// The existing search and FTS rows are removed when the canonical resource no longer exists.
pub async fn repair_search_document(
    db: &Database,
    team_id: &str,
    kind: &str,
    resource_id: &str,
) -> DomainResult<SearchRepairResult> {
    let canonical = load_canonical_search_document(db, team_id, kind, resource_id).await?;
    let Some(doc) = canonical else {
        let existed: i64 = sqlx::query_scalar(
            r#"SELECT count(*) FROM "SearchDocument" WHERE "teamId" = $1 AND "kind" = $2 AND "resourceId" = $3"#,
        )
        .bind(team_id)
        .bind(kind)
        .bind(resource_id)
        .fetch_one(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        remove_search_doc(db, team_id, kind, resource_id).await?;
        return Ok(if existed == 0 {
            SearchRepairResult::Unchanged
        } else {
            SearchRepairResult::Deleted
        });
    };

    let current: Option<(
        Option<String>,
        Option<i64>,
        Option<String>,
        Option<String>,
        Option<String>,
        i64,
        String,
        String,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT d."issueId", d."issueNumber", d."projectId", d."creatorId", d."assigneeId",
               d."isRestricted", d."title", d."body", d."archivedAt",
               (SELECT count(*) FROM "SearchDocumentFts" f
                WHERE f.doc_id = d."id" AND f.team_id = d."teamId" AND f.kind = d."kind"
                  AND f.title = d."title" AND f.body = d."body")
        FROM "SearchDocument" d
        WHERE d."teamId" = $1 AND d."kind" = $2 AND d."resourceId" = $3
        "#,
    )
    .bind(team_id)
    .bind(kind)
    .bind(resource_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if current.as_ref().is_some_and(|row| {
        row.0 == doc.issue_id
            && row.1 == doc.issue_number
            && row.2 == doc.project_id
            && row.3 == doc.creator_id
            && row.4 == doc.assignee_id
            && (row.5 != 0) == doc.is_restricted
            && row.6 == doc.title
            && row.7 == doc.body
            && row.8 == doc.archived_at
            && row.9 == 1
    }) {
        return Ok(SearchRepairResult::Unchanged);
    }

    upsert_search_doc(
        db,
        team_id,
        kind,
        resource_id,
        doc.issue_id.as_deref(),
        doc.issue_number,
        doc.project_id.as_deref(),
        doc.creator_id.as_deref(),
        doc.assignee_id.as_deref(),
        doc.is_restricted,
        &doc.title,
        &doc.body,
        doc.archived_at,
    )
    .await?;
    Ok(SearchRepairResult::Repaired)
}

async fn load_canonical_search_document(
    db: &Database,
    team_id: &str,
    kind: &str,
    resource_id: &str,
) -> DomainResult<Option<CanonicalSearchDocument>> {
    let doc = match kind {
        "issue" => sqlx::query_as::<_, (i64, String, String, String, Option<String>, String, Option<String>, Option<i64>)>(
            r#"SELECT "number", "title", "description", "visibility", "projectId", "creatorId", "assigneeId", "archivedAt" FROM "Issue" WHERE "id" = $1 AND "teamId" = $2 AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" x WHERE x."issueId"="Issue".id AND x."purgedAt" IS NULL)"#,
        )
        .bind(resource_id)
        .bind(team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .map(|(number, title, body, visibility, project_id, creator_id, assignee_id, archived_at)| CanonicalSearchDocument {
            issue_id: Some(resource_id.to_string()), issue_number: Some(number), project_id,
            creator_id: Some(creator_id), assignee_id, is_restricted: visibility == "RESTRICTED",
            title, body, archived_at,
        }),
        "comment" => sqlx::query_as::<_, (String, String, String, i64, String, Option<String>, String, Option<String>, Option<i64>)>(
            r#"SELECT c."body", i."title", i."id", i."number", i."visibility", i."projectId", c."authorId", i."assigneeId", i."archivedAt" FROM "Comment" c JOIN "Issue" i ON i."id" = c."issueId" WHERE c."id" = $1 AND i."teamId" = $2 AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" x WHERE x."issueId"=i.id AND x."purgedAt" IS NULL)"#,
        )
        .bind(resource_id)
        .bind(team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .map(|(body, title, issue_id, number, visibility, project_id, creator_id, assignee_id, archived_at)| CanonicalSearchDocument {
            issue_id: Some(issue_id), issue_number: Some(number), project_id,
            creator_id: Some(creator_id), assignee_id, is_restricted: visibility == "RESTRICTED",
            title, body, archived_at,
        }),
        "project" => sqlx::query_as::<_, (String, String, Option<String>, Option<i64>)>(
            r#"SELECT "name", "summary", "leadId", "archivedAt" FROM "Project" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(resource_id).bind(team_id).fetch_optional(db.reader()).await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .map(|(title, body, lead, archived_at)| CanonicalSearchDocument { issue_id: None, issue_number: None, project_id: Some(resource_id.to_string()), creator_id: lead, assignee_id: None, is_restricted: false, title, body, archived_at }),
        "doc" | "document" => {
            sqlx::query_as::<_, (String, String, Option<String>, Option<String>, Option<i64>)>(
                r#"SELECT "title", "body", "projectId", "ownerId", "archivedAt" FROM "Document" WHERE "id" = $1 AND "teamId" = $2"#,
            )
        }
        .bind(resource_id).bind(team_id).fetch_optional(db.reader()).await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .map(|(title, body, project_id, owner, archived_at)| CanonicalSearchDocument { issue_id: None, issue_number: None, project_id, creator_id: owner, assignee_id: None, is_restricted: false, title, body, archived_at }),
        "initiative" => sqlx::query_as::<_, (String, String)>(
            r#"SELECT "name", "health" FROM "Initiative" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(resource_id).bind(team_id).fetch_optional(db.reader()).await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .map(|(title, body)| CanonicalSearchDocument { issue_id: None, issue_number: None, project_id: None, creator_id: None, assignee_id: None, is_restricted: false, title, body, archived_at: None }),
        "cycle" => sqlx::query_as::<_, (String, i64, i64, Option<i64>)>(
            r#"SELECT "name", "startDate", "endDate", "archivedAt" FROM "Cycle" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(resource_id).bind(team_id).fetch_optional(db.reader()).await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .map(|(title, start, end, archived_at)| CanonicalSearchDocument { issue_id: None, issue_number: None, project_id: None, creator_id: None, assignee_id: None, is_restricted: false, title, body: format!("{start} {end}"), archived_at }),
        "customer" => sqlx::query_as::<_, (String, String, String, Option<String>, Option<i64>)>(
            r#"SELECT "name", "domain", "tier", "ownerId", "archivedAt" FROM "Customer" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(resource_id).bind(team_id).fetch_optional(db.reader()).await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .map(|(title, domain, tier, owner, archived_at)| CanonicalSearchDocument { issue_id: None, issue_number: None, project_id: None, creator_id: owner, assignee_id: None, is_restricted: false, title, body: format!("{domain} {tier}"), archived_at }),
        "person" | "user" => sqlx::query_as::<_, (Option<String>, String)>(
            r#"SELECT u."name", u."email" FROM "Membership" m JOIN "User" u ON u."id" = m."userId" WHERE m."userId" = $1 AND m."teamId" = $2"#,
        )
        .bind(resource_id).bind(team_id).fetch_optional(db.reader()).await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .map(|(name, email)| CanonicalSearchDocument { issue_id: None, issue_number: None, project_id: None, creator_id: Some(resource_id.to_string()), assignee_id: None, is_restricted: false, title: name.unwrap_or_else(|| email.clone()), body: email, archived_at: None }),
        _ => return Err(DomainError::validation(format!("Unsupported search document kind: {kind}"))),
    };
    Ok(doc)
}
