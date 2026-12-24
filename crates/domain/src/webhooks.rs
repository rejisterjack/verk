use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use url::Url;

use crate::error::{DomainError, DomainResult};
use crate::ids::ms_to_iso;

type HmacSha256 = Hmac<Sha256>;

/// Computes `sha256=<hex>` signature header matching `lib/webhook-sign.ts`.
pub fn sign_webhook_payload(secret: &str, body: &str) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(body.as_bytes());
    let result = mac.finalize().into_bytes();
    format!("sha256={}", hex::encode(result))
}

/// Constant-time verification of a `sha256=<hex>` or raw hex HMAC signature.
pub fn verify_webhook_signature(secret: &str, body: &str, signature_header: &str) -> bool {
    let expected = sign_webhook_payload(secret, body);
    let normalized = if signature_header.starts_with("sha256=") {
        signature_header.to_string()
    } else {
        format!("sha256={signature_header}")
    };
    constant_time_eq(expected.as_bytes(), normalized.as_bytes())
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// SSRF guard for outbound webhooks and imports: rejects private/loopback/link-local hosts
/// unless `allow_private` is explicitly enabled.
pub fn validate_webhook_url(raw: &str, allow_private: bool) -> DomainResult<Url> {
    let parsed = Url::parse(raw).map_err(|_| DomainError::validation("Invalid webhook URL"))?;
    match parsed.scheme() {
        "https" => {}
        "http" if allow_private => {}
        "http" => {
            return Err(DomainError::validation(
                "Webhook URL must use HTTPS unless WEBHOOK_ALLOW_PRIVATE=1",
            ));
        }
        _ => {
            return Err(DomainError::validation(
                "Webhook URL must use http or https",
            ));
        }
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| DomainError::validation("Webhook URL missing host"))?
        .to_lowercase();

    if !allow_private {
        if host == "localhost"
            || host.ends_with(".local")
            || host.ends_with(".internal")
            || host == "::1"
            || host == "[::1]"
        {
            return Err(DomainError::validation(
                "Webhook URL cannot target localhost or private network hosts",
            ));
        }
        if let Ok(ip) = host.trim_matches(['[', ']']).parse::<std::net::IpAddr>() {
            let is_private = match ip {
                std::net::IpAddr::V4(v4) => {
                    v4.is_loopback()
                        || v4.is_private()
                        || v4.is_link_local()
                        || v4.is_unspecified()
                        || v4.is_broadcast()
                }
                std::net::IpAddr::V6(v6) => {
                    v6.is_loopback() || v6.is_unspecified() || (v6.segments()[0] & 0xfe00) == 0xfc00
                }
            };
            if is_private {
                return Err(DomainError::validation(
                    "Webhook URL cannot target private IP addresses",
                ));
            }
        }
    }
    Ok(parsed)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinearWebhookEnvelope {
    pub action: String,
    #[serde(rename = "type")]
    pub resource_type: String,
    pub data: serde_json::Value,
    pub url: Option<String>,
    pub created_at: String,
    pub organization_id: Option<String>,
    pub webhook_timestamp: i64,
    pub webhook_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_from: Option<serde_json::Value>,
}

/// Maps a Verk event name to Linear's `(action, type)` pair (`lib/webhook-envelope.ts`).
pub fn linear_event_mapping(event: &str) -> Option<(&'static str, &'static str)> {
    match event {
        "issue.created" => Some(("create", "Issue")),
        "issue.updated" | "issue.archived" | "issue.restored" => Some(("update", "Issue")),
        "issue.deleted" => Some(("remove", "Issue")),
        "comment.created" => Some(("create", "Comment")),
        "comment.updated" => Some(("update", "Comment")),
        "comment.deleted" => Some(("remove", "Comment")),
        "attachment.created" => Some(("create", "Attachment")),
        "attachment.deleted" => Some(("remove", "Attachment")),
        "release.created" => Some(("create", "Release")),
        "release.updated" => Some(("update", "Release")),
        "release.deleted" => Some(("remove", "Release")),
        "releaseNote.created" => Some(("create", "ReleaseNote")),
        "releaseNote.updated" => Some(("update", "ReleaseNote")),
        "initiativeUpdate.created" => Some(("create", "InitiativeUpdate")),
        "initiativeUpdate.updated" => Some(("update", "InitiativeUpdate")),
        "projectUpdate.created" => Some(("create", "ProjectUpdate")),
        "projectUpdate.updated" => Some(("update", "ProjectUpdate")),
        "project.updated" => Some(("update", "Project")),
        "cycle.advanced" => Some(("update", "Cycle")),
        _ => None,
    }
}

pub fn build_webhook_body(
    format: &str,
    event: &str,
    team_id: &str,
    webhook_id: &str,
    payload: serde_json::Value,
    updated_from: Option<serde_json::Value>,
    now_ms: i64,
) -> (String, Option<&'static str>) {
    if format == "linear"
        && let Some((action, resource_type)) = linear_event_mapping(event)
    {
        let env = LinearWebhookEnvelope {
            action: action.to_string(),
            resource_type: resource_type.to_string(),
            data: payload,
            url: None,
            created_at: ms_to_iso(now_ms),
            organization_id: Some(team_id.to_string()),
            webhook_timestamp: now_ms,
            webhook_id: webhook_id.to_string(),
            updated_from,
        };
        return (
            serde_json::to_string(&env).unwrap_or_else(|_| "{}".to_string()),
            Some(resource_type),
        );
    }
    let body = serde_json::json!({
        "event": event,
        "teamId": team_id,
        "payload": payload,
    });
    (body.to_string(), None)
}
