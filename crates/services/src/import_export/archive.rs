use super::*;
use crate::jobs::{EnqueueJobInput, enqueue_job_tx};
use crate::reporting::csv_safe_cell;
use serde_json::json;
use std::io::{Cursor, Write};
use verk_domain::AuthVia;

const LIFETIME: i64 = 24 * 60 * 60 * 1000;
const LIMIT: usize = 25 * 1024 * 1024;

fn missing() -> DomainError {
    DomainError::not_found("Export unavailable or expired")
}
fn failed<E>(_: E) -> DomainError {
    DomainError::Internal("Cannot build team export".into())
}
fn key(team: &str, id: &str) -> String {
    format!("exports/linear/{team}/{id}.zip")
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn authorize(actor: &TeamActor) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    if actor.principal.via != AuthVia::Session {
        return Err(DomainError::forbidden(
            "A team administrator session is required",
        ));
    }
    Ok(())
}

pub async fn start(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    authorize(actor)?;
    let now = now_ms();
    let id = new_id();
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"INSERT INTO "LinearExportRun" ("id","teamId","workspaceId","userId","createdAt","expiresAt") VALUES ($1,$2,$3,$4,$5,$6)"#)
        .bind(&id).bind(&actor.team_id).bind(&actor.workspace_id).bind(&actor.principal.user_id)
        .bind(now).bind(now+LIFETIME).execute(tx.conn()).await.map_err(failed)?;
    let job = |kind: &str, when: i64| EnqueueJobInput {
        kind: kind.into(),
        payload: json!({"runId":id,"teamId":actor.team_id}),
        team_id: Some(actor.team_id.clone()),
        workspace_id: Some(actor.workspace_id.clone()),
        run_at_ms: Some(when),
        max_attempts: if kind == "export.linear" {
            Some(1)
        } else {
            None
        },
        dedupe_key: Some(format!("{kind}:{id}")),
    };
    let job_id = enqueue_job_tx(&mut tx, job("export.linear", now)).await?;
    enqueue_job_tx(&mut tx, job("export.linear.cleanup", now + LIFETIME)).await?;
    tx.commit().await?;
    Ok(json!({"runId":id,"jobId":job_id,"expiresAt":ms_to_iso(now+LIFETIME)}))
}

pub(super) async fn exists(db: &Database, team: &str, id: &str) -> DomainResult<bool> {
    let persisted: Option<String> =
        sqlx::query_scalar(r#"SELECT "teamId" FROM "LinearExportRun" WHERE "id"=$1"#)
            .bind(id)
            .fetch_optional(db.reader())
            .await
            .map_err(failed)?;
    if persisted.as_deref().is_some_and(|actual| actual != team) {
        return Err(missing());
    }
    Ok(persisted.is_some())
}

pub async fn list(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    authorize(actor)?;
    let rows:Vec<(String,String,i64,i64,Option<i64>,Option<String>)>=sqlx::query_as(r#"
        SELECT r."id",r."status",r."createdAt",r."expiresAt",p."size",p."sha256" FROM "LinearExportRun" r
        LEFT JOIN "LinearExportPart" p ON r."id"=p."runId" AND p."number"=1
        WHERE r."teamId"=$1 AND r."userId"=$2 AND r."workspaceId"=$3 AND r."expiresAt">$4 ORDER BY r."createdAt" DESC LIMIT 20"#)
        .bind(&actor.team_id).bind(&actor.principal.user_id).bind(&actor.workspace_id).bind(now_ms())
        .fetch_all(db.reader()).await.map_err(failed)?;
    Ok(
        json!({"exports":rows.into_iter().map(|(id,status,created,expires,size,sha256)|json!({
        "id":id,"status":status,"createdAt":ms_to_iso(created),"expiresAt":ms_to_iso(expires),"size":size,"sha256":sha256
    })).collect::<Vec<_>>()}),
    )
}

pub async fn download(
    db: &Database,
    storage: &FileStorage,
    actor: &TeamActor,
    id: &str,
) -> DomainResult<Vec<u8>> {
    authorize(actor)?;
    let hash:String=sqlx::query_scalar(r#"SELECT p."sha256" FROM "LinearExportRun" r JOIN "LinearExportPart" p ON p."runId"=r."id"
        WHERE r."id"=$1 AND r."teamId"=$2 AND r."workspaceId"=$3 AND r."userId"=$4 AND r."status"='completed' AND r."expiresAt">$5 AND p."number"=1"#)
        .bind(id).bind(&actor.team_id).bind(&actor.workspace_id).bind(&actor.principal.user_id).bind(now_ms())
        .fetch_optional(db.reader()).await.map_err(failed)?.ok_or_else(missing)?;
    let bytes = storage.get(&key(&actor.team_id, id)).await?;
    if hash != digest(&bytes) {
        return Err(DomainError::validation("Archive checksum mismatch"));
    }
    Ok(bytes)
}

pub(super) async fn expire(
    db: &Database,
    storage: &FileStorage,
    team: &str,
    id: &str,
) -> DomainResult<()> {
    let expires: i64 = sqlx::query_scalar(
        r#"SELECT "expiresAt" FROM "LinearExportRun" WHERE "id"=$1 AND "teamId"=$2"#,
    )
    .bind(id)
    .bind(team)
    .fetch_one(db.reader())
    .await
    .map_err(failed)?;
    if expires > now_ms() {
        return Err(DomainError::conflict("Export has not expired", None));
    }
    storage.delete(&key(team, id)).await?;
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"DELETE FROM "LinearExportRun" WHERE "id"=$1 AND "teamId"=$2"#)
        .bind(id)
        .bind(team)
        .execute(tx.conn())
        .await
        .map_err(failed)?;
    tx.commit().await
}

pub(super) async fn build(
    db: &Database,
    storage: &FileStorage,
    team: &str,
    id: &str,
) -> DomainResult<String> {
    let result = assemble(db, storage, team, id).await;
    if result.is_err() {
        let mut tx = db.begin_write().await?;
        sqlx::query(r#"UPDATE "LinearExportRun" SET "status"='failed',"finishedAt"=$1,"error"='Export failed' WHERE "id"=$2 AND "teamId"=$3 AND "status"='queued'"#)
        .bind(now_ms()).bind(id).bind(team).execute(tx.conn()).await.map_err(failed)?;
        tx.commit().await?;
    }
    result
}

async fn assemble(
    db: &Database,
    storage: &FileStorage,
    team: &str,
    id: &str,
) -> DomainResult<String> {
    // Read one consistent, administrator-authorized snapshot before doing file I/O.
    let mut snapshot = db.reader().begin().await.map_err(failed)?;
    let allowed: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(SELECT 1 FROM "LinearExportRun" r
        JOIN "Membership" m ON m."userId"=r."userId" AND m."teamId"=r."teamId"
        JOIN "User" u ON u."id"=m."userId" JOIN "Team" t ON t."id"=m."teamId"
        WHERE r."id"=$1 AND r."teamId"=$2 AND r."workspaceId"=t."workspaceId" AND r."expiresAt">$3
        AND r."status"='queued' AND m."role" IN ('ADMIN','OWNER') AND u."disabled"=0)"#,
    )
    .bind(id)
    .bind(team)
    .bind(now_ms())
    .fetch_one(&mut *snapshot)
    .await
    .map_err(failed)?;
    if !allowed {
        return Err(missing());
    }
    let issues:Vec<(String,i64,String,String,String,String)>=sqlx::query_as(r#"SELECT "id","number","title","description","status","priority" FROM "Issue" WHERE "teamId"=$1 AND "archivedAt" IS NULL ORDER BY "number""#)
        .bind(team).fetch_all(&mut *snapshot).await.map_err(failed)?;
    let docs:Vec<(String,String,String)>=sqlx::query_as(r#"SELECT d."id",d."title",d."body" FROM "Document" d JOIN "Team" t ON d."teamId"=t."id" AND d."workspaceId"=t."workspaceId" WHERE d."teamId"=$1 AND d."archivedAt" IS NULL ORDER BY d."id""#)
        .bind(team).fetch_all(&mut *snapshot).await.map_err(failed)?;
    let attachments:Vec<(String,String,String,String)>=sqlx::query_as(r#"SELECT a."id",a."name",a."url",a."issueId" FROM "Attachment" a JOIN "Issue" i ON i."id"=a."issueId" WHERE i."teamId"=$1 AND i."archivedAt" IS NULL ORDER BY a."id""#)
        .bind(team).fetch_all(&mut *snapshot).await.map_err(failed)?;
    let mut graph = json!({});
    for (kind, query) in [
        (
            "projects",
            r#"SELECT jsonb_build_object('id',id,'name',name,'summary',summary,'status',status,'start',"startDate",'target',"targetDate")::text FROM "Project" WHERE "teamId"=$1 AND "archivedAt" IS NULL ORDER BY id"#,
        ),
        (
            "cycles",
            r#"SELECT jsonb_build_object('id',id,'name',name,'number',number,'start',"startDate",'end',"endDate",'exceptions',"exceptionDates")::text FROM "Cycle" WHERE "teamId"=$1 AND "archivedAt" IS NULL ORDER BY number"#,
        ),
        (
            "labels",
            r#"SELECT DISTINCT jsonb_build_object('id',l.id,'name',l.name,'color',l.color,'group',l."group")::text FROM "Label" l JOIN "IssueLabel" il ON il."labelId"=l.id JOIN "Issue" i ON i.id=il."issueId" JOIN "Team" t ON t.id=i."teamId" AND t."workspaceId"=l."workspaceId" WHERE i."teamId"=$1 AND i."archivedAt" IS NULL AND (l."teamId" IS NULL OR l."teamId"=i."teamId") ORDER BY 1"#,
        ),
        (
            "issues",
            r#"SELECT jsonb_build_object('id',i.id,'number',i.number,'title',i.title,'description',i.description,'priority',i.priority,'status',i.status,'visibility',i.visibility,'estimate',i.estimate,'project',i."projectId",'parent',i."parentId",'cycle',i."cycleId",'start',i."startDate",'due',i."dueDate",'triage',i."triageAt",'labels',(SELECT coalesce(jsonb_agg("labelId"), '[]'::jsonb) FROM "IssueLabel" WHERE "issueId"=i.id))::text FROM "Issue" i WHERE "teamId"=$1 AND "archivedAt" IS NULL ORDER BY number"#,
        ),
        (
            "relations",
            r#"SELECT jsonb_build_object('from',r."fromIssueId",'to',r."toIssueId",'type',r.type)::text FROM "IssueRelation" r JOIN "Issue" i ON i.id=r."fromIssueId" JOIN "Issue" j ON j.id=r."toIssueId" AND i."teamId"=j."teamId" WHERE i."teamId"=$1 AND i."archivedAt" IS NULL AND j."archivedAt" IS NULL ORDER BY r.id"#,
        ),
        (
            "comments",
            r#"SELECT jsonb_build_object('id',c.id,'issue',c."issueId",'parent',c."parentId",'body',c.body,'author',coalesce(c."sourceAuthorName",u.name,'Imported author'),'created',c."createdAt",'resolved',c."resolvedAt")::text FROM "Comment" c JOIN "Issue" i ON i.id=c."issueId" JOIN "User" u ON u.id=c."authorId" WHERE i."teamId"=$1 AND i."archivedAt" IS NULL ORDER BY c."createdAt",c.id"#,
        ),
    ] {
        let rows: Vec<String> = sqlx::query_scalar(query)
            .bind(team)
            .fetch_all(&mut *snapshot)
            .await
            .map_err(failed)?;
        graph[kind] = Value::Array(
            rows.into_iter()
                .map(|v| serde_json::from_str(&v).map_err(failed))
                .collect::<DomainResult<Vec<_>>>()?,
        );
    }
    snapshot.commit().await.map_err(failed)?;

    let mut csv = csv::Writer::from_writer(Vec::new());
    csv.write_record(["ID", "Number", "Title", "Description", "Status", "Priority"])
        .map_err(failed)?;
    for (issue_id, number, title, description, status, priority) in &issues {
        csv.write_record([
            csv_safe_cell(issue_id),
            number.to_string(),
            csv_safe_cell(title),
            csv_safe_cell(description),
            csv_safe_cell(status),
            csv_safe_cell(priority),
        ])
        .map_err(failed)?;
    }
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let mut files = vec![];
    let mut size = 0;
    let opts =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut add = |path: String, bytes: &[u8], metadata: Value| -> DomainResult<()> {
        size += bytes.len();
        if size > LIMIT {
            return Err(DomainError::validation(
                "Export exceeds the local 25 MB limit",
            ));
        }
        zip.start_file(&path, opts).map_err(failed)?;
        zip.write_all(bytes).map_err(failed)?;
        files.push(
            json!({"path":path,"size":bytes.len(),"sha256":digest(bytes),"metadata":metadata}),
        );
        Ok(())
    };
    add(
        "issues.csv".into(),
        &csv.into_inner().map_err(failed)?,
        json!({"count":issues.len()}),
    )?;
    add(
        "team.json".into(),
        &serde_json::to_vec(&graph).map_err(failed)?,
        json!({}),
    )?;
    for (index, (doc, title, body)) in docs.iter().enumerate() {
        add(
            format!("documents/{index}.md"),
            body.as_bytes(),
            json!({"id":doc,"title":title}),
        )?;
    }
    let mut skipped = 0;
    for (index, (attachment, name, url, issue)) in attachments.iter().enumerate() {
        let Some(local) = url.strip_prefix("/api/files/") else {
            skipped += 1;
            continue;
        };
        if !local.starts_with(&format!("teams/{team}/")) {
            return Err(missing());
        }
        let bytes = storage.get(local).await?;
        // Old clients could supply an entire path as an attachment name.
        // Store only a portable display name. The ZIP path is always generated.
        let name = name
            .rsplit(['/', '\\'])
            .next()
            .map(str::trim)
            .filter(|v| {
                !matches!(*v, "" | "." | "..")
                    && !v.contains(':')
                    && !v.chars().any(char::is_control)
            })
            .map(str::to_owned)
            .unwrap_or_else(|| format!("attachment-{index}"));
        add(
            format!("attachments/{index}"),
            &bytes,
            json!({"id":attachment,"name":name,"issueId":issue}),
        )?;
    }
    let summary = json!({"issues":issues.len(),"documents":docs.len(),"attachments":attachments.len()-skipped,"externalAttachmentsSkipped":skipped});
    let manifest = json!({"version":2,"teamId":team,"runId":id,"summary":summary,"files":files});
    zip.start_file("manifest.json", opts).map_err(failed)?;
    zip.write_all(manifest.to_string().as_bytes())
        .map_err(failed)?;
    let bytes = zip.finish().map_err(failed)?.into_inner();
    let path = key(team, id);
    storage.put(&path, &bytes).await?;
    let hash = digest(&bytes);
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"UPDATE "LinearExportRun" SET "status"='completed',"phase"='done',"finishedAt"=$1
        WHERE "id"=$2 AND "teamId"=$3 AND "expiresAt">$4 AND "status"='queued'"#,
    )
    .bind(now_ms())
    .bind(id)
    .bind(team)
    .bind(now_ms())
    .execute(tx.conn())
    .await
    .map_err(failed)?;
    if result.rows_affected() != 1 {
        tx.rollback().await?;
        storage.delete(&path).await?;
        return Err(missing());
    }
    sqlx::query(r#"INSERT INTO "LinearExportPart" ("id","runId","number","phase","url","sha256","size","issueIds","documentIds","projectIds","summary")
        VALUES ($1,$2,1,'done',$3,$4,$5, $6,$7,'[]',$8)"#)
        .bind(new_id()).bind(id).bind(format!("/api/teams/{team}/export/linear/{id}")).bind(hash).bind(bytes.len() as i64)
        .bind(json!(issues.iter().map(|row|&row.0).collect::<Vec<_>>()).to_string())
        .bind(json!(docs.iter().map(|row|&row.0).collect::<Vec<_>>()).to_string())
        .bind(summary.to_string()).execute(tx.conn()).await.map_err(failed)?;
    tx.commit().await?;
    Ok(format!("/api/teams/{team}/export/linear/{id}"))
}
