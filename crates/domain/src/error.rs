use serde::Serialize;
use thiserror::Error;

/// Canonical domain & service error type matching Verk's TypeScript `AuthError`
/// and HTTP error contract (`{ error, code, details? }`).
#[derive(Debug, Error)]
pub enum DomainError {
    #[error("{0}")]
    Unauthorized(String),

    #[error("{0}")]
    Forbidden(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    Validation(String),

    #[error("{message}")]
    Conflict {
        message: String,
        current_revision: Option<i64>,
    },

    #[error("{message}")]
    RateLimited {
        message: String,
        retry_after_secs: u64,
    },

    #[error("{0}")]
    Unavailable(String),

    #[error("Workspace deletion completed. Create a new workspace to continue.")]
    WorkspaceDeleted,

    #[error(
        "Workspace cleanup is pending. Reconnect with the original connection details to retry."
    )]
    CleanupPending,

    #[error("{0}")]
    Internal(String),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorBody {
    pub error: String,
    pub code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_revision: Option<i64>,
}

impl DomainError {
    pub fn unauthorized(msg: impl Into<String>) -> Self {
        Self::Unauthorized(msg.into())
    }

    pub fn forbidden(msg: impl Into<String>) -> Self {
        Self::Forbidden(msg.into())
    }

    pub fn not_found(msg: impl Into<String>) -> Self {
        Self::NotFound(msg.into())
    }

    pub fn validation(msg: impl Into<String>) -> Self {
        Self::Validation(msg.into())
    }

    pub fn conflict(msg: impl Into<String>, current_revision: Option<i64>) -> Self {
        Self::Conflict {
            message: msg.into(),
            current_revision,
        }
    }

    pub fn status_code(&self) -> u16 {
        match self {
            Self::Unauthorized(_) => 401,
            Self::Forbidden(_) => 403,
            Self::NotFound(_) => 404,
            Self::Validation(_) => 400,
            Self::Conflict { .. } => 409,
            Self::RateLimited { .. } => 429,
            Self::Unavailable(_) | Self::CleanupPending => 503,
            Self::WorkspaceDeleted => 410,
            Self::Internal(_) => 500,
        }
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::Unauthorized(_) => "UNAUTHORIZED",
            Self::Forbidden(_) => "FORBIDDEN",
            Self::NotFound(_) => "NOT_FOUND",
            Self::Validation(_) => "VALIDATION_ERROR",
            Self::Conflict { .. } => "CONFLICT",
            Self::RateLimited { .. } => "RATE_LIMITED",
            Self::Unavailable(_) => "SERVICE_UNAVAILABLE",
            Self::WorkspaceDeleted => "WORKSPACE_DELETED",
            Self::CleanupPending => "CLEANUP_PENDING",
            Self::Internal(_) => "INTERNAL_ERROR",
        }
    }

    pub fn to_body(&self) -> ErrorBody {
        let current_revision = match self {
            Self::Conflict {
                current_revision, ..
            } => *current_revision,
            _ => None,
        };
        ErrorBody {
            error: match self {
                Self::Internal(_) => "An internal error occurred.".into(),
                _ => self.to_string(),
            },
            code: self.code(),
            current_revision,
        }
    }
}

pub type DomainResult<T> = Result<T, DomainError>;
