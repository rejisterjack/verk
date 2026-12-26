use serde::{Deserialize, Serialize};

use crate::enums::Role;

/// Authenticated caller context passed into every service call.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Principal {
    pub user_id: String,
    pub email: String,
    pub name: Option<String>,
    pub via: AuthVia,
    pub api_key_id: Option<String>,
    pub service_account_id: Option<String>,
    pub scopes: Vec<String>,
}

impl Principal {
    pub fn has_scope(&self, required: &str) -> bool {
        self.scopes.iter().any(|scope| {
            scope == "*"
                || scope == required
                || (scope == "read" && required.ends_with(":read"))
                || (scope == "write"
                    && (required.ends_with(":read") || required.ends_with(":write")))
                || (required.ends_with(":read")
                    && scope.strip_suffix(":write") == required.strip_suffix(":read"))
        })
    }

    pub fn require_scope(&self, required: &str) -> Result<(), crate::error::DomainError> {
        if self.has_scope(required) {
            Ok(())
        } else {
            Err(crate::error::DomainError::forbidden(format!(
                "Credential requires scope {required}"
            )))
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AuthVia {
    Session,
    ApiKey,
    OAuth,
    ServiceAccount,
}

/// Resolved team-scoped caller context.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamActor {
    pub principal: Principal,
    pub workspace_id: String,
    pub team_id: String,
    pub team_slug: String,
    pub team_key: String,
    pub role: Role,
    pub guest_project_ids: Vec<String>,
}

/// Validates a relative storage key to prevent directory traversal (`lib/object-storage`).
pub fn validate_storage_key(key: &str) -> Result<String, crate::error::DomainError> {
    let trimmed = key.trim().trim_start_matches('/');
    if trimmed.is_empty() || trimmed.len() > 512 {
        return Err(crate::error::DomainError::validation("Invalid file key"));
    }
    if trimmed.contains('\\') || trimmed.contains('\0') {
        return Err(crate::error::DomainError::validation(
            "File key contains forbidden characters",
        ));
    }
    for segment in trimmed.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(crate::error::DomainError::validation(
                "File key escapes storage root",
            ));
        }
    }
    Ok(trimmed.to_string())
}
