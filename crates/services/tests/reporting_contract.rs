use serde_json::Value;
use verk_domain::{DomainError, Role, TeamActor, new_id};
use verk_services::AppServices;
use verk_services::auth::{authenticate_session, register_user, resolve_team_actor};
use verk_services::issues::{CreateIssueInput, create_issue};
use verk_services::planning::create_project;
use verk_services::reporting::{
    AuditLogFilter, ReportWindow, export_issues_csv, get_flow_report_for_window,
    get_team_analytics_for_window, list_audit_logs_filtered,
};
use verk_services::teams::{CreateTeamInput, create_team};

const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;
const THROUGH: i64 = 1_800_000_000_000;

async fn owner_fixture() -> (AppServices, TeamActor) {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let auth = register_user(
        &services.db,
        "Reporting Owner",
        "reporting-contract@verk.test",
        "password123",
    )
    .await
    .unwrap();
    let principal = authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let team = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "Reporting Contract".into(),
            slug: None,
            key: Some("RPT".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Owner, None)
        .await
        .unwrap();
    (services, actor)
}

async fn project(services: &AppServices, actor: &TeamActor, name: &str) -> String {
    create_project(&services.db, actor, name, None, None, None, None, false)
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string()
}

async fn issue(
    services: &AppServices,
    actor: &TeamActor,
    title: &str,
    project_id: &str,
    cycle_id: &str,
    status: &str,
    priority: &str,
    estimate: &str,
) -> String {
    create_issue(
        &services.db,
        actor,
        CreateIssueInput {
            title: title.into(),
            project_id: Some(project_id.into()),
            cycle_id: Some(cycle_id.into()),
            status: Some(status.into()),
            priority: Some(priority.into()),
            estimate: Some(estimate.into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap()
    .id
}

#[tokio::test]
async fn fixed_window_metrics_are_deterministic_and_guest_project_scoped() {
    let (services, owner) = owner_fixture().await;
    let visible_project = project(&services, &owner, "Visible delivery").await;
    let visible_blocker = project(&services, &owner, "Visible blocker").await;
    let hidden_project = project(&services, &owner, "Hidden delivery").await;
    let hidden_blocker = project(&services, &owner, "Hidden blocker").await;
    let cycle_id = new_id();

    let mut tx = services.db.begin_write().await.unwrap();
    sqlx::query(r#"UPDATE "Team" SET "slaHours" = ? WHERE "id" = ?"#)
        .bind(r#"{"URGENT":12,"HIGH":24,"MEDIUM":48}"#)
        .bind(&owner.team_id)
        .execute(tx.conn())
        .await
        .unwrap();
    sqlx::query(
        r#"INSERT INTO "Cycle" ("id","teamId","name","startDate","endDate","isActive","capacityPoints","exceptionDates","createdAt","updatedAt") VALUES (?,?,'Fixed cycle',?,?,1,10,'[]',?,?)"#,
    )
    .bind(&cycle_id)
    .bind(&owner.team_id)
    .bind(THROUGH - 7 * DAY)
    .bind(THROUGH + DAY)
    .bind(THROUGH - 7 * DAY)
    .bind(THROUGH - 7 * DAY)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "CycleCapacity" ("id","cycleId","userId","points","daysOff") VALUES (?,?,?,?,0)"#,
    )
    .bind(new_id())
    .bind(&cycle_id)
    .bind(&owner.principal.user_id)
    .bind(10)
    .execute(tx.conn())
    .await
    .unwrap();
    for (project_id, status, target) in [
        (&visible_project, "IN_PROGRESS", Some(THROUGH - HOUR)),
        (&visible_blocker, "IN_PROGRESS", Some(THROUGH + DAY)),
        (&hidden_project, "IN_PROGRESS", Some(THROUGH + DAY)),
        (&hidden_blocker, "COMPLETED", Some(THROUGH - DAY)),
    ] {
        sqlx::query(r#"UPDATE "Project" SET "status" = ?, "targetDate" = ? WHERE "id" = ?"#)
            .bind(status)
            .bind(target)
            .bind(project_id)
            .execute(tx.conn())
            .await
            .unwrap();
    }
    sqlx::query(
        r#"INSERT INTO "ProjectUpdate" ("id","projectId","authorId","body","health","createdAt","updatedAt") VALUES (?,?,?,'Risk','AT_RISK',?,?)"#,
    )
    .bind(new_id())
    .bind(&visible_project)
    .bind(&owner.principal.user_id)
    .bind(THROUGH - HOUR)
    .bind(THROUGH - HOUR)
    .execute(tx.conn())
    .await
    .unwrap();
    for (project_id, depends_on_id) in [
        (&visible_project, &visible_blocker),
        (&hidden_project, &hidden_blocker),
    ] {
        sqlx::query(
            r#"INSERT INTO "ProjectDependency" ("id","teamId","projectId","dependsOnId","createdAt") VALUES (?,?,?,?,?)"#,
        )
        .bind(new_id())
        .bind(&owner.team_id)
        .bind(project_id)
        .bind(depends_on_id)
        .bind(THROUGH - DAY)
        .execute(tx.conn())
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();

    let visible_wip = issue(
        &services,
        &owner,
        "Visible WIP",
        &visible_project,
        &cycle_id,
        "IN_PROGRESS",
        "HIGH",
        "FIVE",
    )
    .await;
    let visible_done = issue(
        &services,
        &owner,
        "Visible done",
        &visible_project,
        &cycle_id,
        "DONE",
        "HIGH",
        "THREE",
    )
    .await;
    let visible_todo = issue(
        &services,
        &owner,
        "Visible todo",
        &visible_project,
        &cycle_id,
        "TODO",
        "MEDIUM",
        "TWO",
    )
    .await;
    let hidden_wip = issue(
        &services,
        &owner,
        "Hidden WIP",
        &hidden_project,
        &cycle_id,
        "IN_PROGRESS",
        "URGENT",
        "EIGHT",
    )
    .await;
    let hidden_done = issue(
        &services,
        &owner,
        "Hidden done",
        &hidden_project,
        &cycle_id,
        "DONE",
        "HIGH",
        "ONE",
    )
    .await;

    let mut tx = services.db.begin_write().await.unwrap();
    for (id, created, started, completed) in [
        (
            &visible_wip,
            THROUGH - 48 * HOUR,
            Some(THROUGH - 36 * HOUR),
            None,
        ),
        (
            &visible_done,
            THROUGH - 30 * HOUR,
            Some(THROUGH - 24 * HOUR),
            Some(THROUGH - 6 * HOUR),
        ),
        (&visible_todo, THROUGH - 12 * HOUR, None, None),
        (
            &hidden_wip,
            THROUGH - 50 * HOUR,
            Some(THROUGH - 40 * HOUR),
            None,
        ),
        (
            &hidden_done,
            THROUGH - 20 * HOUR,
            Some(THROUGH - 12 * HOUR),
            Some(THROUGH - 2 * HOUR),
        ),
    ] {
        sqlx::query(
            r#"UPDATE "Issue" SET "createdAt"=?,"updatedAt"=?,"startedAt"=?,"completedAt"=? WHERE "id"=?"#,
        )
        .bind(created)
        .bind(created)
        .bind(started)
        .bind(completed)
        .bind(id)
        .execute(tx.conn())
        .await
        .unwrap();
    }
    sqlx::query(r#"DELETE FROM "CycleScopeEvent" WHERE "teamId" = ?"#)
        .bind(&owner.team_id)
        .execute(tx.conn())
        .await
        .unwrap();
    for (issue_id, number, kind, at) in [
        (&visible_wip, 1, "added", THROUGH - 2 * DAY),
        (&visible_wip, 1, "estimate", THROUGH - DAY),
        (&visible_done, 2, "state", THROUGH - 6 * HOUR),
        (&hidden_wip, 4, "removed", THROUGH - HOUR),
    ] {
        sqlx::query(
            r#"INSERT INTO "CycleScopeEvent" ("id","cycleId","teamId","issueId","issueNumber","kind","at") VALUES (?,?,?,?,?,?,?)"#,
        )
        .bind(new_id())
        .bind(&cycle_id)
        .bind(&owner.team_id)
        .bind(issue_id)
        .bind(number)
        .bind(kind)
        .bind(at)
        .execute(tx.conn())
        .await
        .unwrap();
    }
    for (issue_id, started, ended, source) in [
        (
            &visible_done,
            THROUGH - 24 * HOUR,
            THROUGH - 6 * HOUR,
            "visible-flow",
        ),
        (
            &hidden_done,
            THROUGH - 12 * HOUR,
            THROUGH - 2 * HOUR,
            "hidden-flow",
        ),
    ] {
        sqlx::query(
            r#"INSERT INTO "IssueStateHistory" ("id","issueId","name","type","startedAt","endedAt","sourceId") VALUES (?,?,'Started','started',?,?,?)"#,
        )
        .bind(new_id())
        .bind(issue_id)
        .bind(started)
        .bind(ended)
        .bind(source)
        .execute(tx.conn())
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();

    let window = ReportWindow::days_ending_at(3, THROUGH).unwrap();
    let owner_report = get_team_analytics_for_window(&services.db, &owner, window)
        .await
        .unwrap();
    assert_eq!(owner_report.total_issues, 5);
    assert_eq!(owner_report.wip.issues, 2);
    assert_eq!(owner_report.wip.estimate_points, 13);
    assert_eq!(owner_report.throughput.completed_issues, 2);
    assert_eq!(owner_report.sla.tracked_issues, 5);
    assert_eq!(owner_report.sla.breached_issues, 2);
    assert_eq!(owner_report.project_risk.active_projects, 3);
    assert_eq!(owner_report.project_risk.at_risk_projects, 1);
    assert_eq!(owner_report.dependency_health.dependencies, 2);
    assert_eq!(owner_report.dependency_health.blocked_dependencies, 1);
    assert_eq!(owner_report.capacity.available_points, 10);
    assert_eq!(owner_report.capacity.planned_points, 15);
    assert_eq!(owner_report.scope_changes.total, 4);
    assert_eq!(owner_report.historical_series.len(), 4);
    assert_eq!(
        owner_report
            .historical_series
            .iter()
            .map(|point| point.throughput)
            .sum::<i64>(),
        2
    );

    let mut guest = owner.clone();
    guest.role = Role::Guest;
    guest.principal.user_id = "guest-user".into();
    guest.guest_project_ids = vec![visible_project.clone(), visible_blocker.clone()];
    let guest_report = get_team_analytics_for_window(&services.db, &guest, window)
        .await
        .unwrap();
    assert_eq!(guest_report.total_issues, 3);
    assert_eq!(guest_report.wip.issues, 1);
    assert_eq!(guest_report.wip.estimate_points, 5);
    assert_eq!(guest_report.throughput.completed_issues, 1);
    assert_eq!(guest_report.project_risk.active_projects, 2);
    assert_eq!(guest_report.dependency_health.dependencies, 1);
    assert_eq!(guest_report.capacity.planned_points, 7);
    assert_eq!(guest_report.scope_changes.total, 3);
    assert_eq!(guest_report.scope_changes.removed, 0);
    assert_eq!(
        guest_report
            .historical_series
            .iter()
            .map(|point| point.throughput)
            .sum::<i64>(),
        1
    );

    let guest_flow = get_flow_report_for_window(&services.db, &guest, window)
        .await
        .unwrap();
    assert_eq!(guest_flow.completed_cycle_count, 1);
    assert_eq!(guest_flow.average_cycle_time_hours, 18.0);
    assert_eq!(guest_flow.median_cycle_time_hours, 18.0);
    assert_eq!(guest_flow.p90_cycle_time_hours, 18.0);
}

#[tokio::test]
async fn audit_cursor_filters_are_stable_and_issue_csv_is_safe() {
    let (services, owner) = owner_fixture().await;
    let project_id = project(&services, &owner, "Export project").await;
    create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "=2+2, \"quoted\"\nline".into(),
            project_id: Some(project_id),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();

    let csv = export_issues_csv(&services.db, &owner).await.unwrap();
    let mut reader = csv::Reader::from_reader(csv.as_bytes());
    let record = reader.records().next().unwrap().unwrap();
    assert_eq!(record.get(2), Some("'=2+2, \"quoted\"\nline"));
    assert_eq!(record.len(), 9);

    let mut tx = services.db.begin_write().await.unwrap();
    for (id, actor_id, action, created_at) in [
        ("audit-a", "actor-a", "member.removed", THROUGH - HOUR),
        ("audit-b", "actor-a", "member.removed", THROUGH - HOUR),
        ("audit-c", "actor-b", "issue.updated", THROUGH - 2 * HOUR),
    ] {
        sqlx::query(
            r#"INSERT INTO "AuditLog" ("id","teamId","actorId","actorLabel","action","targetType","summary","createdAt") VALUES (?,?,?,'Auditor',?,'test',?,?)"#,
        )
        .bind(id)
        .bind(&owner.team_id)
        .bind(actor_id)
        .bind(action)
        .bind(format!("summary-{id}"))
        .bind(created_at)
        .execute(tx.conn())
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();

    let first = list_audit_logs_filtered(
        &services.db,
        &owner,
        AuditLogFilter {
            action: Some("member.removed".into()),
            actor_id: Some("actor-a".into()),
            from_ms: Some(THROUGH - DAY),
            through_ms: Some(THROUGH),
            take: Some(1),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(first.entries[0].id, "audit-b");
    assert!(first.next_cursor.is_some());

    let second = list_audit_logs_filtered(
        &services.db,
        &owner,
        AuditLogFilter {
            action: Some("member.removed".into()),
            actor_id: Some("actor-a".into()),
            cursor: first.next_cursor,
            take: Some(1),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(second.entries[0].id, "audit-a");
    assert!(second.next_cursor.is_none());

    let invalid = list_audit_logs_filtered(
        &services.db,
        &owner,
        AuditLogFilter {
            cursor: Some("not-a-cursor".into()),
            ..Default::default()
        },
    )
    .await;
    assert!(matches!(invalid, Err(DomainError::Validation(_))));

    let value: Value = serde_json::to_value(&first.entries[0]).unwrap();
    assert_eq!(value["action"], "member.removed");
}
