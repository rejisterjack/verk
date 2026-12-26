use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_server::{build_router, graphql::graphql_schema_sdl};
use verk_services::AppServices;

const CURRENT_SCHEMA: &str = include_str!("snapshots/current_graphql_schema.graphql");

async fn post(
    app: &axum::Router,
    uri: &str,
    cookie: Option<&str>,
    body: Value,
) -> (StatusCode, Option<String>, Value) {
    let mut builder = Request::builder()
        .method("POST")
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json");
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    let response = app
        .clone()
        .oneshot(builder.body(Body::from(body.to_string())).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let cookie = response
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.split(';').next().unwrap_or(value).to_string());
    let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, cookie, body)
}

fn root_fields(body: &Value, root: &str) -> Vec<String> {
    body["data"][root]["fields"]
        .as_array()
        .expect("introspection root fields")
        .iter()
        .map(|field| field["name"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn current_shared_schema_matches_the_checked_in_snapshot() {
    assert_eq!(graphql_schema_sdl(), CURRENT_SCHEMA);
}

#[tokio::test]
async fn graphql_roots_and_http_introspection_authorization_are_exact() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let introspection = json!({
        "query": "{ query: __type(name: \"QueryRoot\") { fields { name } } mutation: __type(name: \"MutationRoot\") { fields { name } } }"
    });

    let (status, _, _) = post(&app, "/api/graphql", None, introspection.clone()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _, _) = post(
        &app,
        "/api/teams/not-a-team/graphql",
        None,
        introspection.clone(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, cookie, _) = post(
        &app,
        "/api/auth/register",
        None,
        json!({ "name": "Contract", "email": "graphql-contract@verk.local", "password": "password123" }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let cookie = cookie.unwrap();
    let (status, _, team) = post(
        &app,
        "/api/teams",
        Some(&cookie),
        json!({ "name": "GraphQL Contract", "key": "GQL" }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let team_id = team["team"]["id"].as_str().unwrap();

    let expected_queries = vec![
        "viewer",
        "team",
        "teams",
        "issue",
        "issues",
        "searchIssues",
        "projects",
        "cycles",
        "labels",
        "workflowStatuses",
        "members",
        "initiatives",
        "releases",
        "views",
    ];
    let expected_mutations = vec![
        "createIssue",
        "issueCreate",
        "updateIssue",
        "issueUpdate",
        "issueArchive",
        "issueUnarchive",
        "addComment",
        "createProject",
        "createCycle",
        "createLabel",
        "createInitiative",
        "createRelease",
    ];

    let mut observed = Vec::new();
    for uri in [
        format!("/api/teams/{team_id}/graphql"),
        "/api/graphql".to_string(),
    ] {
        let (status, _, body) = post(&app, &uri, Some(&cookie), introspection.clone()).await;
        assert_eq!(status, StatusCode::OK, "{uri}: {body}");
        assert_eq!(root_fields(&body, "query"), expected_queries, "{uri}");
        assert_eq!(root_fields(&body, "mutation"), expected_mutations, "{uri}");
        observed.push(body);
    }

    // There is one shared schema today, not a fabricated second Linear schema.
    assert_eq!(observed[0]["data"], observed[1]["data"]);
}
