//! Restore portable team snapshots without extracting user-controlled paths.
use super::*;
use serde_json::json;
use std::io::{Cursor, Read};

use crate::entitlements::{Resource, account};
const LIMIT: usize = 25 * 1024 * 1024;
fn invalid() -> DomainError {
    DomainError::validation("Invalid, unsupported or incomplete Verk archive")
}
fn storage(_: sqlx::Error) -> DomainError {
    DomainError::validation("Archive contains incompatible records")
}
fn string<'a>(row: &'a Value, key: &str) -> DomainResult<&'a str> {
    row[key].as_str().ok_or_else(invalid)
}
fn rows<'a>(row: &'a Value, key: &str) -> DomainResult<&'a [Value]> {
    row[key].as_array().map(Vec::as_slice).ok_or_else(invalid)
}
fn hash(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}
struct Part {
    meta: Value,
    data: Vec<u8>,
}
struct Archive {
    graph: Value,
    docs: Vec<Part>,
    attachments: Vec<Part>,
    external: u64,
}

fn unpack(bytes: &[u8]) -> DomainResult<Archive> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| invalid())?;
    if zip.len() > 10002 || bytes.len() > LIMIT {
        return Err(invalid());
    }
    let mut entries = HashMap::new();
    let mut remaining = LIMIT;
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).map_err(|_| invalid())?;
        if file.enclosed_name().is_none()
            || !file.is_file()
            || file.size() > remaining as u64
            || file.compression() != zip::CompressionMethod::Stored
        {
            return Err(invalid());
        }
        let path = file.name().to_string();
        let mut data = Vec::new();
        (&mut file)
            .take(remaining as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|_| invalid())?;
        remaining = remaining.checked_sub(data.len()).ok_or_else(invalid)?;
        if entries.insert(path, data).is_some() {
            return Err(invalid());
        }
    }
    let manifest: Value =
        serde_json::from_slice(&entries.remove("manifest.json").ok_or_else(invalid)?)
            .map_err(|_| invalid())?;
    if manifest["version"] != 2 {
        return Err(invalid());
    }
    let mut docs = Vec::new();
    let mut attachments = Vec::new();
    let mut graph = None;
    for entry in rows(&manifest, "files")? {
        let path = string(entry, "path")?;
        let data = entries.remove(path).ok_or_else(invalid)?;
        if entry["size"].as_u64() != Some(data.len() as u64)
            || string(entry, "sha256")? != hash(&data)
        {
            return Err(invalid());
        }
        let part = Part {
            meta: entry["metadata"].clone(),
            data,
        };
        match path {
            "team.json" => {
                graph = Some(serde_json::from_slice::<Value>(&part.data).map_err(|_| invalid())?)
            }
            "issues.csv" => {}
            name if name.starts_with("documents/") => docs.push(part),
            name if name.starts_with("attachments/") => attachments.push(part),
            _ => return Err(invalid()),
        }
    }
    if !entries.is_empty() {
        return Err(invalid());
    }
    let graph = graph.ok_or_else(invalid)?;
    if rows(&graph, "issues")?.len() > 10000 || rows(&graph, "comments")?.len() > 50000 {
        return Err(invalid());
    }
    Ok(Archive {
        graph,
        docs,
        attachments,
        external: manifest["summary"]["externalAttachmentsSkipped"]
            .as_u64()
            .unwrap_or(0),
    })
}

pub async fn restore(
    db: &Database,
    files: &FileStorage,
    actor: &TeamActor,
    bytes: Vec<u8>,
    confirm: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Owner)?;
    if actor.principal.via != verk_domain::AuthVia::Session {
        return Err(DomainError::forbidden("Sign in as a team owner"));
    }
    let digest = hash(&bytes);
    if confirm.is_some_and(|v| v != digest) {
        return Err(DomainError::conflict("Select the previewed archive", None));
    }
    let archive = tokio::task::spawn_blocking(move || unpack(&bytes))
        .await
        .map_err(|_| invalid())??;
    let mut written = Vec::new();
    let apply = confirm.is_some();
    let result = restore_inner(db, files, actor, &archive, &digest, apply, &mut written).await;
    if result.is_err() || result.as_ref().is_ok_and(|v| v["replayed"] == true) {
        for key in written {
            let _ = files.delete(&key).await;
        }
    }
    result
}

async fn restore_inner(
    db: &Database,
    files: &FileStorage,
    actor: &TeamActor,
    archive: &Archive,
    digest: &str,
    apply: bool,
    written: &mut Vec<String>,
) -> DomainResult<Value> {
    let g = &archive.graph;
    let team = &actor.team_id;
    let ws = &actor.workspace_id;
    let user = &actor.principal.user_id;
    let mut reserved = HashMap::new();
    for row in rows(g, "issues")? {
        reserved.insert(string(row, "id")?, new_id());
    }
    let mut staged = Vec::new();
    for part in &archive.attachments {
        let issue = reserved
            .get(string(&part.meta, "issueId")?)
            .ok_or_else(invalid)?;
        let id = new_id();
        let key = format!("teams/{team}/issues/{issue}/{id}.bin");
        if apply {
            written.push(key.clone());
            files.put(&key, &part.data).await?;
        }
        staged.push((id, key));
    }
    let mut tx = db.begin_write().await?;
    let allowed:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Membership" m JOIN "Team" t ON t.id=m."teamId" JOIN "User" u ON u.id=m."userId" WHERE m."teamId"=$1 AND m."userId"=$2 AND m.role='OWNER' AND t."workspaceId"=$3 AND u.disabled=0)"#)
        .bind(team).bind(user).bind(ws).fetch_one(tx.conn()).await.map_err(storage)?;
    if !allowed {
        return Err(DomainError::forbidden("Owner access required"));
    }
    let prior:Option<String>=sqlx::query_scalar(r#"SELECT "payloadJson" FROM "EffectReceipt" WHERE "workspaceId"=$1 AND "effectKind"='archive.restore' AND "dedupeKey"=$2"#)
       .bind(ws).bind(format!("{team}:{digest}")).fetch_optional(tx.conn()).await.map_err(storage)?;
    if let Some(prior) = prior {
        tx.commit().await?;
        let mut report: Value = serde_json::from_str(&prior).map_err(|_| invalid())?;
        report["replayed"] = json!(true);
        return Ok(report);
    }
    let occupied:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Issue" WHERE "teamId"=$1 UNION ALL SELECT 1 FROM "Document" WHERE "teamId"=$1 UNION ALL SELECT 1 FROM "Project" WHERE "teamId"=$1 UNION ALL SELECT 1 FROM "Cycle" WHERE "teamId"=$1)"#)
       .bind(team).fetch_one(tx.conn()).await.map_err(storage)?;
    if occupied {
        return Err(DomainError::conflict(
            "Choose an empty team for restore",
            None,
        ));
    }
    let now = now_ms();
    let mut projects = HashMap::new();
    let mut cycles = HashMap::new();
    let mut labels = HashMap::new();
    let mut issues = HashMap::new();
    let mut events = Vec::new();
    let mut unresolved = 0usize;
    for p in rows(g, "projects")? {
        let id = new_id();
        sqlx::query(r#"INSERT INTO "Project"(id,"teamId","workspaceId",name,summary,status,"startDate","targetDate","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)"#)
            .bind(&id).bind(team).bind(ws).bind(string(p,"name")?).bind(string(p,"summary")?).bind(string(p,"status")?).bind(p["start"].as_i64()).bind(p["target"].as_i64()).bind(now).bind(now)
            .execute(tx.conn()).await.map_err(storage)?;
        crate::views_search::upsert_search_doc_in_tx(
            &mut tx,
            team,
            "project",
            &id,
            None,
            None,
            Some(&id),
            None,
            None,
            false,
            string(p, "name")?,
            string(p, "summary")?,
            None,
        )
        .await?;
        if projects.insert(string(p, "id")?, id).is_some() {
            return Err(invalid());
        }
    }
    for c in rows(g, "cycles")? {
        let id = new_id();
        sqlx::query(r#"INSERT INTO "Cycle"(id,"teamId",name,number,"startDate","endDate","isActive","exceptionDates","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,0,$7,$8,$9)"#)
           .bind(&id).bind(team).bind(string(c,"name")?).bind(c["number"].as_i64()).bind(c["start"].as_i64()).bind(c["end"].as_i64()).bind(string(c,"exceptions")?).bind(now).bind(now)
           .execute(tx.conn()).await.map_err(storage)?;
        if cycles.insert(string(c, "id")?, id).is_some() {
            return Err(invalid());
        }
    }
    for l in rows(g, "labels")? {
        let id:String=sqlx::query_scalar(r#"INSERT INTO "Label"(id,"teamId","workspaceId",name,color,"group","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT("workspaceId","teamId",name) DO UPDATE SET name=excluded.name RETURNING id"#)
          .bind(new_id()).bind(team).bind(ws).bind(string(l,"name")?).bind(string(l,"color")?).bind(l["group"].as_str()).bind(now).bind(now)
          .fetch_one(tx.conn()).await.map_err(storage)?;
        if labels.insert(string(l, "id")?, id).is_some() {
            return Err(invalid());
        }
    }
    let mut parents = HashMap::new();
    for row in rows(g, "issues")? {
        let source = string(row, "id")?;
        let number = row["number"]
            .as_i64()
            .filter(|n| *n > 0 && *n < 1_000_000_000)
            .ok_or_else(invalid)?;
        let counter =
            sqlx::query(r#"UPDATE "Team" SET "issueCounter"=$1 WHERE id=$2 AND "issueCounter"<$3"#)
                .bind(number - 1)
                .bind(team)
                .bind(number)
                .execute(tx.conn())
                .await
                .map_err(storage)?;
        if counter.rows_affected() != 1 {
            return Err(invalid());
        }
        let project = row["project"]
            .as_str()
            .and_then(|x| projects.get(x))
            .cloned();
        let cycle = row["cycle"].as_str().and_then(|x| cycles.get(x)).cloned();
        unresolved += usize::from(!row["project"].is_null() && project.is_none())
            + usize::from(!row["cycle"].is_null() && cycle.is_none());
        let label_ids = rows(row, "labels")?
            .iter()
            .map(|v| {
                v.as_str()
                    .and_then(|x| labels.get(x))
                    .cloned()
                    .ok_or_else(invalid)
            })
            .collect::<DomainResult<Vec<_>>>()?;
        let (id, event) = crate::issues::create_issue_with_id_tx(
            &mut tx,
            actor,
            crate::issues::CreateIssueInput {
                title: string(row, "title")?.to_owned(),
                description: Some(string(row, "description")?.to_owned()),
                priority: Some(string(row, "priority")?.to_owned()),
                status: Some(string(row, "status")?.to_owned()),
                visibility: Some(string(row, "visibility")?.to_owned()),
                estimate: Some(string(row, "estimate")?.to_owned()),
                project_id: project,
                cycle_id: cycle,
                start_date: row["start"].as_i64().map(ms_to_iso),
                due_date: row["due"].as_i64().map(ms_to_iso),
                label_ids: Some(label_ids),
                to_triage: Some(!row["triage"].is_null()),
                ..Default::default()
            },
            reserved[source].clone(),
        )
        .await?;
        if let Some(parent) = row["parent"].as_str() {
            parents.insert(source, parent);
        }
        if issues.insert(source, id).is_some() {
            return Err(invalid());
        }
        events.push(event);
    }
    let mut visited = HashSet::new();
    for (&child, &parent) in &parents {
        let mut path = HashSet::new();
        let mut node = child;
        while !visited.contains(node) {
            if !path.insert(node) {
                return Err(invalid());
            }
            let Some(next) = parents.get(node) else { break };
            node = next;
        }
        visited.extend(path);
        let Some(dest) = issues.get(parent) else {
            unresolved += 1;
            continue;
        };
        sqlx::query(r#"UPDATE "Issue" SET "parentId"=$1 WHERE id=$2 AND "teamId"=$3"#)
            .bind(dest)
            .bind(&issues[child])
            .bind(team)
            .execute(tx.conn())
            .await
            .map_err(storage)?;
    }
    for edge in rows(g, "relations")? {
        let from = issues.get(string(edge, "from")?).ok_or_else(invalid)?;
        let to = issues.get(string(edge, "to")?).ok_or_else(invalid)?;
        sqlx::query(
            r#"INSERT INTO "IssueRelation"(id,"fromIssueId","toIssueId",type) VALUES($1,$2,$3,$4)"#,
        )
        .bind(new_id())
        .bind(from)
        .bind(to)
        .bind(string(edge, "type")?)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    }
    let mut comments = HashMap::new();
    for c in rows(g, "comments")? {
        let issue = issues.get(string(c, "issue")?).ok_or_else(invalid)?;
        let id = new_id();
        sqlx::query(r#"INSERT INTO "Comment"(id,"issueId","authorId","sourceAuthorName",body,"createdAt","updatedAt","resolvedAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8)"#)
            .bind(&id).bind(issue).bind(user).bind(string(c,"author")?).bind(string(c,"body")?).bind(c["created"].as_i64()).bind(now).bind(c["resolved"].as_i64())
            .execute(tx.conn()).await.map_err(storage)?;
        if comments.insert(string(c, "id")?, (id, issue)).is_some() {
            return Err(invalid());
        }
    }
    for c in rows(g, "comments")? {
        if let Some(parent) = c["parent"].as_str() {
            let (child, issue) = &comments[string(c, "id")?];
            let Some((parent_id, parent_issue)) = comments.get(parent) else {
                unresolved += 1;
                continue;
            };
            if parent_issue != issue || parent_id == child {
                return Err(invalid());
            }
            sqlx::query(r#"UPDATE "Comment" SET "parentId"=$1 WHERE id=$2"#)
                .bind(parent_id)
                .bind(child)
                .execute(tx.conn())
                .await
                .map_err(storage)?;
        }
    }
    if !archive.docs.is_empty() {
        let space = new_id();
        sqlx::query(r#"INSERT INTO "KnowledgeSpace"(id,"teamId","workspaceId",name,slug,visibility,"createdAt","updatedAt") VALUES($1,$2,$3,'Restored documents',$4,'RESTRICTED',$5,$6)"#)
           .bind(&space).bind(team).bind(ws).bind(format!("restored-{space}")).bind(now).bind(now).execute(tx.conn()).await.map_err(storage)?;
        for doc in &archive.docs {
            let title = string(&doc.meta, "title")?.trim();
            if title.is_empty() {
                return Err(invalid());
            }
            crate::knowledge::create_document_tx(
                &mut tx,
                actor,
                title,
                std::str::from_utf8(&doc.data).map_err(|_| invalid())?,
                None,
                Some(&space),
            )
            .await?;
        }
    }
    for (part, (id, key)) in archive.attachments.iter().zip(staged) {
        let issue = issues
            .get(string(&part.meta, "issueId")?)
            .ok_or_else(invalid)?;
        let name = string(&part.meta, "name")?;
        if matches!(name.trim(), "" | "." | "..")
            || name.contains(['/', '\\', ':'])
            || name.chars().any(char::is_control)
        {
            return Err(invalid());
        }

        let size = part.data.len() as i64;
        account(tx.conn(), ws, Resource::Attachment(size), &id).await?;
        sqlx::query(r#"INSERT INTO "Attachment"(id,"issueId",url,name,size,"contentType","createdById","createdAt","contentHash") VALUES($1,$2,$3,$4,$5,'application/octet-stream',$6,$7,$8)"#)
            .bind(&id).bind(issue).bind(format!("/api/files/{key}")).bind(name).bind(size).bind(user).bind(now).bind(hash(&part.data)).execute(tx.conn()).await.map_err(storage)?;
    }
    let report = json!({"applied":apply,"sha256":digest,"issues":issues.len(),"projects":projects.len(),"cycles":cycles.len(),"labels":labels.len(),"comments":comments.len(),"relations":rows(g,"relations")?.len(),"documents":archive.docs.len(),"attachments":archive.attachments.len(),"externalAttachmentsSkipped":archive.external,"unresolvedReferences":unresolved});
    if !apply {
        tx.rollback().await?;
        return Ok(report);
    }
    sqlx::query(r#"INSERT INTO "EffectReceipt"(id,"workspaceId","effectKind","dedupeKey",status,"payloadJson","createdAt","updatedAt") VALUES($1,$2,'archive.restore',$3,'completed',$4,$5,$6)"#)
        .bind(new_id()).bind(ws).bind(format!("{team}:{digest}")).bind(report.to_string()).bind(now).bind(now).execute(tx.conn()).await.map_err(storage)?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "archive.restored",
        "Team",
        team,
        "Restored portable team snapshot",
    )
    .await?;
    tx.commit().await?;
    for event in events {
        run_without_effects(dispatch_domain_event(db, false, &event)).await;
    }
    Ok(report)
}
