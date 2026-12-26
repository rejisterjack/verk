//! One page per lease, so shutdown and pause never split a page from its checkpoint.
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
    skipped: usize,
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
        VALUES (?,?,?,'linear-import',?,?,'embedded','embedded',1,?,?,?)"#)
        .bind(&id).bind(&actor.workspace_id).bind(&actor.team_id).bind(&id).bind(encrypted)
        .bind(&actor.principal.user_id).bind(now).bind(now).execute(tx.conn()).await.map_err(storage_error)?;
    sqlx::query(r#"INSERT INTO "ImportRun"
        ("id","teamId","workspaceId","source","status","stage","cursor","counts","report","requestedById","createdAt","updatedAt")
        VALUES (?,?,?,'linear','queued','issues',?,?,?,?,?,?)"#)
        .bind(&id).bind(&actor.team_id).bind(&actor.workspace_id).bind(cursor.to_string())
        .bind(json!(Counts::default()).to_string())
        .bind(json!({"resources":["active issues"],"onExisting":"skip","pageSize":50}).to_string())
        .bind(&actor.principal.user_id).bind(now).bind(now).execute(tx.conn()).await.map_err(storage_error)?;
    tx.commit().await?;
    Ok(id)
}

async fn forget(tx: &mut verk_db::WriteTx, id: &str) -> DomainResult<()> {
    sqlx::query(
        r#"DELETE FROM "IntegrationCredential" WHERE "id"=? AND "provider"='linear-import'"#,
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
        WHERE "id"=? AND "teamId"=? AND "workspaceId"=? AND "source"='linear' AND "stage"='issues'"#)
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
        r#"UPDATE "ImportRun" SET "status"=?, "updatedAt"=?, "error"=NULL, "finishedAt"=?,
        "lockedBy"=NULL,"lockedAt"=NULL WHERE "id"=?"#,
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
    tx.commit().await
}

pub(super) async fn has_source(db: &Database, id: &str) -> DomainResult<bool> {
    sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "ImportRun" WHERE "id"=? AND "stage"='issues' AND "source"='linear')"#)
        .bind(id).fetch_one(db.reader()).await.map_err(storage_error)
}

pub async fn run_next(db: &Database, secrets: &SecretStore) -> DomainResult<()> {
    let id:Option<String>=sqlx::query_scalar(r#"SELECT "id" FROM "ImportRun" WHERE "source"='linear' AND "stage"='issues'
        AND ("status"='queued' OR ("status"='running' AND "lockedAt"<?)) ORDER BY "updatedAt","id" LIMIT 1"#)
        .bind(now_ms()-120_000).fetch_optional(db.reader()).await.map_err(storage_error)?;
    if let Some(id) = id {
        advance(db, secrets, &id).await?;
    }
    Ok(())
}

async fn fetch_page(key: &str, cursor: &Cursor) -> DomainResult<Value> {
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
    let mut response=client.post(ENDPOINT).header(reqwest::header::AUTHORIZATION,auth)
        .json(&json!({"query":QUERY,"variables":{"teamId":cursor.source_team_id,"after":cursor.after}}))
        .send().await.map_err(|_|fail())?;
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
        WHERE u."id"=? AND u."disabled"=0 AND t."id"=? AND t."workspaceId"=?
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
        UPDATE "ImportRun" SET "lockedBy"=?,"lockedAt"=?,"status"='running',"startedAt"=coalesce("startedAt",?),"updatedAt"=?
        WHERE "id"=? AND "source"='linear' AND "stage"='issues'
        AND ("status"='queued' OR ("status"='running' AND "lockedAt"<?))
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
        WHERE "id"=? AND "provider"='linear-import' AND "workspaceId"=? AND "teamId"=? AND "createdById"=?"#)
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

async fn commit_page(db: &Database, mut lease: Lease, body: Value) -> DomainResult<()> {
    let (rows, next) = decode_page(body, &lease.cursor)?;
    let mut tx = db.begin_write().await?;
    let owns:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "ImportRun" WHERE "id"=? AND "lockedBy"=? AND "status"='running')"#)
        .bind(&lease.id).bind(&lease.worker).fetch_one(tx.conn()).await.map_err(storage_error)?;
    if !owns {
        return Err(DomainError::conflict("Import state changed", None));
    }
    permitted(&mut tx, &lease.actor).await?;
    if let Some(ref end) = next {
        let seen:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "ImportCheckpoint" WHERE "runId"=? AND json_extract("streams",'$.after')=?)"#)
            .bind(&lease.id).bind(end).fetch_one(tx.conn()).await.map_err(storage_error)?;
        if seen {
            return Err(invalid_page());
        }
    }
    let (created, skipped, events) =
        apply_issue_batch(&mut tx, &lease.actor, &lease.id, &rows, None).await?;
    lease.counts.created += created;
    lease.counts.skipped += skipped;
    lease.counts.total += rows.len();
    let done = next.is_none();
    lease.cursor.pages += 1;
    lease.cursor.after = next;
    lease.cursor.complete = done;
    let cursor = json!(lease.cursor).to_string();
    let now = now_ms();
    sqlx::query(r#"INSERT INTO "ImportCheckpoint" ("id","teamId","workspaceId","runId","streams","checkedAt","sourceIssues","imported","createdAt")
        VALUES (?,?,?,?,?,?,?,?,?)"#)
        .bind(new_id()).bind(&lease.actor.team_id).bind(&lease.actor.workspace_id).bind(&lease.id)
        .bind(&cursor).bind(now).bind(lease.counts.total as i64).bind(lease.counts.created as i64).bind(now)
        .execute(tx.conn()).await.map_err(storage_error)?;
    sqlx::query(
        r#"UPDATE "ImportRun" SET "status"=?,"stage"=?,"cursor"=?,"counts"=?,"updatedAt"=?,
        "finishedAt"=?,"lockedBy"=NULL,"lockedAt"=NULL,"error"=NULL WHERE "id"=?"#,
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
        "finishedAt"=?,"updatedAt"=?,"lockedBy"=NULL,"lockedAt"=NULL WHERE "id"=? AND "lockedBy"=? AND "status"='running'"#)
        .bind(now).bind(now).bind(id).bind(worker).execute(tx.conn()).await.map_err(storage_error)?;
    tx.commit().await
}

pub(super) async fn advance(db: &Database, secrets: &SecretStore, id: &str) -> DomainResult<()> {
    let worker = new_id();
    let result = async {
        let lease = claim(db, id, &worker).await?;
        let key = secrets.decrypt(&lease.encrypted)?;
        let body = fetch_page(&key, &lease.cursor).await?;
        commit_page(db, lease, body).await
    }
    .await;
    if result.is_err() {
        fail(db, id, &worker).await?;
    }
    result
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
        let app = AppServices::initialize_in_memory().await.unwrap();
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
        let id = start(db, &app.secrets, &actor, "source", key)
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
        let replay = start(db, &app.secrets, &actor, "source", key)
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
        let run = start(db, &app.secrets, &actor, "source", "fixture")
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
