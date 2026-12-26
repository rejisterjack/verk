use std::collections::BTreeSet;

use verk_server::route_catalog::{RouteMethod, route_catalog};

#[test]
fn catalog_is_unique_deterministic_and_includes_explicit_non_api_routes() {
    let routes = route_catalog();
    let unique = routes
        .iter()
        .map(|route| (route.method, route.path))
        .collect::<BTreeSet<_>>();

    assert_eq!(unique.len(), routes.len(), "duplicate method/path route");
    assert!(routes.windows(2).all(|pair| pair[0] != pair[1]));
    assert!(routes.iter().any(|route| {
        route.method == RouteMethod::Get && route.path == "/.well-known/mcp/server-card.json"
    }));
    assert!(
        routes
            .iter()
            .any(|route| route.method == RouteMethod::Get && route.path == "/llms.txt")
    );
    assert!(
        routes
            .iter()
            .any(|route| route.method == RouteMethod::Get && route.path == "/llms-full.txt")
    );
    assert!(!routes.iter().any(|route| route.path == "/"));
}

#[test]
fn catalog_covers_mcp_collaboration_and_normalizes_catch_alls() {
    let routes = route_catalog();

    for path in ["/api/mcp", "/api/mcp/readonly", "/api/mcp/teams/{teamId}"] {
        assert!(
            routes
                .iter()
                .any(|route| route.method == RouteMethod::Post && route.path == path)
        );
    }
    assert!(routes.iter().any(|route| {
        route.method == RouteMethod::Get
            && route.path == "/api/teams/{teamId}/documents/{docId}/collab"
    }));

    let file_route = routes
        .iter()
        .find(|route| route.path == "/api/files/{*key}")
        .expect("file catch-all route");
    assert_eq!(file_route.openapi_path(), "/api/files/{key}");
}
