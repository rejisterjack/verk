use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;

use serde_json::Value;
use verk_server::openapi::build_openapi_document;
use verk_server::route_catalog::route_catalog;

fn sdk_operation_manifest() -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../sdk/openapi-operations.json");
    serde_json::from_str(&fs::read_to_string(path).expect("read SDK operation manifest"))
        .expect("parse SDK operation manifest")
}

fn openapi_operations(document: &Value) -> BTreeSet<(String, String)> {
    document["paths"]
        .as_object()
        .expect("paths object")
        .iter()
        .flat_map(|(path, item)| {
            item.as_object()
                .expect("path item")
                .keys()
                .map(move |method| (method.to_ascii_uppercase(), path.clone()))
        })
        .collect()
}

#[test]
fn openapi_methods_and_paths_exactly_match_the_normalized_route_catalog() {
    let document = build_openapi_document("http://127.0.0.1:23817");
    let documented = openapi_operations(&document);
    let catalog = route_catalog()
        .into_iter()
        .map(|route| {
            (
                route.method.as_str().to_string(),
                route.openapi_path().into_owned(),
            )
        })
        .collect::<BTreeSet<_>>();

    assert_eq!(documented, catalog);
}

#[test]
fn every_operation_id_is_present_and_unique() {
    let document = build_openapi_document("http://127.0.0.1:23817");
    let operations = document["paths"]
        .as_object()
        .expect("paths object")
        .values()
        .flat_map(|item| item.as_object().expect("path item").values());
    let mut operation_ids = BTreeSet::new();
    let mut operation_count = 0;

    for operation in operations {
        operation_count += 1;
        let operation_id = operation["operationId"]
            .as_str()
            .expect("operationId on every operation");
        assert!(
            operation_ids.insert(operation_id),
            "duplicate operationId: {operation_id}"
        );
    }

    assert_eq!(operation_ids.len(), operation_count);
}

#[test]
fn sdk_operation_manifest_references_canonical_openapi_operations() {
    let document = build_openapi_document("http://127.0.0.1:23817");
    let manifest = sdk_operation_manifest();
    let entries = manifest.as_array().expect("operation manifest array");
    let mut sdk_methods = BTreeSet::new();

    for entry in entries {
        let sdk_method = entry["sdkMethod"].as_str().expect("SDK method");
        let method = entry["method"]
            .as_str()
            .expect("HTTP method")
            .to_ascii_lowercase();
        let path = entry["path"].as_str().expect("OpenAPI path");
        let operation_id = entry["operationId"].as_str().expect("operation ID");
        assert!(
            sdk_methods.insert(sdk_method),
            "duplicate SDK method: {sdk_method}"
        );

        let operation = &document["paths"][path][&method];
        assert!(
            operation.is_object(),
            "{sdk_method} references undeclared operation {} {path}",
            method.to_ascii_uppercase()
        );
        assert_eq!(
            operation["operationId"].as_str(),
            Some(operation_id),
            "operationId drift for {sdk_method}"
        );
        assert!(
            operation["responses"].is_object(),
            "{sdk_method} must reference an operation with a response contract"
        );
    }
}

#[test]
fn every_operation_has_responses_and_declares_required_path_parameters() {
    let document = build_openapi_document("http://127.0.0.1:23817");

    for (path, item) in document["paths"].as_object().expect("paths object") {
        let expected_parameters = path
            .split('{')
            .skip(1)
            .map(|part| part.split_once('}').expect("closed path parameter").0)
            .collect::<BTreeSet<_>>();

        for (method, operation) in item.as_object().expect("path item") {
            assert!(
                operation["responses"].is_object(),
                "{method} {path} must declare responses"
            );
            let declared_parameters = operation["parameters"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|parameter| parameter["in"] == "path")
                .map(|parameter| {
                    assert_eq!(parameter["required"], true, "{method} {path}");
                    parameter["name"].as_str().expect("path parameter name")
                })
                .collect::<BTreeSet<_>>();
            assert_eq!(declared_parameters, expected_parameters, "{method} {path}");
        }
    }
}

#[test]
fn detailed_operations_and_component_schemas_are_retained() {
    let document = build_openapi_document("http://127.0.0.1:23817");

    assert!(document["components"]["schemas"]["Issue"].is_object());
    assert!(document["components"]["schemas"]["Team"].is_object());
    assert_eq!(
        document["paths"]["/api/teams/{teamId}/issues/{issueId}"]["patch"]["parameters"][0]["name"],
        "If-Match"
    );
    assert_eq!(
        document["paths"]["/api/mcp/teams/{teamId}"]["post"]["tags"][0],
        "MCP"
    );
    assert!(document["paths"]["/api/files/{*key}"].is_null());
    assert!(document["paths"]["/api/files/{key}"]["get"].is_object());
}

#[test]
fn claiming_requires_both_values_from_the_task_preview() {
    let document = build_openapi_document("http://127.0.0.1:23817");
    let operation = &document["paths"]["/api/teams/{teamId}/agent/claims"]["post"];
    let schema = &operation["requestBody"]["content"]["application/json"]["schema"];
    assert_eq!(
        schema["required"],
        serde_json::json!(["expectedRevision", "expectedContextHash"])
    );
    assert_eq!(
        schema["properties"]["expectedContextHash"]["pattern"],
        "^[a-f0-9]{64}$"
    );
    assert!(operation["responses"]["409"].is_object());
}
