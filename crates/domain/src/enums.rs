use serde::{Deserialize, Serialize};
use std::fmt;
use std::str::FromStr;

use crate::error::DomainError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Role {
    Guest,
    Member,
    Admin,
    Owner,
}

impl Role {
    pub fn rank(self) -> u8 {
        match self {
            Self::Guest => 0,
            Self::Member => 1,
            Self::Admin => 2,
            Self::Owner => 3,
        }
    }

    pub fn satisfies(self, minimum: Role) -> bool {
        self.rank() >= minimum.rank()
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Guest => "GUEST",
            Self::Member => "MEMBER",
            Self::Admin => "ADMIN",
            Self::Owner => "OWNER",
        }
    }
}

impl fmt::Display for Role {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for Role {
    type Err = DomainError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_uppercase().as_str() {
            "GUEST" => Ok(Self::Guest),
            "MEMBER" => Ok(Self::Member),
            "ADMIN" => Ok(Self::Admin),
            "OWNER" => Ok(Self::Owner),
            other => Err(DomainError::validation(format!("Unknown role: {other}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum IssueStatus {
    Backlog,
    Todo,
    InProgress,
    Done,
    Cancelled,
}

impl IssueStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Backlog => "BACKLOG",
            Self::Todo => "TODO",
            Self::InProgress => "IN_PROGRESS",
            Self::Done => "DONE",
            Self::Cancelled => "CANCELLED",
        }
    }

    pub fn default_workflow_type(self) -> WorkflowStatusType {
        match self {
            Self::Backlog => WorkflowStatusType::Backlog,
            Self::Todo => WorkflowStatusType::Unstarted,
            Self::InProgress => WorkflowStatusType::Started,
            Self::Done => WorkflowStatusType::Completed,
            Self::Cancelled => WorkflowStatusType::Canceled,
        }
    }
}

impl fmt::Display for IssueStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for IssueStatus {
    type Err = DomainError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_uppercase().as_str() {
            "BACKLOG" => Ok(Self::Backlog),
            "TODO" => Ok(Self::Todo),
            "IN_PROGRESS" => Ok(Self::InProgress),
            "DONE" => Ok(Self::Done),
            "CANCELLED" | "CANCELED" => Ok(Self::Cancelled),
            other => Err(DomainError::validation(format!("Unknown status: {other}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkflowStatusType {
    Backlog,
    Unstarted,
    Started,
    Completed,
    Canceled,
    Triage,
    Duplicate,
}

impl WorkflowStatusType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Backlog => "backlog",
            Self::Unstarted => "unstarted",
            Self::Started => "started",
            Self::Completed => "completed",
            Self::Canceled => "canceled",
            Self::Triage => "triage",
            Self::Duplicate => "duplicate",
        }
    }

    pub fn coarse_status(self) -> IssueStatus {
        match self {
            Self::Backlog | Self::Triage => IssueStatus::Backlog,
            Self::Unstarted => IssueStatus::Todo,
            Self::Started => IssueStatus::InProgress,
            Self::Completed => IssueStatus::Done,
            Self::Canceled | Self::Duplicate => IssueStatus::Cancelled,
        }
    }
}

impl FromStr for WorkflowStatusType {
    type Err = DomainError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_lowercase().as_str() {
            "backlog" => Ok(Self::Backlog),
            "unstarted" => Ok(Self::Unstarted),
            "started" => Ok(Self::Started),
            "completed" => Ok(Self::Completed),
            "canceled" | "cancelled" => Ok(Self::Canceled),
            "triage" => Ok(Self::Triage),
            "duplicate" => Ok(Self::Duplicate),
            other => Err(DomainError::validation(format!(
                "Unknown workflow status type: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Priority {
    None,
    Urgent,
    High,
    Medium,
    Low,
}

impl Priority {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "NONE",
            Self::Urgent => "URGENT",
            Self::High => "HIGH",
            Self::Medium => "MEDIUM",
            Self::Low => "LOW",
        }
    }

    /// Linear integer priority: 0 = No priority, 1 = Urgent, 2 = High, 3 = Medium, 4 = Low.
    pub fn linear_value(self) -> i32 {
        match self {
            Self::None => 0,
            Self::Urgent => 1,
            Self::High => 2,
            Self::Medium => 3,
            Self::Low => 4,
        }
    }

    pub fn from_linear_value(v: i32) -> Result<Self, DomainError> {
        match v {
            0 => Ok(Self::None),
            1 => Ok(Self::Urgent),
            2 => Ok(Self::High),
            3 => Ok(Self::Medium),
            4 => Ok(Self::Low),
            _ => Err(DomainError::validation(format!(
                "Priority value must be between 0 and 4, got {v}"
            ))),
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::None => "No priority",
            Self::Urgent => "Urgent",
            Self::High => "High",
            Self::Medium => "Medium",
            Self::Low => "Low",
        }
    }
}

impl FromStr for Priority {
    type Err = DomainError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_uppercase().as_str() {
            "NONE" | "0" => Ok(Self::None),
            "URGENT" | "1" => Ok(Self::Urgent),
            "HIGH" | "2" => Ok(Self::High),
            "MEDIUM" | "3" => Ok(Self::Medium),
            "LOW" | "4" => Ok(Self::Low),
            other => Err(DomainError::validation(format!(
                "Unknown priority: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RelationType {
    Blocks,
    BlockedBy,
    Related,
    Parent,
    Child,
    Duplicate,
    DuplicatedBy,
}

impl RelationType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Blocks => "BLOCKS",
            Self::BlockedBy => "BLOCKED_BY",
            Self::Related => "RELATED",
            Self::Parent => "PARENT",
            Self::Child => "CHILD",
            Self::Duplicate => "DUPLICATE",
            Self::DuplicatedBy => "DUPLICATED_BY",
        }
    }

    pub fn inverse(self) -> Self {
        match self {
            Self::Blocks => Self::BlockedBy,
            Self::BlockedBy => Self::Blocks,
            Self::Related => Self::Related,
            Self::Parent => Self::Child,
            Self::Child => Self::Parent,
            Self::Duplicate => Self::DuplicatedBy,
            Self::DuplicatedBy => Self::Duplicate,
        }
    }
}

impl FromStr for RelationType {
    type Err = DomainError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_uppercase().as_str() {
            "BLOCKS" => Ok(Self::Blocks),
            "BLOCKED_BY" => Ok(Self::BlockedBy),
            "RELATED" | "SIMILAR" => Ok(Self::Related),
            "PARENT" => Ok(Self::Parent),
            "CHILD" => Ok(Self::Child),
            "DUPLICATE" => Ok(Self::Duplicate),
            "DUPLICATED_BY" => Ok(Self::DuplicatedBy),
            other => Err(DomainError::validation(format!(
                "Unknown relation type: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum IssueVisibility {
    Team,
    Restricted,
}

impl IssueVisibility {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Team => "TEAM",
            Self::Restricted => "RESTRICTED",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum NotificationType {
    Reminder,
    Assigned,
    Commented,
    StatusChanged,
    Mentioned,
    Subscribed,
}

impl NotificationType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Reminder => "REMINDER",
            Self::Assigned => "ASSIGNED",
            Self::Commented => "COMMENTED",
            Self::StatusChanged => "STATUS_CHANGED",
            Self::Mentioned => "MENTIONED",
            Self::Subscribed => "SUBSCRIBED",
        }
    }
}
