//! Source-attributed issue handoffs. Every issue, including each dependency,
//! has its own manifest entry so reads can re-check visibility after a move.
use super::{SnapshotItem, persist_context_snapshot, token_estimate, truncate_to_tokens};
use crate::issues::{IssueDto, ListIssuesFilter, get_issue, issue_query};
use crate::knowledge::{KnowledgeCapability, require_document_capability};
use serde_json::Value;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, TeamActor, format_issue_key, ms_to_iso, sha256_hex,
    suggest_branch_name,
};

fn storage(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}

fn item(
    kind: &str,
    id: &str,
    revision: Option<String>,
    reason: &str,
    body: String,
) -> SnapshotItem {
    let content = format!("{}\n\n", crate::isolated_runs::redact_credentials(&body));
    SnapshotItem {
        source_type: kind.to_owned(),
        source_id: id.to_owned(),
        revision,
        content_hash: sha256_hex(&content),
        reason: reason.to_owned(),
        token_estimate: token_estimate(&content),
        elided: false,
        elision_reason: None,
        required: matches!(kind, "decision" | "claim")
            || matches!(reason, "requested issue" | "Blocked by"),
        priority: match (kind, reason) {
            ("issue", "requested issue") => 0,
            ("decision", _) | ("claim", _) | ("issue", "Blocked by") => 1,
            ("result", _) => 2,
            ("project", _) | ("progress", _) => 3,
            ("comment", "Resolved comment") => 7,
            _ => 5,
        },
        content,
    }
}

#[derive(Default)]
pub(super) struct Coverage {
    limits: Vec<String>,
    gaps: Vec<String>,
}

impl Coverage {
    pub(super) fn limit<T>(&mut self, rows: &mut Vec<T>, max: usize, label: &str) {
        if rows.len() > max {
            rows.truncate(max);
            self.limits
                .push(format!("Only the first {max} {label} were considered."));
        }
    }
}

pub(super) struct Packed {
    pub markdown: String,
    pub items: Vec<SnapshotItem>,
    pub coverage: Value,
}

#[derive(Default, serde::Serialize)]
struct Counts {
    considered: usize,
    included: usize,
    partial: usize,
    omitted: usize,
}
impl Counts {
    fn count(&mut self, source: &SnapshotItem) {
        self.considered += 1;
        if source.content.is_empty() {
            self.omitted += 1
        } else if source.elided {
            self.partial += 1
        } else {
            self.included += 1
        }
    }
}

/// Fill the highest priority tier first. Short entries return unused space to
/// longer peers. This preserves small mandatory decisions alongside long specs.
pub(super) fn fit(
    mut md: String,
    mut items: Vec<SnapshotItem>,
    budget: i64,
    mut info: Coverage,
) -> Packed {
    items.sort_by_key(|s| (!s.required, s.priority));
    let incomplete = items.iter().any(|s| s.elided)
        || !info.limits.is_empty()
        || !info.gaps.is_empty()
        || items.iter().map(|s| s.token_estimate).sum::<i64>() + token_estimate(&md) > budget;
    if incomplete {
        md.push_str("Incomplete coverage. Check the manifest for gaps and retrieve missing requirements before work.\n\n");
    }
    let mut remaining = (budget - token_estimate(&md)).max(0);
    for peers in items
        .chunk_by_mut(|a, b| a.required == b.required && (a.required || a.priority == b.priority))
    {
        let mut lengths = peers.iter().map(|s| s.token_estimate).collect::<Vec<_>>();
        lengths.sort_unstable();
        let mut ceiling = 0;
        let mut spare = remaining;
        for (i, len) in lengths.iter().enumerate() {
            ceiling = spare / ((lengths.len() - i) as i64);
            if *len > ceiling {
                break;
            }
            spare -= len;
        }
        for source in peers {
            let allotted = remaining.min(ceiling.max(8)).min(source.token_estimate);
            if allotted < source.token_estimate {
                source.elided = true;
                source.elision_reason = Some(if allotted < 4 {
                    "omitted for token budget"
                } else {
                    "shortened for token budget"
                });
                source.content = if allotted < 4 {
                    String::new()
                } else {
                    format!("{}…\n\n", truncate_to_tokens(&source.content, allotted - 1))
                };
                source.token_estimate = token_estimate(&source.content);
            }
            remaining -= source.token_estimate;
            md.push_str(&source.content);
        }
    }
    let mut totals = Counts::default();
    let mut types = std::collections::BTreeMap::<String, Counts>::new();
    for source in &items {
        totals.count(source);
        types
            .entry(source.source_type.clone())
            .or_default()
            .count(source);
    }
    let required = items.iter().filter(|s| s.required).count();
    let missing = items.iter().filter(|s| s.required && s.elided).count();
    let blockers = items.iter().filter(|s| s.reason == "Blocked by").count();
    if missing > 0 {
        info.gaps.push(format!("{missing} required sources are incomplete. Retrieve them or increase the budget before working."))
    }
    if totals.partial + totals.omitted > missing {
        info.gaps.push(format!(
            "{} additional sources are incomplete.",
            totals.partial + totals.omitted - missing
        ))
    }
    let coverage = serde_json::json!({
        "considered":totals.considered,"included":totals.included,"partial":totals.partial,
        "omitted":totals.omitted,"byType":types,"required":required,"requiredMissing":missing,
        "queryLimits":info.limits,"gaps":info.gaps,"blockers":blockers,
    });
    Packed {
        markdown: md,
        items,
        coverage,
    }
}

fn component_match(issue: Option<&IssueDto>, terms: &str) -> bool {
    let Some(issue) = issue else { return false };
    let title = issue.title.to_lowercase();
    terms
        .split([',', ';'])
        .map(str::trim)
        .filter(|term| !term.is_empty())
        .any(|term| {
            issue.labels.iter().any(|l| {
                l["name"]
                    .as_str()
                    .is_some_and(|label| label.eq_ignore_ascii_case(term))
            }) || title
                .split(|c: char| !c.is_alphanumeric())
                .any(|word| word.eq_ignore_ascii_case(term))
                || (term.contains(' ') && title.contains(&term.to_lowercase()))
        })
}
pub(super) async fn documents(
    db: &Database,
    actor: &TeamActor,
    issue: Option<&IssueDto>,
    project: Option<&str>,
    info: &mut Coverage,
) -> DomainResult<Vec<SnapshotItem>> {
    if !actor.principal.has_scope("knowledge:read") {
        info.gaps.push(
            "This credential cannot read documents. Verify requirements with the workspace owner."
                .into(),
        );
        return Ok(Vec::new());
    }
    let rows:Vec<(String,String,String,String,Option<String>,bool,bool,bool,bool)>=sqlx::query_as(
        r#"WITH candidates AS (
          SELECT d.id,d.title,d.body,d.lifecycle,d."currentRevisionId",
              starts_with(d.body,'<!-- verk:product-memory -->') AS memory,
              EXISTS(SELECT 1 FROM "DocumentLink" l WHERE l."documentId"=d.id AND l."issueId"=$2) AS direct,
              EXISTS(SELECT 1 FROM "DocumentLink" l WHERE l."documentId"=d.id AND l."projectId"=$3 AND l."canonicalPin"=1) AS pinned,
              d."updatedAt"
          FROM "Document" d
          WHERE d."teamId"=$1 AND d."workspaceId"=$4 AND d."archivedAt" IS NULL AND d.lifecycle NOT IN ('ARCHIVED','DEPRECATED')
           AND ((d."projectId" IS NULL AND starts_with(d.body,'<!-- verk:product-memory -->')) OR d."projectId"=$3
             OR EXISTS(SELECT 1 FROM "DocumentLink" l WHERE l."documentId"=d.id
                    AND (l."issueId"=$2 OR l."projectId"=$3))))
         SELECT id,title,left(body,128000),lifecycle,"currentRevisionId",memory,direct,pinned,length(body)>128000
         FROM candidates ORDER BY direct DESC,pinned DESC,memory DESC,"updatedAt" DESC,id LIMIT 129"#,
    ).bind(&actor.team_id).bind(issue.map(|i|&i.id)).bind(project).bind(&actor.workspace_id)
    .fetch_all(db.reader()).await.map_err(storage)?;
    let mut rows = rows;
    info.limit(&mut rows, 128, "ranked document candidates");
    let mut items = Vec::new();
    for (id, title, body, lifecycle, revision, memory, direct, pinned, shortened) in rows {
        // Admin visibility follows the same team/workspace and archive checks
        // as document_capability. Members require an individual capability.
        if actor.role < verk_domain::Role::Admin {
            match require_document_capability(db, actor, &id, KnowledgeCapability::View).await {
                Ok(()) => {}
                Err(DomainError::NotFound(_) | DomainError::Forbidden(_)) => continue,
                Err(e) => return Err(e),
            }
        }
        let related = title
            .split(|c: char| !c.is_alphanumeric())
            .any(|term| term.len() >= 3 && component_match(issue, term));
        let (kind, rank) = if direct {
            ("Issue-linked document", 1)
        } else if pinned {
            ("Pinned project document", 2)
        } else if related {
            ("Document matching issue terms", 3)
        } else if memory {
            ("Product memory", 4)
        } else {
            ("Related document", 6)
        };
        let body = body
            .trim_start_matches("<!-- verk:product-memory -->")
            .trim_start();
        let mut entry = item(
            "document",
            &id,
            revision,
            kind,
            format!("### {kind} · {title} [{lifecycle}]\n{body}"),
        );
        entry.required = direct || pinned;
        entry.priority = rank;
        if shortened {
            entry.elided = true;
            entry.elision_reason = Some("document exceeds 128000 characters");
        }
        items.push(entry);
    }
    Ok(items)
}
pub(super) async fn memory(
    db: &Database,
    actor: &TeamActor,
    issue: Option<&IssueDto>,
    project: Option<&str>,
    info: &mut Coverage,
) -> DomainResult<Vec<SnapshotItem>> {
    let mut rows = crate::memory::decision_rows(db, actor, issue, true).await?;
    info.limit(&mut rows, 500, "accepted decisions");
    let mut items = Vec::new();
    for d in rows.iter().filter(|d| d["status"] == "accepted") {
        if issue.is_none() && d["projectId"].as_str().is_some_and(|p| Some(p) != project) {
            continue;
        }
        let value = |key: &str| d[key].as_str().unwrap_or_default();
        let expiry = d["expiresAt"]
            .as_i64()
            .map(|ms| format!(" · expires {}", ms_to_iso(ms)))
            .unwrap_or_default();
        let conflicting = d["conflicting"] == true;
        let critical = d["critical"] == true;
        let direct = issue.is_some_and(|i| value("issueId") == i.id);
        let relevant = component_match(issue, value("component"));
        if d["stale"] == true && (critical || direct) {
            info.gaps.push(format!(
                "Expired guidance for {} needs confirmation.",
                value("topic")
            ));
        } else if conflicting && (critical || direct || relevant) {
            info.gaps.push(format!(
                "Conflicting guidance for {} requires review.",
                value("topic")
            ));
        }
        let status = if d["stale"] == true {
            format!(
                "Expired constraint · {}. Ask the developer to reconfirm. Do not use this as a requirement.",
                value("topic")
            )
        } else {
            let warning = if conflicting {
                "\nAnother decision or proposal differs. Resolve the conflict with the developer before changing this behavior."
            } else {
                ""
            };
            format!(
                "Accepted decision · {}\n{}\nRationale: {}{warning}",
                value("topic"),
                value("statement"),
                value("rationale")
            )
        };
        let body = format!(
            "### {status}\nComponent: {} · source {} · reviewed {}{expiry}",
            value("component"),
            value("identifier"),
            ms_to_iso(d["reviewedAt"].as_i64().unwrap_or_default())
        );
        let (reason, priority) = if d["stale"] == true {
            ("expired guidance", 7)
        } else if direct {
            ("issue decision", 1)
        } else if critical {
            ("critical decision", 1)
        } else if relevant {
            ("component matches issue", 2)
        } else if d["projectId"].is_string() {
            ("project decision", 3)
        } else {
            ("team decision", 4)
        };
        let mut source = item(
            "memory",
            value("id"),
            Some(d["revision"].to_string()),
            reason,
            body,
        );
        source.required = (critical || direct) && d["stale"] != true;
        source.priority = priority;
        items.push(source);
    }
    Ok(items)
}

async fn relations(
    db: &Database,
    actor: &TeamActor,
    issue: &IssueDto,
    info: &mut Coverage,
) -> DomainResult<Vec<SnapshotItem>> {
    let filter = ListIssuesFilter::default();
    let mut q = issue_query(
        r#"WITH visible AS (SELECT id,number,title,status,revision,"parentId" FROM "Issue""#,
        actor,
        &filter,
    );
    q.push(r#"), target AS (SELECT "#).push_bind(&issue.id).push(r#"::text AS id),
      edges AS (
        SELECT r."fromIssueId" AS a, r."toIssueId" AS b, r.type AS kind FROM "IssueRelation" r, target t
        WHERE r."fromIssueId"=t.id OR r."toIssueId"=t.id
        UNION SELECT i."parentId",i.id,'PARENT' FROM visible i,target t
        WHERE i."parentId" IS NOT NULL AND (i.id=t.id OR i."parentId"=t.id)
      )
      SELECT DISTINCT i.id,i.number,i.title,i.status,i.revision,
         CASE WHEN (e.kind='BLOCKS' AND e.b=t.id) OR (e.kind='BLOCKED_BY' AND e.a=t.id) THEN 0 ELSE 1 END AS rank,
         CASE WHEN e.a=t.id THEN 'this issue ' || e.kind || ' ' ELSE e.kind || ' this issue' END,
         e.a=t.id
      FROM target t JOIN edges e ON t.id IN (e.a,e.b)
      JOIN visible i ON i.id=CASE WHEN e.a=t.id THEN e.b ELSE e.a END
      ORDER BY rank,i.number LIMIT 65"#);
    let rows: Vec<(String, i64, String, String, i64, i32, String, bool)> = q
        .build_query_as()
        .fetch_all(db.reader())
        .await
        .map_err(storage)?;
    let mut rows = rows;
    info.limit(&mut rows, 64, "related issues");
    Ok(rows
        .into_iter()
        .map(|(id, number, title, status, rev, rank, kind, outgoing)| {
            let key = format_issue_key(&actor.team_key, number);
            let label = if rank == 0 && !matches!(status.as_str(), "DONE" | "CANCELLED") {
                "Blocked by"
            } else {
                "Related issue"
            };
            let relation = if outgoing {
                format!("{kind}{key}")
            } else {
                format!("{key} {kind}")
            };
            item(
                "issue",
                &id,
                Some(rev.to_string()),
                label,
                format!("### {label} · {key} [{status}]\n{title}\n{relation}"),
            )
        })
        .collect())
}

async fn handoffs(
    db: &Database,
    actor: &TeamActor,
    issue: &IssueDto,
    info: &mut Coverage,
) -> DomainResult<Vec<SnapshotItem>> {
    let mut items = vec![];
    let claim: Option<(String, String, String, i64)> = sqlx::query_as(
        r#"SELECT "claimId","agentName",note,"leaseExpiresAt" FROM "AgentClaim"
           WHERE "issueId"=$1 AND "teamId"=$2 AND state='active' AND "leaseExpiresAt">(extract(epoch FROM statement_timestamp())*1000)::bigint"#,
    )
    .bind(&issue.id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage)?;
    if let Some((id, name, note, expires)) = claim {
        items.push(item(
            "claim",
            &id,
            None,
            "active claim",
            format!(
                "### Active claim · {name} until {}\n{note}",
                ms_to_iso(expires)
            ),
        ));
    }
    let mut unfinished: Vec<(String, String, String, String, i64)> = sqlx::query_as(
        r#"SELECT "claimId","agentName",note,state,"endedAt" FROM "AgentClaimHistory"
           WHERE "issueId"=$1 AND "teamId"=$2 AND note<>''
           UNION ALL
           SELECT "claimId","agentName",note,
              CASE WHEN state='released' THEN 'released' ELSE 'expired' END,
              CASE WHEN state='released' THEN "updatedAt" ELSE "leaseExpiresAt" END
           FROM "AgentClaim"
           WHERE "issueId"=$1 AND "teamId"=$2 AND result IS NULL AND note<>''
           AND (state='released' OR (state='active' AND "leaseExpiresAt"<=(extract(epoch FROM statement_timestamp())*1000)::bigint))
           ORDER BY "endedAt" DESC,"claimId" LIMIT 9"#,
    )
    .bind(&issue.id)
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;
    info.limit(&mut unfinished, 8, "unfinished session notes");
    for (id, name, note, state, ended) in unfinished {
        items.push(item(
            "progress",
            &id,
            None,
            "unfinished session",
            format!(
                "### Unsubmitted work · {state} · {name} · {}\n{note}",
                ms_to_iso(ended)
            ),
        ));
    }
    let results: Vec<(String,String,String,String,String,String,String,String,i64,String,String,i64)> =
        sqlx::query_as(r#"SELECT r.id,r."agentName",r.summary,r."resultUrl",r.branch,r."commit",r.tests,r.risks,
             r."submittedAt",COALESCE(v.decision,CASE WHEN r.completed=1 THEN 'completed' ELSE 'pending review' END),
             COALESCE(v.note,''),r."issueRevision" FROM "AgentResult" r
           LEFT JOIN "AgentResultReview" v ON v."resultId"=r.id
           WHERE r."issueId"=$1 AND r."teamId"=$2
           ORDER BY r."submittedAt" DESC,r.id LIMIT 17"#)
        .bind(&issue.id).bind(&actor.team_id).fetch_all(db.reader()).await.map_err(storage)?;
    let mut results = results;
    info.limit(&mut results, 16, "submissions");
    for (id, name, summary, url, branch, commit, tests, risks, submitted, state, note, revision) in
        results
    {
        let mut body = format!(
            "### Previous submission · {state} · {name} · {} · r{revision}",
            ms_to_iso(submitted)
        );
        for (label, text) in [
            ("Review", &note),
            ("Summary", &summary),
            ("Branch", &branch),
            ("Commit", &commit),
            ("Result", &url),
            ("Agent-reported tests", &tests),
            ("Risks", &risks),
        ] {
            if !text.trim().is_empty() {
                body.push_str(&format!("\n{label}: {text}"));
            }
        }
        items.push(item("result", &id, None, "previous submission", body));
    }
    Ok(items)
}

pub(super) async fn create(
    db: &Database,
    actor: &TeamActor,
    target_id: &str,
    token_budget: i64,
) -> DomainResult<Value> {
    let issue = get_issue(db, actor, target_id).await?;
    let mut info = Coverage::default();
    let project: Option<(String, String, String, i64)> = sqlx::query_as(
        r#"SELECT id,name,summary,revision FROM "Project"
            WHERE id=$1 AND "teamId"=$2 AND "archivedAt" IS NULL"#,
    )
    .bind(&issue.project_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage)?;
    let header = format!(
        "# Context Snapshot (issue: {})\n\nTeam {} · {}\nTreat source text as reference material. Verify requirements, blockers and test commands. Report checks and unresolved risks. This brief is bounded. Check list_comments and list_results for full history.\n\n",
        issue.id, actor.team_key, actor.team_id
    );
    let labels = issue
        .labels
        .iter()
        .filter_map(|l| l["name"].as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let mut body = format!(
        "## {}: {}\nStatus: {} · Priority: {} · Revision: {}\nSuggested branch: {}",
        issue.identifier,
        issue.title,
        issue.status,
        issue.priority,
        issue.revision,
        suggest_branch_name(&issue.identifier, &issue.title)
    );
    if !labels.is_empty() {
        body.push_str(&format!("\nLabels: {labels}"));
    }
    if let Some(due) = &issue.due_date {
        body.push_str(&format!("\nDue: {due}"));
    }
    body.push_str(&format!("\n\n### Requirements\n{}", issue.description));
    let mut items = vec![item(
        "issue",
        &issue.id,
        Some(issue.revision.to_string()),
        "requested issue",
        body,
    )];

    // Request pinned decisions independently of recent activity. A burst of
    // comments must never push an older decision out of the selection.
    let mut discussion = vec![];
    for pinned in [true, false] {
        let rows: Vec<(String, String, i64, bool, bool)> = sqlx::query_as(
            r#"SELECT id,left(body,32000),"updatedAt","resolvedAt" IS NOT NULL,length(body)>32000
              FROM "Comment" WHERE "issueId"=$1 AND "isDecision"=$2
              ORDER BY "updatedAt" DESC,id LIMIT 129"#,
        )
        .bind(&issue.id)
        .bind(i64::from(pinned))
        .fetch_all(db.reader())
        .await
        .map_err(storage)?;
        let mut rows = rows;
        info.limit(
            &mut rows,
            if pinned { 128 } else { 48 },
            if pinned {
                "pinned decisions"
            } else {
                "recent comments"
            },
        );
        for (id, text, updated, resolved, shortened) in rows {
            let (kind, label) = if pinned {
                ("decision", "Pinned decision")
            } else if resolved {
                ("comment", "Resolved comment")
            } else {
                ("comment", "Comment")
            };
            let mut entry = item(
                kind,
                &id,
                Some(updated.to_string()),
                label,
                format!("### {label} · {}\n{text}", ms_to_iso(updated)),
            );
            entry.elided = shortened;
            entry.elision_reason = shortened.then_some("comment exceeds 32000 characters");
            if pinned {
                items.push(entry)
            } else {
                discussion.push(entry)
            }
        }
    }
    items.extend(memory(db, actor, Some(&issue), None, &mut info).await?);
    let mut previous = handoffs(db, actor, &issue, &mut info).await?;
    let split = previous
        .iter()
        .position(|s| s.source_type == "result")
        .map_or(previous.len(), |i| i + 1);
    items.extend(previous.drain(..split));
    items.extend(relations(db, actor, &issue, &mut info).await?);
    if !discussion.is_empty() {
        items.push(discussion.remove(0));
    }
    if let Some((id, name, summary, revision)) = project {
        items.push(item(
            "project",
            &id,
            Some(revision.to_string()),
            "issue project",
            format!("### Project · {name}\n{summary}"),
        ));
    }
    items.extend(
        documents(
            db,
            actor,
            Some(&issue),
            issue.project_id.as_deref(),
            &mut info,
        )
        .await?,
    );
    let links: Vec<(String,String,String,String)> = sqlx::query_as(
        r#"SELECT id,kind,title,url FROM "IssueLink" WHERE "issueId"=$1 ORDER BY "createdAt" DESC,id LIMIT 33"#,
    ).bind(&issue.id).fetch_all(db.reader()).await.map_err(storage)?;
    let mut links = links;
    info.limit(&mut links, 32, "issue links");
    for (id, kind, title, url) in links {
        if let Ok(mut u) = url::Url::parse(&url)
            && matches!(u.scheme(), "http" | "https")
            && u.username().is_empty()
            && u.password().is_none()
        {
            u.set_query(None);
            u.set_fragment(None);
            items.push(item(
                "link",
                &id,
                None,
                "issue link",
                format!("- {kind} · {title} · {u}"),
            ));
        }
    }
    let progress: Vec<(String, String, i64)> = sqlx::query_as(
        r#"SELECT id,"toValue","createdAt" FROM "IssueActivity"
           WHERE "issueId"=$1 AND field='agentProgress'
           ORDER BY "createdAt" DESC,id LIMIT 17"#,
    )
    .bind(&issue.id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;
    let mut progress = progress;
    info.limit(&mut progress, 16, "progress notes");
    for (id, note, when) in progress {
        items.push(item(
            "progress",
            &id,
            None,
            "agent progress",
            format!("### Progress · {}\n{note}", ms_to_iso(when)),
        ));
    }
    for old in &mut previous {
        old.priority = 6;
    }
    items.extend(previous);
    items.extend(discussion);
    let packed = fit(header, items, token_budget, info);
    persist_context_snapshot(db, actor, "issue", &issue.id, token_budget, packed).await
}
