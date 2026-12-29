use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{FromRow, Postgres, QueryBuilder};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 86_400_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportWindow {
    pub from_ms: i64,
    pub through_ms: i64,
}

impl ReportWindow {
    pub fn new(from_ms: i64, through_ms: i64) -> DomainResult<Self> {
        if from_ms < 0 || through_ms < from_ms {
            return Err(DomainError::validation("Invalid reporting time window"));
        }
        Ok(Self {
            from_ms,
            through_ms,
        })
    }

    pub fn days_ending_at(days: u16, through_ms: i64) -> DomainResult<Self> {
        if days == 0 || days > 3660 || through_ms < 0 {
            return Err(DomainError::validation(
                "Reporting days must be between 1 and 3660",
            ));
        }
        let duration = i64::from(days)
            .checked_mul(DAY_MS)
            .ok_or_else(|| DomainError::validation("Reporting window is too large"))?;
        Self::new(through_ms.saturating_sub(duration - 1), through_ms)
    }

    fn contains(self, timestamp: i64) -> bool {
        timestamp >= self.from_ms && timestamp <= self.through_ms
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReportWindowDto {
    pub from: String,
    pub through: String,
}

impl From<ReportWindow> for ReportWindowDto {
    fn from(window: ReportWindow) -> Self {
        Self {
            from: ms_to_iso(window.from_ms),
            through: ms_to_iso(window.through_ms),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WipMetrics {
    pub issues: i64,
    pub estimate_points: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThroughputMetrics {
    pub completed_issues: i64,
    pub average_per_day: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgingMetrics {
    pub open_issues: i64,
    pub average_hours: f64,
    pub oldest_hours: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SlaMetrics {
    pub tracked_issues: i64,
    pub compliant_issues: i64,
    pub breached_issues: i64,
    pub at_risk_issues: i64,
    pub compliance_rate: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRiskMetrics {
    pub active_projects: i64,
    pub at_risk_projects: i64,
    pub overdue_projects: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DependencyMetrics {
    pub dependencies: i64,
    pub blocked_dependencies: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CapacityMetrics {
    pub cycle_id: Option<String>,
    pub available_points: i64,
    pub planned_points: i64,
    pub utilization_rate: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScopeChangeMetrics {
    pub added: i64,
    pub removed: i64,
    pub estimate_changed: i64,
    pub state_changed: i64,
    pub total: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoricalMetricPoint {
    pub day: String,
    pub wip_issues: i64,
    pub throughput: i64,
    pub scope_added: i64,
    pub scope_removed: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TeamAnalyticsReport {
    pub team_id: String,
    pub window: ReportWindowDto,
    pub total_issues: i64,
    pub completed_issues: i64,
    pub completion_rate: f64,
    pub by_status: BTreeMap<String, i64>,
    pub by_priority: BTreeMap<String, i64>,
    pub wip: WipMetrics,
    pub throughput: ThroughputMetrics,
    pub aging: AgingMetrics,
    pub sla: SlaMetrics,
    pub project_risk: ProjectRiskMetrics,
    pub dependency_health: DependencyMetrics,
    pub capacity: CapacityMetrics,
    pub scope_changes: ScopeChangeMetrics,
    pub historical_series: Vec<HistoricalMetricPoint>,
}

#[derive(Debug, FromRow)]
struct IssueMetricRow {
    status: String,
    priority: String,
    estimate: String,
    #[sqlx(rename = "cycleId")]
    cycle_id: Option<String>,
    #[sqlx(rename = "createdAt")]
    created_at: i64,
    #[sqlx(rename = "startedAt")]
    started_at: Option<i64>,
    #[sqlx(rename = "completedAt")]
    completed_at: Option<i64>,
    #[sqlx(rename = "canceledAt")]
    canceled_at: Option<i64>,
}

#[derive(Debug, FromRow)]
struct ProjectMetricRow {
    status: String,
    #[sqlx(rename = "targetDate")]
    target_date: Option<i64>,
    health: String,
}

fn day_start(timestamp: i64) -> i64 {
    timestamp - timestamp.rem_euclid(DAY_MS)
}

pub(crate) fn estimate_points(estimate: &str) -> i64 {
    match estimate {
        "XS" | "ONE" => 1,
        "S" | "TWO" => 2,
        "M" | "THREE" => 3,
        "FOUR" => 4,
        "L" | "FIVE" => 5,
        "EIGHT" | "XL" => 8,
        "THIRTEEN" | "XXL" => 13,
        "SIXTEEN" => 16,
        _ => 0,
    }
}

fn issue_is_wip_at(issue: &IssueMetricRow, at: i64) -> bool {
    issue.started_at.is_some_and(|started| started <= at)
        && issue.completed_at.is_none_or(|completed| completed > at)
        && issue.canceled_at.is_none_or(|canceled| canceled > at)
}

fn guest_projects_json(actor: &TeamActor) -> DomainResult<String> {
    serde_json::to_string(&actor.guest_project_ids)
        .map_err(|e| DomainError::Internal(e.to_string()))
}

pub async fn get_team_analytics(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let report =
        get_team_analytics_for_window(db, actor, ReportWindow::days_ending_at(30, now_ms())?)
            .await?;
    serde_json::to_value(report).map_err(|e| DomainError::Internal(e.to_string()))
}

pub async fn get_team_analytics_for_window(
    db: &Database,
    actor: &TeamActor,
    window: ReportWindow,
) -> DomainResult<TeamAnalyticsReport> {
    actor.principal.require_scope("issues:read")?;
    let guest_projects = guest_projects_json(actor)?;
    let issues: Vec<IssueMetricRow> = sqlx::query_as(
        r#"
        SELECT i."status", i."priority", i."estimate", i."cycleId",
               i."createdAt", i."startedAt", i."completedAt", i."canceledAt"
        FROM "Issue" i
        WHERE i."teamId" = $1 AND i."archivedAt" IS NULL AND i."createdAt" <= $2
          AND (
              $3 != 'GUEST'
              OR jsonb_array_length($4::jsonb) = 0
              OR i."projectId" IN (SELECT value FROM jsonb_array_elements_text($5::jsonb) AS elements(value))
          )
          AND (
              i."visibility" != 'RESTRICTED'
              OR $6 IN ('ADMIN', 'OWNER')
              OR i."creatorId" = $7
              OR i."assigneeId" = $8
          )
        ORDER BY i."id" ASC
        "#,
    )
    .bind(&actor.team_id)
    .bind(window.through_ms)
    .bind(actor.role.as_str())
    .bind(&guest_projects)
    .bind(&guest_projects)
    .bind(actor.role.as_str())
    .bind(&actor.principal.user_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut total = 0i64;
    let mut done = 0i64;
    let mut by_status = BTreeMap::new();
    let mut by_priority = BTreeMap::new();
    let mut wip = WipMetrics::default();
    let mut throughput = 0i64;
    let mut open_ages = Vec::new();
    for issue in &issues {
        total += 1;
        *by_status.entry(issue.status.clone()).or_insert(0) += 1;
        *by_priority.entry(issue.priority.clone()).or_insert(0) += 1;
        if issue.status == "DONE" {
            done += 1;
        }
        if issue_is_wip_at(issue, window.through_ms) {
            wip.issues += 1;
            wip.estimate_points += estimate_points(&issue.estimate);
        }
        if issue.completed_at.is_some_and(|at| window.contains(at)) {
            throughput += 1;
        }
        if issue.completed_at.is_none_or(|at| at > window.through_ms)
            && issue.canceled_at.is_none_or(|at| at > window.through_ms)
        {
            let age_from = issue.started_at.unwrap_or(issue.created_at);
            open_ages.push((window.through_ms - age_from).max(0));
        }
    }

    let aging = if open_ages.is_empty() {
        AgingMetrics::default()
    } else {
        AgingMetrics {
            open_issues: open_ages.len() as i64,
            average_hours: open_ages.iter().sum::<i64>() as f64
                / open_ages.len() as f64
                / HOUR_MS as f64,
            oldest_hours: *open_ages.iter().max().unwrap_or(&0) as f64 / HOUR_MS as f64,
        }
    };

    let (sla_json,): (Option<String>,) =
        sqlx::query_as(r#"SELECT "slaHours" FROM "Team" WHERE "id" = $1"#)
            .bind(&actor.team_id)
            .fetch_one(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let sla_targets = sla_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default();
    let mut sla = SlaMetrics::default();
    for issue in &issues {
        if issue.canceled_at.is_some_and(|at| at <= window.through_ms) {
            continue;
        }
        let Some(target_hours) = sla_targets
            .get(&issue.priority)
            .or_else(|| sla_targets.get(&issue.priority.to_lowercase()))
            .and_then(Value::as_f64)
            .filter(|target| *target > 0.0)
        else {
            continue;
        };
        if issue.completed_at.is_some_and(|at| at < window.from_ms) {
            continue;
        }
        sla.tracked_issues += 1;
        let stopped_at = issue
            .completed_at
            .unwrap_or(window.through_ms)
            .min(window.through_ms);
        let elapsed_hours = (stopped_at - issue.created_at).max(0) as f64 / HOUR_MS as f64;
        if elapsed_hours > target_hours {
            sla.breached_issues += 1;
        } else {
            sla.compliant_issues += 1;
            if issue.completed_at.is_none() && elapsed_hours >= target_hours * 0.8 {
                sla.at_risk_issues += 1;
            }
        }
    }
    if sla.tracked_issues > 0 {
        sla.compliance_rate = sla.compliant_issues as f64 / sla.tracked_issues as f64 * 100.0;
    }

    let projects: Vec<ProjectMetricRow> = sqlx::query_as(
        r#"
        SELECT p."status", p."targetDate",
               COALESCE((
                   SELECT u."health" FROM "ProjectUpdate" u
                   WHERE u."projectId" = p."id" AND u."archivedAt" IS NULL
                   ORDER BY u."createdAt" DESC, u."id" DESC LIMIT 1
               ), 'ON_TRACK') AS "health"
        FROM "Project" p
        WHERE p."teamId" = $1 AND p."archivedAt" IS NULL
          AND (
              $2 != 'GUEST'
              OR jsonb_array_length($3::jsonb) = 0
              OR p."id" IN (SELECT value FROM jsonb_array_elements_text($4::jsonb) AS elements(value))
          )
        ORDER BY p."id" ASC
        "#,
    )
    .bind(&actor.team_id)
    .bind(actor.role.as_str())
    .bind(&guest_projects)
    .bind(&guest_projects)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut project_risk = ProjectRiskMetrics::default();
    for project in &projects {
        let terminal = matches!(project.status.as_str(), "COMPLETED" | "CANCELLED");
        if terminal {
            continue;
        }
        project_risk.active_projects += 1;
        let overdue = project
            .target_date
            .is_some_and(|target| target < window.through_ms);
        if overdue {
            project_risk.overdue_projects += 1;
        }
        if overdue || project.health != "ON_TRACK" {
            project_risk.at_risk_projects += 1;
        }
    }

    let (dependencies, blocked_dependencies): (i64, i64) = sqlx::query_as(
        r#"
        SELECT count(*), COALESCE(sum(CASE
            WHEN blocker."status" NOT IN ('COMPLETED', 'CANCELLED') THEN 1 ELSE 0 END), 0)
        FROM "ProjectDependency" d
        JOIN "Project" project ON project."id" = d."projectId"
        JOIN "Project" blocker ON blocker."id" = d."dependsOnId"
        WHERE d."teamId" = $1
          AND project."archivedAt" IS NULL AND blocker."archivedAt" IS NULL
          AND (
              $2 != 'GUEST'
              OR jsonb_array_length($3::jsonb) = 0
              OR (
                  project."id" IN (SELECT value FROM jsonb_array_elements_text($4::jsonb) AS elements(value))
                  AND blocker."id" IN (SELECT value FROM jsonb_array_elements_text($5::jsonb) AS elements(value))
              )
          )
        "#,
    )
    .bind(&actor.team_id)
    .bind(actor.role.as_str())
    .bind(&guest_projects)
    .bind(&guest_projects)
    .bind(&guest_projects)
    .fetch_one(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let active_cycle: Option<(String, Option<i64>)> = sqlx::query_as(
        r#"
        SELECT "id", "capacityPoints" FROM "Cycle"
        WHERE "teamId" = $1 AND "archivedAt" IS NULL
          AND "startDate" <= $2 AND "endDate" >= $3
        ORDER BY "isActive" DESC, "startDate" DESC, "id" ASC LIMIT 1
        "#,
    )
    .bind(&actor.team_id)
    .bind(window.through_ms)
    .bind(window.through_ms)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut capacity = CapacityMetrics::default();
    if let Some((cycle_id, fallback_capacity)) = active_cycle {
        let (allocated_capacity,): (Option<i64>,) = sqlx::query_as(
            r#"SELECT sum(points)::bigint FROM "CycleCapacity" cc JOIN "Cycle" c ON c.id=cc."cycleId" JOIN "Membership" m ON m."teamId"=c."teamId" AND m."userId"=cc."userId" JOIN "User" u ON u.id=m."userId" WHERE cc."cycleId"=$1 AND u.disabled=0 AND m.role<>'GUEST'"#,
        )
        .bind(&cycle_id)
        .fetch_one(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        capacity.available_points = allocated_capacity.or(fallback_capacity).unwrap_or(0);
        capacity.planned_points = issues
            .iter()
            .filter(|issue| issue.cycle_id.as_deref() == Some(cycle_id.as_str()))
            .filter(|issue| {
                issue.completed_at.is_none_or(|at| at > window.through_ms)
                    && issue.canceled_at.is_none_or(|at| at > window.through_ms)
            })
            .map(|issue| estimate_points(&issue.estimate))
            .sum();
        if capacity.available_points > 0 {
            capacity.utilization_rate =
                capacity.planned_points as f64 / capacity.available_points as f64 * 100.0;
        }
        capacity.cycle_id = Some(cycle_id);
    }

    let scope_rows: Vec<(String, i64)> = sqlx::query_as(
        r#"
        SELECT event."kind", event."at"
        FROM "CycleScopeEvent" event
        JOIN "Issue" issue ON issue."id" = event."issueId"
        WHERE event."teamId" = $1 AND event."at" BETWEEN $2 AND $3
          AND (
              $4 != 'GUEST'
              OR jsonb_array_length($5::jsonb) = 0
              OR issue."projectId" IN (SELECT value FROM jsonb_array_elements_text($6::jsonb) AS elements(value))
          )
          AND (
              issue."visibility" != 'RESTRICTED'
              OR $7 IN ('ADMIN', 'OWNER')
              OR issue."creatorId" = $8
              OR issue."assigneeId" = $9
          )
        ORDER BY event."at" ASC, event."id" ASC
        "#,
    )
    .bind(&actor.team_id)
    .bind(window.from_ms)
    .bind(window.through_ms)
    .bind(actor.role.as_str())
    .bind(&guest_projects)
    .bind(&guest_projects)
    .bind(actor.role.as_str())
    .bind(&actor.principal.user_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut scope_changes = ScopeChangeMetrics::default();
    let mut scope_by_day: BTreeMap<i64, (i64, i64)> = BTreeMap::new();
    for (kind, at) in &scope_rows {
        scope_changes.total += 1;
        match kind.as_str() {
            "added" => {
                scope_changes.added += 1;
                scope_by_day.entry(day_start(*at)).or_default().0 += 1;
            }
            "removed" => {
                scope_changes.removed += 1;
                scope_by_day.entry(day_start(*at)).or_default().1 += 1;
            }
            "estimate" => scope_changes.estimate_changed += 1,
            "state" => scope_changes.state_changed += 1,
            _ => {}
        }
    }

    let mut historical_series = Vec::new();
    let mut day = day_start(window.from_ms);
    let final_day = day_start(window.through_ms);
    while day <= final_day {
        let point_through = (day + DAY_MS - 1).min(window.through_ms);
        let point_from = day.max(window.from_ms);
        let throughput_on_day = issues
            .iter()
            .filter(|issue| {
                issue
                    .completed_at
                    .is_some_and(|at| at >= point_from && at <= point_through)
            })
            .count() as i64;
        let (scope_added, scope_removed) = scope_by_day.get(&day).copied().unwrap_or_default();
        historical_series.push(HistoricalMetricPoint {
            day: ms_to_iso(day),
            wip_issues: issues
                .iter()
                .filter(|issue| issue_is_wip_at(issue, point_through))
                .count() as i64,
            throughput: throughput_on_day,
            scope_added,
            scope_removed,
        });
        day += DAY_MS;
    }

    let window_days = ((window.through_ms - window.from_ms + 1) as f64 / DAY_MS as f64).max(1.0);
    Ok(TeamAnalyticsReport {
        team_id: actor.team_id.clone(),
        window: window.into(),
        total_issues: total,
        completed_issues: done,
        completion_rate: if total > 0 {
            done as f64 / total as f64 * 100.0
        } else {
            0.0
        },
        by_status,
        by_priority,
        wip,
        throughput: ThroughputMetrics {
            completed_issues: throughput,
            average_per_day: throughput as f64 / window_days,
        },
        aging,
        sla,
        project_risk,
        dependency_health: DependencyMetrics {
            dependencies,
            blocked_dependencies,
        },
        capacity,
        scope_changes,
        historical_series,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FlowReport {
    pub team_id: String,
    pub window: ReportWindowDto,
    pub completed_cycle_count: usize,
    pub average_cycle_time_hours: f64,
    pub median_cycle_time_hours: f64,
    pub p90_cycle_time_hours: f64,
}

pub async fn get_flow_report(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let report =
        get_flow_report_for_window(db, actor, ReportWindow::days_ending_at(30, now_ms())?).await?;
    serde_json::to_value(report).map_err(|e| DomainError::Internal(e.to_string()))
}

pub async fn get_flow_report_for_window(
    db: &Database,
    actor: &TeamActor,
    window: ReportWindow,
) -> DomainResult<FlowReport> {
    actor.principal.require_scope("issues:read")?;
    let guest_projects = guest_projects_json(actor)?;
    let spans: Vec<(String, i64, Option<i64>)> = sqlx::query_as(
        r#"
        SELECT h."type", h."startedAt", h."endedAt"
        FROM "IssueStateHistory" h
        JOIN "Issue" i ON i."id" = h."issueId"
        WHERE i."teamId" = $1
          AND h."endedAt" BETWEEN $2 AND $3
          AND (
              $4 != 'GUEST'
              OR jsonb_array_length($5::jsonb) = 0
              OR i."projectId" IN (SELECT value FROM jsonb_array_elements_text($6::jsonb) AS elements(value))
          )
          AND (
              i."visibility" != 'RESTRICTED'
              OR $7 IN ('ADMIN', 'OWNER')
              OR i."creatorId" = $8
              OR i."assigneeId" = $9
          )
        ORDER BY h."startedAt" DESC
        LIMIT 1000
        "#,
    )
    .bind(&actor.team_id)
    .bind(window.from_ms)
    .bind(window.through_ms)
    .bind(actor.role.as_str())
    .bind(&guest_projects)
    .bind(&guest_projects)
    .bind(actor.role.as_str())
    .bind(&actor.principal.user_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut started_durations_ms = Vec::new();
    for (stype, start, end) in spans {
        if stype == "started"
            && let Some(end_ms) = end
        {
            started_durations_ms.push((end_ms - start).max(0));
        }
    }
    started_durations_ms.sort_unstable();
    let avg_cycle_hours = if started_durations_ms.is_empty() {
        0.0
    } else {
        let sum: i64 = started_durations_ms.iter().sum();
        (sum as f64 / started_durations_ms.len() as f64) / 3_600_000.0
    };
    let percentile_hours = |percentile: f64| {
        if started_durations_ms.is_empty() {
            return 0.0;
        }
        let index = ((started_durations_ms.len() - 1) as f64 * percentile).ceil() as usize;
        started_durations_ms[index] as f64 / HOUR_MS as f64
    };

    Ok(FlowReport {
        team_id: actor.team_id.clone(),
        window: window.into(),
        completed_cycle_count: started_durations_ms.len(),
        average_cycle_time_hours: avg_cycle_hours,
        median_cycle_time_hours: percentile_hours(0.5),
        p90_cycle_time_hours: percentile_hours(0.9),
    })
}

pub async fn snapshot_all_teams(db: &Database) -> DomainResult<usize> {
    let teams: Vec<(String, String)> = sqlx::query_as(r#"SELECT "id", "workspaceId" FROM "Team""#)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    let now = now_ms();
    let day = now - (now % 86_400_000);
    let mut written = 0usize;

    for (tid, ws_id) in teams {
        let count: (i64,) = sqlx::query_as(
            r#"SELECT count(*) FROM "Issue" WHERE "teamId" = $1 AND "archivedAt" IS NULL"#,
        )
        .bind(&tid)
        .fetch_one(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

        let data = serde_json::json!({ "totalIssues": count.0, "capturedAt": ms_to_iso(now) });
        let mut tx = db.begin_write().await?;
        sqlx::query(
            r#"
            INSERT INTO "AnalyticsSnapshot"
                ("id", "teamId", "workspaceId", "day", "data", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT ("teamId", "day") DO UPDATE SET
                "workspaceId" = excluded."workspaceId",
                "data" = excluded."data",
                "updatedAt" = excluded."updatedAt"
            "#,
        )
        .bind(new_id())
        .bind(&tid)
        .bind(&ws_id)
        .bind(day)
        .bind(data.to_string())
        .bind(now)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        tx.commit().await?;
        written += 1;
    }

    Ok(written)
}

pub async fn record_audit(
    db: &Database,
    team_id: &str,
    workspace_id: Option<&str>,
    actor_id: Option<&str>,
    actor_label: &str,
    action: &str,
    target_type: &str,
    target_id: Option<&str>,
    summary: &str,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    audit_tx(
        &mut tx,
        team_id,
        workspace_id,
        actor_id,
        actor_label,
        action,
        target_type,
        target_id,
        summary,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub(crate) async fn actor_audit_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    action: &str,
    target_type: &str,
    target_id: &str,
    summary: &str,
) -> DomainResult<()> {
    audit_tx(
        tx,
        &actor.team_id,
        Some(&actor.workspace_id),
        Some(&actor.principal.user_id),
        actor.principal.name.as_deref().unwrap_or("Team member"),
        action,
        target_type,
        Some(target_id),
        summary,
    )
    .await
}

pub(crate) async fn audit_tx(
    tx: &mut verk_db::WriteTx,
    team_id: &str,
    workspace_id: Option<&str>,
    actor_id: Option<&str>,
    actor_label: &str,
    action: &str,
    target_type: &str,
    target_id: Option<&str>,
    summary: &str,
) -> DomainResult<()> {
    sqlx::query(
        r#"
        INSERT INTO "AuditLog"
            ("id", "teamId", "workspaceId", "actorId", "actorLabel", "action",
             "targetType", "targetId", "summary", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        "#,
    )
    .bind(new_id())
    .bind(team_id)
    .bind(workspace_id)
    .bind(actor_id)
    .bind(actor_label)
    .bind(action)
    .bind(target_type)
    .bind(target_id)
    .bind(summary)
    .bind(now_ms())
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(())
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogFilter {
    pub action: Option<String>,
    pub actor_id: Option<String>,
    pub from_ms: Option<i64>,
    pub through_ms: Option<i64>,
    pub cursor: Option<String>,
    pub take: Option<i64>,
}

#[derive(Debug, Clone, FromRow)]
struct AuditLogRow {
    id: String,
    #[sqlx(rename = "actorId")]
    actor_id: Option<String>,
    #[sqlx(rename = "actorLabel")]
    actor_label: String,
    action: String,
    #[sqlx(rename = "targetType")]
    target_type: String,
    #[sqlx(rename = "targetId")]
    target_id: Option<String>,
    summary: String,
    #[sqlx(rename = "createdAt")]
    created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogEntry {
    pub id: String,
    pub actor_id: Option<String>,
    pub actor_label: String,
    pub action: String,
    pub target_type: String,
    pub target_id: Option<String>,
    pub summary: String,
    pub created_at: String,
}

impl From<AuditLogRow> for AuditLogEntry {
    fn from(row: AuditLogRow) -> Self {
        Self {
            id: row.id,
            actor_id: row.actor_id,
            actor_label: row.actor_label,
            action: row.action,
            target_type: row.target_type,
            target_id: row.target_id,
            summary: row.summary,
            created_at: ms_to_iso(row.created_at),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogPage {
    pub entries: Vec<AuditLogEntry>,
    pub next_cursor: Option<String>,
}

fn decode_audit_cursor(cursor: &str) -> DomainResult<(i64, String)> {
    let (created_at, id) = cursor
        .split_once(':')
        .ok_or_else(|| DomainError::validation("Invalid audit cursor"))?;
    let created_at = created_at
        .parse::<i64>()
        .map_err(|_| DomainError::validation("Invalid audit cursor"))?;
    if created_at < 0 || id.is_empty() || id.contains(':') {
        return Err(DomainError::validation("Invalid audit cursor"));
    }
    Ok((created_at, id.to_string()))
}

pub async fn list_audit_logs_filtered(
    db: &Database,
    actor: &TeamActor,
    filter: AuditLogFilter,
) -> DomainResult<AuditLogPage> {
    assert_role(actor.role, Role::Admin)?;
    if filter
        .action
        .as_ref()
        .is_some_and(|value| value.trim().is_empty())
        || filter
            .actor_id
            .as_ref()
            .is_some_and(|value| value.trim().is_empty())
        || filter.from_ms.is_some_and(|value| value < 0)
        || filter.through_ms.is_some_and(|value| value < 0)
        || matches!((filter.from_ms, filter.through_ms), (Some(from), Some(through)) if through < from)
    {
        return Err(DomainError::validation("Invalid audit log filter"));
    }

    let cursor = filter
        .cursor
        .as_deref()
        .map(decode_audit_cursor)
        .transpose()?;
    let take = filter.take.unwrap_or(50).clamp(1, 500);
    let mut query = QueryBuilder::<Postgres>::new(
        r#"SELECT "id", "actorId", "actorLabel", "action", "targetType", "targetId", "summary", "createdAt" FROM "AuditLog" WHERE "teamId" = "#,
    );
    query.push_bind(&actor.team_id);
    if let Some(action) = filter.action.as_deref() {
        query.push(r#" AND "action" = "#).push_bind(action.trim());
    }
    if let Some(actor_id) = filter.actor_id.as_deref() {
        query
            .push(r#" AND "actorId" = "#)
            .push_bind(actor_id.trim());
    }
    if let Some(from_ms) = filter.from_ms {
        query.push(r#" AND "createdAt" >= "#).push_bind(from_ms);
    }
    if let Some(through_ms) = filter.through_ms {
        query.push(r#" AND "createdAt" <= "#).push_bind(through_ms);
    }
    if let Some((created_at, id)) = cursor.as_ref() {
        query
            .push(r#" AND ("createdAt" < "#)
            .push_bind(*created_at)
            .push(r#" OR ("createdAt" = "#)
            .push_bind(*created_at)
            .push(r#" AND "id" < "#)
            .push_bind(id)
            .push("))");
    }
    query
        .push(r#" ORDER BY "createdAt" DESC, "id" DESC LIMIT "#)
        .push_bind(take + 1);

    let mut rows: Vec<AuditLogRow> = query
        .build_query_as()
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let has_more = rows.len() > take as usize;
    rows.truncate(take as usize);
    let next_cursor = if has_more {
        rows.last()
            .map(|row| format!("{}:{}", row.created_at, row.id))
    } else {
        None
    };
    Ok(AuditLogPage {
        entries: rows.into_iter().map(Into::into).collect(),
        next_cursor,
    })
}

pub async fn list_audit_logs(
    db: &Database,
    actor: &TeamActor,
    limit: i64,
) -> DomainResult<Vec<Value>> {
    let page = list_audit_logs_filtered(
        db,
        actor,
        AuditLogFilter {
            take: Some(limit),
            ..Default::default()
        },
    )
    .await?;
    page.entries
        .into_iter()
        .map(|entry| serde_json::to_value(entry).map_err(|e| DomainError::Internal(e.to_string())))
        .collect()
}

pub(crate) fn csv_safe_cell(value: impl Into<String>) -> String {
    let value = value.into();
    if value
        .chars()
        .next()
        .is_some_and(|first| matches!(first, '=' | '+' | '-' | '@' | '\t' | '\r'))
    {
        format!("'{value}")
    } else {
        value
    }
}

pub async fn export_issues_csv(db: &Database, actor: &TeamActor) -> DomainResult<String> {
    actor.principal.require_scope("issues:read")?;
    let count: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "Issue" WHERE "teamId"=$1 AND "archivedAt" IS NULL"#,
    )
    .bind(&actor.team_id)
    .fetch_one(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut wtr = csv::Writer::from_writer(Vec::new());
    wtr.write_record([
        "Identifier",
        "Number",
        "Title",
        "Status",
        "Priority",
        "Estimate",
        "AssigneeId",
        "ProjectId",
        "CreatedAt",
    ])
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    for offset in (0..count).step_by(500) {
        let issues = crate::issues::list_issues(
            db,
            actor,
            crate::issues::ListIssuesFilter {
                limit: Some(500),
                offset: Some(offset),
                ..Default::default()
            },
        )
        .await?;
        for i in issues {
            wtr.write_record([
                csv_safe_cell(i.identifier),
                i.number.to_string(),
                csv_safe_cell(i.title),
                csv_safe_cell(i.status),
                csv_safe_cell(i.priority),
                csv_safe_cell(i.estimate),
                csv_safe_cell(i.assignee_id.unwrap_or_default()),
                csv_safe_cell(i.project_id.unwrap_or_default()),
                csv_safe_cell(i.created_at),
            ])
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
    }
    let bytes = wtr
        .into_inner()
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    String::from_utf8(bytes).map_err(|e| DomainError::Internal(e.to_string()))
}
