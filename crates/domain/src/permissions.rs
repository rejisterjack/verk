use crate::enums::Role;
use crate::error::{DomainError, DomainResult};

/// Enforces minimum team role (matching `lib/roles.ts::assertRole`).
pub fn assert_role(actual: Role, minimum: Role) -> DomainResult<()> {
    if actual.satisfies(minimum) {
        Ok(())
    } else {
        Err(DomainError::forbidden(format!(
            "Requires {minimum} role or higher (current role: {actual})"
        )))
    }
}

/// Checks if a guest user with an optional project allowlist may view a given project.
/// An empty allowlist means unrestricted within the team (matching `lib/services/guest-scope.ts`).
pub fn guest_can_see_project(
    role: Role,
    allowed_project_ids: &[String],
    project_id: Option<&str>,
) -> bool {
    if role != Role::Guest || allowed_project_ids.is_empty() {
        return true;
    }
    match project_id {
        Some(pid) => allowed_project_ids.iter().any(|p| p == pid),
        None => false,
    }
}

/// Checks whether a principal can view an issue considering both guest scoping
/// and `RESTRICTED` issue visibility (`creatorId`, `assigneeId`, or Admin/Owner).
pub fn can_see_issue(
    role: Role,
    user_id: &str,
    allowed_project_ids: &[String],
    visibility: &str,
    project_id: Option<&str>,
    creator_id: &str,
    assignee_id: Option<&str>,
) -> bool {
    if !guest_can_see_project(role, allowed_project_ids, project_id) {
        return false;
    }
    if visibility == "RESTRICTED"
        && !role.satisfies(Role::Admin)
        && creator_id != user_id
        && assignee_id != Some(user_id)
    {
        return false;
    }
    true
}

/// Knowledge ACL capability levels (ordered from least to most privileged).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum KnowledgeCapability {
    None = 0,
    View = 1,
    Comment = 2,
    Edit = 3,
    Manage = 4,
}

impl KnowledgeCapability {
    pub fn from_str_opt(s: &str) -> Self {
        match s.to_uppercase().as_str() {
            "VIEW" => Self::View,
            "COMMENT" => Self::Comment,
            "EDIT" => Self::Edit,
            "MANAGE" => Self::Manage,
            _ => Self::None,
        }
    }
}
