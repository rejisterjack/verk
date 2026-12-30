//! One page per lease, so shutdown and pause never split a page from its checkpoint.
use super::linear_media::Images;
use super::*;
use crate::{
    SecretStore,
    auth::{resolve_team_actor, resolve_workspace_role},
};
use serde_json::json;
use verk_domain::{AuthVia, Principal};

const QUERY: &str = include_str!("issues.graphql");
const ENDPOINT: &str = "https://api.linear.app/graphql";
const MAX_RESPONSE: usize = 8 * 1024 * 1024;

fn storage_error(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Linear import storage error".into())
}
fn invalid_page() -> DomainError {
    DomainError::validation("Invalid or incomplete Linear issue page")
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cursor {
    source_team_id: String,
    after: Option<String>,
    pages: usize,
    complete: bool,
}
#[derive(Serialize, Deserialize, Default)]
struct Counts {
    total: usize,
    created: usize,
    #[serde(default)]
    images: usize,
    skipped: usize,
    #[serde(default)]
    updated: usize,
    #[serde(default)]
    archived: usize,
    #[serde(default)]
    unresolved: usize,
}

#[derive(Deserialize)]
struct Node {
    id: String,
    title: String,
    description: Option<String>,
    priority: f64,
    state: State,
}
#[derive(Deserialize)]
struct State {
    #[serde(rename = "type")]
    kind: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page {
    nodes: Vec<Node>,
    page_info: PageInfo,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
    end_cursor: Option<String>,
}

fn decode_page(body: Value, cursor: &Cursor) -> DomainResult<(Vec<PlannedIssue>, Option<String>)> {
    if body
        .get("errors")
        .is_some_and(|errors| !errors.as_array().is_some_and(Vec::is_empty))
        || body.pointer("/data/team/id").and_then(Value::as_str) != Some(&cursor.source_team_id)
    {
        return Err(invalid_page());
    }
    let page: Page = serde_json::from_value(body["data"]["team"]["issues"].clone())
        .map_err(|_| invalid_page())?;
    if page.nodes.len() > 50 {
        return Err(invalid_page());
    }
    let next = if page.page_info.has_next_page {
        let value = page
            .page_info
            .end_cursor
            .filter(|s| !s.trim().is_empty() && s.len() <= 2048)
            .ok_or_else(invalid_page)?;
        if Some(&value) == cursor.after.as_ref() || page.nodes.is_empty() {
            return Err(invalid_page());
        }
        Some(value)
    } else {
        None
    };
    let mut ids = HashSet::new();
    let mut rows = Vec::new();
    for (index, node) in page.nodes.into_iter().enumerate() {
        let title = node.title.trim().to_owned();
        let description = node.description.unwrap_or_default();
        if title.is_empty()
            || title.chars().count() > MAX_TITLE_CHARS
            || description.chars().count() > MAX_DESCRIPTION_CHARS
            || !valid_id(&node.id)
            || !ids.insert(node.id.clone())
            || node.state.kind.is_empty()
        {
            return Err(invalid_page());
        }
        rows.push(PlannedIssue {
            row: index + 1,
            source_id: node.id,
            title,
            description,
            status: parse_imported_status(&node.state.kind).map_err(|_| invalid_page())?,
            priority: parse_imported_priority(&node.priority.to_string())
                .map_err(|_| invalid_page())?,
        });
    }
    Ok((rows, next))
}

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

async fn authorize(db: &Database, actor: &TeamActor) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    if actor.principal.via != AuthVia::Session {
        return Err(DomainError::forbidden(
            "A workspace administrator session is required",
        ));
    }
    resolve_workspace_role(
        db,
        &actor.principal.user_id,
        &actor.workspace_id,
        Role::Admin,
    )
    .await?;
    Ok(())
}

pub async fn start(
    db: &Database,
    secrets: &SecretStore,
    actor: &TeamActor,
    source_team_id: &str,
    api_key: &str,
) -> DomainResult<String> {
    authorize(db, actor).await?;
    if !valid_id(source_team_id)
        || api_key.is_empty()
        || api_key.len() > 512
        || !api_key.bytes().all(|byte| byte.is_ascii_graphic())
    {
        return Err(DomainError::validation(
            "Provide a Linear team ID and personal API key",
        ));
    }
    // A preflight fetch fails before storing a key or queuing work.
    let initial = Cursor {
        source_team_id: source_team_id.into(),
        after: None,
        pages: 0,
        complete: false,
    };
    decode_page(fetch_page(api_key, &initial).await?, &initial)?;
    enqueue_verified(db, secrets, actor, source_team_id, api_key).await
}

async fn enqueue_verified(
    db: &Database,
    secrets: &SecretStore,
    actor: &TeamActor,
    source_team_id: &str,
    api_key: &str,
) -> DomainResult<String> {
    authorize(db, actor).await?;
    let encrypted = secrets.encrypt(api_key)?;
    let id = new_id();
    let now = now_ms();
    let cursor = json!(Cursor {
        source_team_id: source_team_id.into(),
        after: None,
        pages: 0,
        complete: false
    });
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"INSERT INTO "IntegrationCredential"
        ("id","workspaceId","teamId","provider","name","ciphertext","iv","authTag","keyVersion","createdById","createdAt","updatedAt")
        VALUES ($1,$2,$3,'linear-import',$4,$5,'embedded','embedded',1,$6,$7,$8)"#)
        .bind(&id).bind(&actor.workspace_id).bind(&actor.team_id).bind(&id).bind(encrypted)
        .bind(&actor.principal.user_id).bind(now).bind(now).execute(tx.conn()).await.map_err(storage_error)?;
    sqlx::query(r#"INSERT INTO "ImportRun"
        ("id","teamId","workspaceId","source","status","stage","cursor","counts","report","requestedById","createdAt","updatedAt")
        VALUES ($1,$2,$3,'linear','queued','issues',$4,$5,$6,$7,$8,$9)"#)
        .bind(&id).bind(&actor.team_id).bind(&actor.workspace_id).bind(cursor.to_string())
        .bind(json!(Counts::default()).to_string())
        .bind(json!({"version":2,"sourceTeamId":source_team_id,"resources":["issues","archives","creator","assignee","parents","inline images"],"onExisting":"update unchanged targets","pageSize":50,"queryDigest":verk_domain::sha256_hex(QUERY)}).to_string())
        .bind(&actor.principal.user_id).bind(now).bind(now).execute(tx.conn()).await.map_err(storage_error)?;
    tx.commit().await?;
    db.notify_import();
    Ok(id)
}

async fn forget(tx: &mut verk_db::WriteTx, id: &str) -> DomainResult<()> {
    sqlx::query(
        r#"DELETE FROM "IntegrationCredential" WHERE "id"=$1 AND "provider"='linear-import'"#,
    )
    .bind(id)
    .execute(tx.conn())
    .await
    .map_err(storage_error)?;
    Ok(())
}

pub async fn control(db: &Database, actor: &TeamActor, id: &str, action: &str) -> DomainResult<()> {
    authorize(db, actor).await?;
    let mut tx = db.begin_write().await?;
    let status:String=sqlx::query_scalar(r#"SELECT "status" FROM "ImportRun"
        WHERE "id"=$1 AND "teamId"=$2 AND "workspaceId"=$3 AND "source"='linear' AND "stage"='issues'"#)
        .bind(id).bind(&actor.team_id).bind(&actor.workspace_id).fetch_optional(tx.conn()).await.map_err(storage_error)?
        .ok_or_else(||DomainError::not_found("Linear import not found"))?;
    let to = match (action, status.as_str()) {
        ("pause", "queued" | "running") => "paused",
        ("resume", "paused") | ("retry", "failed") => "queued",
        ("cancel", "queued" | "running" | "paused" | "failed") => "cancelled",
        _ => {
            return Err(DomainError::conflict(
                "Import action is invalid for its current state",
                None,
            ));
        }
    };
    let now = now_ms();
    sqlx::query(
        r#"UPDATE "ImportRun" SET "status"=$1, "updatedAt"=$2, "error"=NULL, "finishedAt"=$3,
        "lockedBy"=NULL,"lockedAt"=NULL WHERE "id"=$4"#,
    )
    .bind(to)
    .bind(now)
    .bind((to == "cancelled").then_some(now))
    .bind(id)
    .execute(tx.conn())
    .await
    .map_err(storage_error)?;
    if to == "cancelled" {
        forget(&mut tx, id).await?;
    }
    crate::reporting::actor_audit_tx(&mut tx, actor, "import.control", "ImportRun", id, action)
        .await?;
    tx.commit().await?;
    if to == "queued" {
        db.notify_import();
    }
    Ok(())
}

pub(super) async fn has_source(db: &Database, id: &str) -> DomainResult<bool> {
    sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "ImportRun" WHERE "id"=$1 AND "stage"='issues' AND "source"='linear')"#)
        .bind(id).fetch_one(db.reader()).await.map_err(storage_error)
}

pub async fn run_next(
    db: &Database,
    secrets: &SecretStore,
    files: &FileStorage,
) -> DomainResult<bool> {
    let id:Option<String>=sqlx::query_scalar(r#"SELECT "id" FROM "ImportRun" WHERE "source"='linear' AND "stage"='issues'
        AND ("status"='queued' OR ("status"='running' AND "lockedAt"<$1)) ORDER BY "updatedAt","id" LIMIT 1"#)
        .bind(now_ms()-120_000).fetch_optional(db.reader()).await.map_err(storage_error)?;
    if let Some(id) = id {
        advance(db, secrets, &id, files).await?;
        return Ok(true);
    }
    Ok(false)
}

async fn fetch_page(key: &str, cursor: &Cursor) -> DomainResult<Value> {
    request(
        key,
        QUERY,
        json!({"teamId":cursor.source_team_id,"after":cursor.after}),
    )
    .await
}
pub async fn discover(db: &Database, actor: &TeamActor, key: &str) -> DomainResult<Value> {
    authorize(db, actor).await?;
    if key.is_empty() || key.len() > 512 || !key.bytes().all(|v| v.is_ascii_graphic()) {
        return Err(DomainError::validation("Invalid Linear credential"));
    }
    let mut teams = Vec::new();
    let mut after = None::<String>;
    let mut seen = HashSet::new();
    let mut ids = HashSet::new();
    let mut org = None;
    loop {
        let page = request(
            key,
            include_str!("discovery.graphql"),
            json!({"after":after}),
        )
        .await?;
        if page
            .get("errors")
            .is_some_and(|e| !e.as_array().is_some_and(Vec::is_empty))
        {
            return Err(invalid_page());
        }
        let data = &page["data"];
        let current = data["organization"]["id"]
            .as_str()
            .ok_or_else(invalid_page)?;
        if org.as_deref().is_some_and(|o| o != current) {
            return Err(invalid_page());
        }
        org = Some(current.to_string());
        let nodes = data["teams"]["nodes"].as_array().ok_or_else(invalid_page)?;
        if nodes.len() > 50 || teams.len() + nodes.len() > 10000 {
            return Err(invalid_page());
        }
        for item in nodes {
            let id = item["id"]
                .as_str()
                .filter(|v| valid_id(v))
                .ok_or_else(invalid_page)?;
            if ids.insert(id.to_owned()) {
                teams.push(json!({"id":id,"name":item["name"],"key":item["key"],"archived":!item["archivedAt"].is_null()}))
            }
        }
        let info = &data["teams"]["pageInfo"];
        if !info["hasNextPage"].as_bool().ok_or_else(invalid_page)? {
            break;
        }
        let next = info["endCursor"]
            .as_str()
            .filter(|c| !c.is_empty() && c.len() <= 2048)
            .ok_or_else(invalid_page)?;
        if nodes.is_empty() || !seen.insert(next.to_string()) {
            return Err(invalid_page());
        }
        after = Some(next.to_owned());
    }
    Ok(json!({"organizationId":org,"teams":teams}))
}
async fn request(key: &str, query: &str, variables: Value) -> DomainResult<Value> {
    let fail = || {
        DomainError::Unavailable("Could not fetch Linear issues. Check access and retry.".into())
    };
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| fail())?;
    let mut auth = reqwest::header::HeaderValue::from_str(key).map_err(|_| fail())?;
    auth.set_sensitive(true);
    let mut response = client
        .post(ENDPOINT)
        .header(reqwest::header::AUTHORIZATION, auth)
        .json(&json!({"query":query,"variables":variables}))
        .send()
        .await
        .map_err(|_| fail())?;
    if !response.status().is_success() {
        return Err(fail());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| fail())? {
        if bytes.len() + chunk.len() > MAX_RESPONSE {
            return Err(invalid_page());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| invalid_page())
}

struct Lease {
    id: String,
    worker: String,
    actor: TeamActor,
    cursor: Cursor,
    counts: Counts,
    encrypted: String,
}

async fn permitted(tx: &mut verk_db::WriteTx, actor: &TeamActor) -> DomainResult<()> {
    let valid: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(
        SELECT 1 FROM "User" u JOIN "Membership" m ON m."userId"=u."id"
        JOIN "Team" t ON m."teamId"=t."id"
        JOIN "WorkspaceMember" w ON w."userId"=u."id" AND w."workspaceId"=t."workspaceId"
        WHERE u."id"=$1 AND u."disabled"=0 AND t."id"=$2 AND t."workspaceId"=$3
        AND m."role" IN ('ADMIN','OWNER') AND w."role" IN ('ADMIN','OWNER'))"#,
    )
    .bind(&actor.principal.user_id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .fetch_one(tx.conn())
    .await
    .map_err(storage_error)?;
    if !valid {
        return Err(DomainError::forbidden(
            "Import administrator access revoked",
        ));
    }
    Ok(())
}

async fn claim(db: &Database, id: &str, worker: &str) -> DomainResult<Lease> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let (user,team,workspace,cursor,counts):(String,String,String,String,String)=sqlx::query_as(r#"
        UPDATE "ImportRun" SET "lockedBy"=$1,"lockedAt"=$2,"status"='running',"startedAt"=coalesce("startedAt",$3),"updatedAt"=$4
        WHERE "id"=$5 AND "source"='linear' AND "stage"='issues'
        AND ("status"='queued' OR ("status"='running' AND "lockedAt"<$6))
        RETURNING "requestedById","teamId","workspaceId","cursor","counts""#)
        .bind(worker).bind(now).bind(now).bind(now).bind(id).bind(now-120_000)
        .fetch_optional(tx.conn()).await.map_err(storage_error)?
        .ok_or_else(||DomainError::conflict("Import is no longer queued",None))?;
    tx.commit().await?;
    let actor = resolve_team_actor(
        db,
        Principal {
            user_id: user,
            email: String::new(),
            name: None,
            via: AuthVia::Session,
            api_key_id: None,
            service_account_id: None,
            scopes: vec!["issues:write".into()],
        },
        &team,
        Role::Admin,
        None,
    )
    .await?;
    if actor.workspace_id != workspace || actor.team_id != team {
        return Err(DomainError::forbidden("Source team changed"));
    }
    let mut tx = db.begin_write().await?;
    permitted(&mut tx, &actor).await?;
    let encrypted:String=sqlx::query_scalar(r#"SELECT "ciphertext" FROM "IntegrationCredential"
        WHERE "id"=$1 AND "provider"='linear-import' AND "workspaceId"=$2 AND "teamId"=$3 AND "createdById"=$4"#)
        .bind(id).bind(workspace).bind(team).bind(&actor.principal.user_id)
        .fetch_one(tx.conn()).await.map_err(storage_error)?;
    tx.commit().await?;
    Ok(Lease {
        id: id.into(),
        worker: worker.into(),
        actor,
        encrypted,
        cursor: serde_json::from_str(&cursor).map_err(|_| invalid_page())?,
        counts: serde_json::from_str(&counts).map_err(|_| invalid_page())?,
    })
}

#[cfg(test)]
async fn commit_page(db: &Database, lease: Lease, body: Value) -> DomainResult<()> {
    store_page(db, lease, body, None, &mut Images::default()).await
}
async fn store_page(
    db: &Database,
    mut lease: Lease,
    body: Value,
    files: Option<&FileStorage>,
    media: &mut Images,
) -> DomainResult<()> {
    let (mut rows, next) = decode_page(body.clone(), &lease.cursor)?;
    let nodes = body["data"]["team"]["issues"]["nodes"]
        .as_array()
        .ok_or_else(invalid_page)?;
    let mut new_sources = HashSet::new();
    let mut reserved = HashMap::new();
    let mut attachments = HashMap::new();
    for row in &mut rows {
        let known:Option<String>=sqlx::query_scalar(r#"SELECT "targetId" FROM "SourceMapping" WHERE "workspaceId"=$1 AND source='linear' AND "resourceType"='issue' AND "sourceId"=$2"#).bind(&lease.actor.workspace_id).bind(&row.source_id).fetch_optional(db.reader()).await.map_err(storage_error)?;
        if known.is_none() {
            new_sources.insert(row.source_id.clone());
        }
        let id = known.unwrap_or_else(new_id);
        let parts = media.prepare(row, &lease.actor.team_id, &id);
        if let Some(store) = files {
            media.stage(store, &parts).await?;
        }
        attachments.insert(row.source_id.clone(), parts);
        reserved.insert(row.source_id.clone(), id);
    }
    let mut tx = db.begin_write().await?;
    let owns:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "ImportRun" WHERE "id"=$1 AND "lockedBy"=$2 AND "status"='running')"#)
        .bind(&lease.id).bind(&lease.worker).fetch_one(tx.conn()).await.map_err(storage_error)?;
    if !owns {
        return Err(DomainError::conflict("Import state changed", None));
    }
    permitted(&mut tx, &lease.actor).await?;
    if let Some(ref end) = next {
        let seen:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "ImportCheckpoint" WHERE "runId"=$1 AND ("streams"::jsonb->>'after')=$2)"#)
            .bind(&lease.id).bind(end).fetch_one(tx.conn()).await.map_err(storage_error)?;
        if seen {
            return Err(invalid_page());
        }
    }
    let (created, skipped, mut events) = apply_issue_batch(
        &mut tx,
        &lease.actor,
        &lease.id,
        &rows,
        None,
        Some(&reserved),
    )
    .await?;
    lease.counts.created += created;
    lease.counts.skipped += skipped;
    lease.counts.total += rows.len();
    for (node, row) in nodes.iter().zip(&rows) {
        if reconcile(
            &mut tx,
            &mut lease,
            node,
            row,
            new_sources.contains(&row.source_id),
            &mut events,
        )
        .await?
        {
            if files.is_some() {
                lease.counts.images += media
                    .persist(
                        &mut tx,
                        &lease.actor,
                        &reserved[&row.source_id],
                        attachments.remove(&row.source_id).unwrap_or_default(),
                    )
                    .await?;
            }
            if media.missed.contains(&row.source_id) {
                notice(
                    &mut tx,
                    &lease.id,
                    &row.source_id,
                    "Some images could not be copied. Source links retained.",
                )
                .await?;
            }
        }
    }
    resolve_parents(&mut tx, &lease, &mut events, next.is_none()).await?;
    lease.counts.unresolved = sqlx::query_scalar::<_, i64>(
        r#"SELECT count(DISTINCT "sourceId") FROM "ImportNotice" WHERE "runId"=$1"#,
    )
    .bind(&lease.id)
    .fetch_one(tx.conn())
    .await
    .map_err(storage_error)? as usize;
    let done = next.is_none();
    lease.cursor.pages += 1;
    lease.cursor.after = next;
    lease.cursor.complete = done;
    let cursor = json!(lease.cursor).to_string();
    let now = now_ms();
    sqlx::query(r#"INSERT INTO "ImportCheckpoint" ("id","teamId","workspaceId","runId","streams","checkedAt","sourceIssues","imported","createdAt")
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)"#)
        .bind(new_id()).bind(&lease.actor.team_id).bind(&lease.actor.workspace_id).bind(&lease.id)
        .bind(&cursor).bind(now).bind(lease.counts.total as i64).bind(lease.counts.created as i64).bind(now)
        .execute(tx.conn()).await.map_err(storage_error)?;
    sqlx::query(
        r#"UPDATE "ImportRun" SET "status"=$1,"stage"=$2,"cursor"=$3,"counts"=$4,"updatedAt"=$5,
        "finishedAt"=$6,"lockedBy"=NULL,"lockedAt"=NULL,"error"=NULL WHERE "id"=$7"#,
    )
    .bind(if done { "completed" } else { "queued" })
    .bind(if done { "done" } else { "issues" })
    .bind(cursor)
    .bind(json!(lease.counts).to_string())
    .bind(now)
    .bind(done.then_some(now))
    .bind(&lease.id)
    .execute(tx.conn())
    .await
    .map_err(storage_error)?;
    if done {
        crate::reporting::actor_audit_tx(
            &mut tx,
            &lease.actor,
            "import.completed",
            "ImportRun",
            &lease.id,
            "Linear issue reconciliation completed",
        )
        .await?;
        forget(&mut tx, &lease.id).await?;
    }
    tx.commit().await?;
    for event in events {
        run_without_effects(dispatch_domain_event(db, false, &event)).await;
    }
    Ok(())
}

async fn fail(db: &Database, id: &str, worker: &str) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"UPDATE "ImportRun" SET "status"='failed',"error"='Page failed. Check Linear access and administrator permissions, then retry.',
        "finishedAt"=$1,"updatedAt"=$2,"lockedBy"=NULL,"lockedAt"=NULL WHERE "id"=$3 AND "lockedBy"=$4 AND "status"='running'"#)
        .bind(now).bind(now).bind(id).bind(worker).execute(tx.conn()).await.map_err(storage_error)?;
    tx.commit().await
}

pub(super) async fn advance(
    db: &Database,
    secrets: &SecretStore,
    id: &str,
    files: &FileStorage,
) -> DomainResult<()> {
    let worker = new_id();
    let result = async {
        let lease = claim(db, id, &worker).await?;
        let key = secrets.decrypt(&lease.encrypted)?;
        let body = fetch_page(&key, &lease.cursor).await?;
        let (rows, _) = decode_page(body.clone(), &lease.cursor)?;
        let mut media = Images::fetch(&body, &key, &rows).await?;
        let result = store_page(db, lease, body, Some(files), &mut media).await;
        if result.is_err() {
            for key in media.written {
                let _ = files.delete(&key).await;
            }
        }
        result
    }
    .await;
    if result.is_err() {
        fail(db, id, &worker).await?;
    }
    result
}

async fn notice(
    tx: &mut verk_db::WriteTx,
    run: &str,
    source: &str,
    reason: &str,
) -> DomainResult<()> {
    sqlx::query(r#"INSERT INTO "ImportNotice"("runId","sourceId",reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING"#)
        .bind(run)
        .bind(source)
        .bind(reason)
        .execute(tx.conn())
        .await
        .map_err(storage_error)?;
    Ok(())
}
async fn reconcile(
    tx: &mut verk_db::WriteTx,
    lease: &mut Lease,
    node: &Value,
    row: &PlannedIssue,
    new: bool,
    events: &mut Vec<DomainEventRecord>,
) -> DomainResult<bool> {
    let actor = &lease.actor;
    let source = &row.source_id;
    let (id,mut rev,archived,local_deleted,previous,baseline,previous_team):(String,i64,bool,bool,Option<i64>,Option<i64>,Option<String>)=sqlx::query_as(
      r#"SELECT i.id,i.revision,i."archivedAt" IS NOT NULL,EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL),s."sourceUpdatedAt",s."localRevision",s."sourceTeamId"
       FROM "ImportMapping" m JOIN "Issue" i ON i.id=m."targetId" LEFT JOIN "LinearIssueSource" s ON s."issueId"=i.id
       WHERE m."runId"=$1 AND m."sourceId"=$2 AND i."teamId"=$3"#)
       .bind(&lease.id).bind(source).bind(&actor.team_id).fetch_one(tx.conn()).await.map_err(storage_error)?;
    let updated = node["updatedAt"]
        .as_str()
        .and_then(verk_domain::parse_iso_to_ms)
        .unwrap_or(0);
    if !new {
        if previous_team.as_deref() != Some(&lease.cursor.source_team_id) {
            notice(
                tx,
                &lease.id,
                source,
                "Existing mapping has no matching source baseline",
            )
            .await?;
            return Ok(false);
        }
        if previous.is_some_and(|at| at >= updated) {
            return Ok(false);
        }
        if local_deleted || baseline != Some(rev) {
            notice(tx, &lease.id, source, "Local issue changed or was deleted").await?;
            return Ok(false);
        }
        let patch = crate::issues::UpdateIssueInput {
            title: Some(row.title.clone()),
            description: Some(row.description.clone()),
            priority: Some(row.priority.clone()),
            status: Some(row.status.clone()),
            revision: Some(rev),
            ..Default::default()
        };
        events.push(crate::issues::import_patch_tx(tx, actor, &id, patch).await?);
        rev += 1;
        lease.counts.skipped = lease.counts.skipped.saturating_sub(1);
        lease.counts.updated += 1;
    }
    let trashed = node["trashed"] == true;
    let archive = trashed || !node["archivedAt"].is_null();
    if archive != archived {
        events.push(crate::issues::import_archive_tx(tx, actor, &id, archive).await?);
        if archive {
            lease.counts.archived += 1
        }
        rev += 1;
    }
    let creator = node["creator"]["displayName"]
        .as_str()
        .filter(|s| !s.trim().is_empty());
    sqlx::query(
        r#"UPDATE "Issue" SET "externalCreator"=COALESCE($1,"externalCreator") WHERE id=$2 AND "teamId"=$3"#,
    )
    .bind(creator)
    .bind(&id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage_error)?;
    let parent = node["parent"]["id"].as_str();
    if parent.is_some_and(|p| !valid_id(p)) {
        return Err(invalid_page());
    }
    sqlx::query(r#"INSERT INTO "LinearIssueSource"("teamId","sourceId","sourceTeamId","issueId","sourceUpdatedAt","localRevision",identifier,"creatorJson","assigneeJson","parentSourceId","parentPending",trashed)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,1,$11) ON CONFLICT("teamId","sourceId") DO UPDATE SET "sourceUpdatedAt"=excluded."sourceUpdatedAt","localRevision"=excluded."localRevision",identifier=excluded.identifier,"creatorJson"=excluded."creatorJson","assigneeJson"=excluded."assigneeJson","parentSourceId"=excluded."parentSourceId","parentPending"=1,trashed=excluded.trashed"#)
        .bind(&actor.team_id).bind(source).bind(&lease.cursor.source_team_id).bind(&id).bind(updated).bind(rev).bind(node["identifier"].as_str())
        .bind(node["creator"].to_string()).bind(node["assignee"].to_string()).bind(parent).bind(i64::from(trashed)).execute(tx.conn()).await.map_err(storage_error)?;
    sqlx::query(r#"UPDATE "SourceMapping" SET "sourceUpdatedAt"=$1,"updatedAt"=$2 WHERE source='linear' AND "workspaceId"=$3 AND "resourceType"='issue' AND "sourceId"=$4 AND "targetId"=$5"#)
        .bind(updated).bind(now_ms()).bind(&actor.workspace_id).bind(source).bind(&id).execute(tx.conn()).await.map_err(storage_error)?;
    Ok(true)
}
async fn resolve_parents(
    tx: &mut verk_db::WriteTx,
    lease: &Lease,
    events: &mut Vec<DomainEventRecord>,
    final_page: bool,
) -> DomainResult<()> {
    let actor = &lease.actor;
    let refs:Vec<(String,String,Option<String>,Option<String>,Option<String>,i64,i64)>=sqlx::query_as(
       r#"SELECT s."sourceId",s."issueId",s."parentSourceId",p."issueId",i."parentId",s."localRevision",i.revision
        FROM "LinearIssueSource" s JOIN "Issue" i ON i.id=s."issueId" AND i."teamId"=s."teamId" LEFT JOIN "LinearIssueSource" p ON p."teamId"=s."teamId" AND p."sourceId"=s."parentSourceId"
        WHERE s."teamId"=$1 AND s."sourceTeamId"=$2 AND s."parentPending"=1 AND ($3 OR p."issueId" IS NOT NULL OR s."parentSourceId" IS NULL) ORDER BY s."sourceId""#)
       .bind(&actor.team_id).bind(&lease.cursor.source_team_id).bind(final_page).fetch_all(tx.conn()).await.map_err(storage_error)?;
    for (source, id, external, parent, current, baseline, mut revision) in refs {
        if external.is_some() && parent.is_none() {
            notice(
                tx,
                &lease.id,
                &source,
                "Parent unavailable in selected team",
            )
            .await?;
            continue;
        }
        if baseline != revision {
            notice(tx, &lease.id, &source, "Local hierarchy was edited").await?;
            continue;
        }
        if current != parent {
            let patch = crate::issues::UpdateIssueInput {
                revision: Some(revision),
                parent_id: Some(parent),
                ..Default::default()
            };
            sqlx::query("SAVEPOINT import_parent")
                .execute(tx.conn())
                .await
                .map_err(storage_error)?;
            match crate::issues::import_patch_tx(tx, actor, &id, patch).await {
                Ok(event) => {
                    sqlx::query("RELEASE import_parent")
                        .execute(tx.conn())
                        .await
                        .map_err(storage_error)?;
                    events.push(event);
                    revision += 1
                }
                Err(DomainError::NotFound(_) | DomainError::Validation(_)) => {
                    sqlx::query("ROLLBACK TO import_parent")
                        .execute(tx.conn())
                        .await
                        .map_err(storage_error)?;
                    sqlx::query("RELEASE import_parent")
                        .execute(tx.conn())
                        .await
                        .map_err(storage_error)?;
                    notice(tx, &lease.id, &source, "Invalid or archived parent").await?;
                    continue;
                }
                Err(e) => return Err(e),
            }
        }
        sqlx::query(r#"UPDATE "LinearIssueSource" SET "parentPending"=0,"localRevision"=$1 WHERE "teamId"=$2 AND "issueId"=$3"#)
            .bind(revision).bind(&actor.team_id).bind(&id).execute(tx.conn()).await.map_err(storage_error)?;
    }
    Ok(())
}

pub async fn report(db: &Database, actor: &TeamActor, id: &str) -> DomainResult<Value> {
    authorize(db, actor).await?;
    let manifest:String=sqlx::query_scalar(r#"SELECT report FROM "ImportRun" WHERE id=$1 AND "teamId"=$2 AND "workspaceId"=$3 AND source='linear'"#)
        .bind(id).bind(&actor.team_id).bind(&actor.workspace_id).fetch_optional(db.reader()).await.map_err(storage_error)?.ok_or_else(||DomainError::not_found("Import unavailable"))?;
    let issues: Vec<(String, String)> = sqlx::query_as(
        r#"SELECT "sourceId",reason FROM "ImportNotice" WHERE "runId"=$1 ORDER BY "sourceId",reason LIMIT 500"#,
    )
    .bind(id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_error)?;
    let checkpoints:Vec<(i64,i64,i64)>=sqlx::query_as(r#"SELECT "checkedAt","sourceIssues",imported FROM "ImportCheckpoint" WHERE "runId"=$1 AND "teamId"=$2 ORDER BY "checkedAt" DESC LIMIT 100"#).bind(id).bind(&actor.team_id).fetch_all(db.reader()).await.map_err(storage_error)?;
    Ok(
        json!({"manifest":serde_json::from_str::<Value>(&manifest).unwrap_or_default(),"notices":issues.into_iter().map(|(id,reason)|json!({"id":id,"reason":reason})).collect::<Vec<_>>(),"checkpoints":checkpoints.into_iter().map(|(at,total,created)|json!({"at":ms_to_iso(at),"total":total,"created":created})).collect::<Vec<_>>()}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        AppServices,
        auth::{authenticate_session, register_user},
        teams::{CreateTeamInput, create_team},
    };
    async fn setup() -> (AppServices, TeamActor) {
        let app = AppServices::initialize_test().await.unwrap();
        let registered = register_user(
            &app.db,
            "Importer",
            "importer@example.test",
            "test-password",
        )
        .await
        .unwrap();
        let principal = authenticate_session(&app.db, &registered.session_token)
            .await
            .unwrap();
        let team = create_team(
            &app.db,
            &principal,
            CreateTeamInput {
                name: "Local".into(),
                key: Some("LOC".into()),
                slug: None,
                workspace_id: None,
            },
        )
        .await
        .unwrap();
        let actor = resolve_team_actor(&app.db, principal, &team.id, Role::Admin, None)
            .await
            .unwrap();
        (app, actor)
    }
    fn page(id: &str, after: Option<&str>) -> Value {
        json!({"data":{"team":{"id":"source","issues":{
            "nodes":[{"id":id,"title":"Migrated issue","description":null,"priority":2.0,"state":{"type":"started"}}],
            "pageInfo":{"hasNextPage":after.is_some(),"endCursor":after}
        }}}})
    }
    #[tokio::test]
    async fn pages_commit_atomically_and_pause_invalidates_inflight_work() {
        let (app, actor) = setup().await;
        let db = &app.db;
        let key = "private-fixture-key";
        let id = enqueue_verified(db, &app.secrets, &actor, "source", key)
            .await
            .unwrap();
        let first = claim(db, &id, "first").await.unwrap();
        assert_ne!(first.encrypted, key);
        assert_eq!(app.secrets.decrypt(&first.encrypted).unwrap(), key);
        assert!(claim(db, &id, "racer").await.is_err());
        commit_page(db, first, page("a", Some("boundary")))
            .await
            .unwrap();
        let second = claim(db, &id, "second").await.unwrap();
        assert_eq!(second.cursor.after.as_deref(), Some("boundary"));
        control(db, &actor, &id, "pause").await.unwrap();
        assert!(commit_page(db, second, page("b", None)).await.is_err());
        fail(db, &id, "second").await.unwrap();
        let report = list_import_runs(db, &actor).await.unwrap();
        assert_eq!(report[0]["status"], "paused");
        assert_eq!(report[0]["counts"]["created"], 1);
        assert!(!json!(report).to_string().contains(key));
        control(db, &actor, &id, "resume").await.unwrap();
        let third = claim(db, &id, "third").await.unwrap();
        assert!(
            commit_page(db, third, page("b", Some("boundary")))
                .await
                .is_err()
        );
        fail(db, &id, "third").await.unwrap();
        control(db, &actor, &id, "retry").await.unwrap();
        let final_page = claim(db, &id, "last").await.unwrap();
        commit_page(db, final_page, page("b", None)).await.unwrap();
        let runs = list_import_runs(db, &actor).await.unwrap();
        assert_eq!(runs[0]["status"], "completed");
        assert_eq!(runs[0]["counts"]["created"], 2);
        let replay = enqueue_verified(db, &app.secrets, &actor, "source", key)
            .await
            .unwrap();
        commit_page(
            db,
            claim(db, &replay, "again").await.unwrap(),
            page("a", None),
        )
        .await
        .unwrap();
        let count: i64 = sqlx::query_scalar(
            r#"SELECT count(*) FROM "Issue" i JOIN "WorkflowStatus" w ON w."id"=i."workflowStatusId"
          WHERE i."priority"='HIGH' AND i."status"='IN_PROGRESS' AND w."type"='started'"#,
        )
        .fetch_one(db.reader())
        .await
        .unwrap();
        assert_eq!(count, 2);
        let remaining: i64 = sqlx::query_scalar(r#"SELECT count(*) FROM "IntegrationCredential""#)
            .fetch_one(db.reader())
            .await
            .unwrap();
        assert_eq!(remaining, 0);
    }
    #[tokio::test]
    async fn revoked_admin_cannot_commit_and_cancel_discards_credentials() {
        let (app, mut actor) = setup().await;
        let db = &app.db;
        actor.role = Role::Member;
        assert!(
            start(db, &app.secrets, &actor, "source", "fixture")
                .await
                .is_err()
        );
        actor.role = Role::Owner;
        let run = enqueue_verified(db, &app.secrets, &actor, "source", "fixture")
            .await
            .unwrap();
        let lease = claim(db, &run, "worker").await.unwrap();
        let mut tx = db.begin_write().await.unwrap();
        sqlx::query(r#"UPDATE "Membership" SET "role"='MEMBER'"#)
            .execute(tx.conn())
            .await
            .unwrap();
        tx.commit().await.unwrap();
        assert!(matches!(
            commit_page(db, lease, page("a", None)).await,
            Err(DomainError::Forbidden(_))
        ));
        let mut tx = db.begin_write().await.unwrap();
        sqlx::query(r#"UPDATE "Membership" SET "role"='OWNER'"#)
            .execute(tx.conn())
            .await
            .unwrap();
        tx.commit().await.unwrap();
        control(db, &actor, &run, "cancel").await.unwrap();
        assert!(claim(db, &run, "later").await.is_err());
        let remaining:i64=sqlx::query_scalar(r#"SELECT (SELECT count(*) FROM "Issue")+(SELECT count(*) FROM "IntegrationCredential")"#).fetch_one(db.reader()).await.unwrap();
        assert_eq!(remaining, 0);
    }
}
