use verk_domain::{AuthVia, Principal};

fn principal(scopes: &[&str]) -> Principal {
    Principal {
        user_id: "user-1".into(),
        email: "agent@verk.test".into(),
        name: None,
        via: AuthVia::ServiceAccount,
        api_key_id: None,
        service_account_id: Some("sa-1".into()),
        scopes: scopes.iter().map(|scope| (*scope).to_string()).collect(),
    }
}

#[test]
fn exact_and_coarse_scopes_are_enforced() {
    assert!(principal(&["issues:read"]).has_scope("issues:read"));
    assert!(!principal(&["issues:read"]).has_scope("issues:write"));
    assert!(principal(&["read"]).has_scope("knowledge:read"));
    assert!(!principal(&["read"]).has_scope("knowledge:write"));
    assert!(principal(&["write"]).has_scope("plans:write"));
    assert!(principal(&["write"]).has_scope("plans:read"));
    assert!(principal(&["issues:write"]).has_scope("issues:read"));
    assert!(principal(&["*"]).has_scope("issues:write"));
}
