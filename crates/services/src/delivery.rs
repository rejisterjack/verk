//! A trusted mail adapter receives reset links over HTTPS, never through the
//! public forgot-password response. A retry retains the same idempotency key.
use crate::AppServices;
use std::time::Duration;
use verk_domain::{DomainError, DomainResult, now_ms};

fn unavailable() -> DomainError {
    DomainError::Unavailable("Password recovery delivery unavailable".into())
}

pub struct MailAdapter {
    endpoint: reqwest::Url,
    key: String,
    client: reqwest::Client,
}

impl MailAdapter {
    pub fn configured() -> Option<Self> {
        let endpoint = reqwest::Url::parse(&std::env::var("VERK_MAIL_ENDPOINT").ok()?).ok()?;
        let key = std::env::var("VERK_MAIL_TOKEN").ok()?;
        if endpoint.scheme() != "https"
            || endpoint.password().is_some()
            || !endpoint.username().is_empty()
            || key.trim().is_empty()
        {
            return None;
        }
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .ok()?;
        Some(Self {
            endpoint,
            key,
            client,
        })
    }

    pub(crate) async fn send_request_code(&self, to: &str, code: &str) -> DomainResult<()> {
        let error = || DomainError::Unavailable("Could not deliver the verification code".into());
        let response=self.client.post(self.endpoint.clone()).bearer_auth(&self.key)
            .header("Idempotency-Key",verk_domain::new_id())
            .json(&serde_json::json!({"to":to,"template":"request-verification","code":code,"expiresInMinutes":10}))
            .send().await.map_err(|_|error())?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(error())
        }
    }

    pub async fn deliver_next(&self, app: &AppServices) -> DomainResult<bool> {
        let now = now_ms();
        let mut tx = app.db.begin_write().await?;
        sqlx::query(
            r#"DELETE FROM "VerificationToken" WHERE "resetUserId" IS NOT NULL AND "expires" <= ?"#,
        )
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|_| unavailable())?;
        let next: Option<(String, String)> = sqlx::query_as(
            r#"
            UPDATE "ResetDelivery" SET "attempts"="attempts"+1,"nextAttempt"=?
            WHERE "id" = (SELECT d."id" FROM "ResetDelivery" d
              JOIN "VerificationToken" v ON v."token"=d."tokenHash"
              JOIN "User" u ON v."resetUserId"=u."id"
              WHERE d."nextAttempt"<=? AND d."attempts"<10
              AND v."identifier"='reset:' || lower(u."email")
              ORDER BY d."nextAttempt",d."id" LIMIT 1)
            RETURNING "id","payload""#,
        )
        .bind(now + 60_000)
        .bind(now)
        .fetch_optional(tx.conn())
        .await
        .map_err(|_| unavailable())?;
        tx.commit().await?;
        let Some((id, payload)) = next else {
            return Ok(false);
        };
        let message = app.secrets.decrypt(&payload).map_err(|_| unavailable())?;
        let result = self
            .client
            .post(self.endpoint.clone())
            .bearer_auth(&self.key)
            .header("Idempotency-Key", &id)
            .header("Content-Type", "application/json")
            .body(message)
            .send()
            .await
            .map_err(|_| unavailable())?;
        if !result.status().is_success() {
            return Err(unavailable());
        }
        let mut tx = app.db.begin_write().await?;
        sqlx::query(r#"DELETE FROM "ResetDelivery" WHERE "id"=?"#)
            .bind(id)
            .execute(tx.conn())
            .await
            .map_err(|_| unavailable())?;
        tx.commit().await?;
        Ok(true)
    }
}

const DAY: i64 = 86_400_000;
fn delivery_error(_: sqlx::Error) -> DomainError {
    DomainError::Unavailable("Notification queue unavailable".into())
}

/// Queue references, never addresses or notification bodies. A daily digest
/// represents one UTC day for one recipient and team.
pub(crate) async fn queue_inbox_tx(
    tx: &mut verk_db::WriteTx,
    user: &str,
    team: &str,
    id: &str,
    now: i64,
) -> DomainResult<()> {
    let mode: Option<String> = sqlx::query_scalar(
        r#"SELECT emailMode FROM NotificationPreference WHERE userId=? AND emailMode<>'off'"#,
    )
    .bind(user)
    .fetch_optional(tx.conn())
    .await
    .map_err(delivery_error)?;
    let Some(mode) = mode else { return Ok(()) };
    let daily = mode == "daily";
    let start = now - now % DAY;
    let channel = if daily { "digest" } else { "mail" };
    let key = if daily {
        format!("inbox:{team}:{user}:{start}")
    } else {
        format!("inbox:{id}")
    };
    let payload = serde_json::json!({"team":team,"notice":id,"start":start,"mode":mode});
    sqlx::query(r#"
        INSERT INTO OutboundDelivery (id,workspaceId,channel,recipient,dedupeKey,nextAttemptAt,payloadJson,createdAt,updatedAt)
        SELECT ?,t.workspaceId,?,?,?,?,?,?,? FROM Team t JOIN Membership m ON m.teamId=t.id AND m.userId=?
        WHERE t.id=? AND t.workspaceId IS NOT NULL
        ON CONFLICT(workspaceId,channel,dedupeKey) DO NOTHING
    "#).bind(verk_domain::new_id()).bind(channel).bind(user).bind(key)
      .bind(if daily{start+DAY}else{now}).bind(payload.to_string()).bind(now).bind(now).bind(user).bind(team)
      .execute(tx.conn()).await.map_err(delivery_error)?;
    Ok(())
}

impl MailAdapter {
    pub async fn deliver_inbox(&self, app: &AppServices) -> DomainResult<bool> {
        let now = now_ms();
        let mut tx = app.db.begin_write().await?;
        let next:Option<(String,String,i64)>=sqlx::query_as(r#"
            UPDATE OutboundDelivery SET status='sending',attempts=attempts+1,nextAttemptAt=?,updatedAt=?
            WHERE id=(SELECT id FROM OutboundDelivery WHERE status IN ('sending','pending')
              AND channel IN ('mail','digest') AND dedupeKey LIKE 'inbox:%' AND nextAttemptAt<=?
              ORDER BY nextAttemptAt,id LIMIT 1)
            RETURNING id,channel,attempts
        "#).bind(now+60000).bind(now).bind(now).fetch_optional(tx.conn()).await.map_err(delivery_error)?;
        let Some((id, channel, attempt)) = next else {
            tx.commit().await?;
            return Ok(false);
        };
        // Re-evaluate authorization, mutes, snoozes and read state on every retry.
        let recipient:Option<(String,i64)>=sqlx::query_as(r#"
            SELECT u.email,count(*) FROM OutboundDelivery d
            JOIN "User" u ON u.id=d.recipient AND u.disabled=0 AND u.emailVerified IS NOT NULL
            JOIN NotificationPreference p ON p.userId=u.id AND p.emailMode=json_extract(d.payloadJson,'$.mode')
            JOIN Team t ON t.id=json_extract(d.payloadJson,'$.team') AND t.workspaceId=d.workspaceId
            JOIN Membership m ON m.userId=u.id AND m.teamId=t.id
            JOIN Notification n ON n.userId=u.id AND n.teamId=t.id
            LEFT JOIN Issue i ON i.id=n.issueId AND i.teamId=t.id
            WHERE d.id=? AND n.readAt IS NULL AND n.archivedAt IS NULL
              AND (n.snoozedUntil IS NULL OR n.snoozedUntil<=?)
              AND ((d.channel='mail' AND n.id=json_extract(d.payloadJson,'$.notice'))
               OR (d.channel='digest' AND n.createdAt>=json_extract(d.payloadJson,'$.start')
                AND n.createdAt<json_extract(d.payloadJson,'$.start')+86400000 AND n.createdAt>=d.createdAt))
              AND NOT EXISTS(SELECT 1 FROM json_each(p.mutedTypes) WHERE upper(value) IN ('*',n.type))
              AND NOT EXISTS(SELECT 1 FROM json_each(p.emailMuted) WHERE upper(value) IN ('*',n.type))
              AND (n.issueId IS NULL OR (i.id IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM IssueDeletion x WHERE x.issueId=i.id AND x.purgedAt IS NULL)
                AND (i.visibility<>'RESTRICTED' OR m.role IN ('ADMIN','OWNER') OR u.id IN (i.creatorId,i.assigneeId))
                AND (m.role<>'GUEST' OR json_array_length(m.guestProjectIds)=0 OR i.projectId IN (SELECT value FROM json_each(m.guestProjectIds)))))
            GROUP BY u.id,u.email
        "#).bind(&id).bind(now).fetch_optional(tx.conn()).await.map_err(delivery_error)?;
        tx.commit().await?;
        let status = if let Some((to, count)) = recipient {
            let template = if channel == "digest" {
                "inbox-digest"
            } else {
                "inbox-alert"
            };
            let response = self
                .client
                .post(self.endpoint.clone())
                .bearer_auth(&self.key)
                .header("Idempotency-Key", &id)
                .json(&serde_json::json!({"to":to,"template":template,"count":count}))
                .send()
                .await;
            match response {
                Ok(r) if r.status().is_success() => "sent",
                Ok(r)
                    if r.status().is_client_error()
                        && !matches!(r.status().as_u16(), 408 | 429) =>
                {
                    "failed"
                }
                _ if attempt >= 8 => "failed",
                _ => "pending",
            }
        } else {
            "suppressed"
        };
        let mut tx = app.db.begin_write().await?;
        let finished = now_ms();
        let retry =
            (status == "pending").then(|| finished + 30_000 * (1i64 << attempt.clamp(0, 7)));
        sqlx::query(r#"UPDATE OutboundDelivery SET status=?,nextAttemptAt=?,deliveredAt=?,updatedAt=?,lastError=?
            WHERE id=? AND status='sending' AND attempts=?"#)
            .bind(status).bind(retry).bind((status=="sent").then_some(finished)).bind(finished)
            .bind(matches!(status,"pending"|"failed").then_some("Relay delivery failed"))
            .bind(id).bind(attempt).execute(tx.conn()).await.map_err(delivery_error)?;
        tx.commit().await?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn mail_retries_reuse_the_receipt_and_release_the_database() {
        let app = AppServices::initialize_in_memory().await.unwrap();
        let email = "alice@example.test";
        crate::auth::register_user(&app.db, "Alice", email, "test-password")
            .await
            .unwrap();
        crate::oauth_and_privacy::request_password_reset(&app, email)
            .await
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adapter = MailAdapter {
            endpoint: format!("http://{}/send", listener.local_addr().unwrap())
                .parse()
                .unwrap(),
            key: "test-only".into(),
            client: reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap(),
        };
        let db = app.db.clone();
        let receiver = tokio::spawn(async move {
            let mut previous = None;
            for status in ["503 Unavailable", "204 No Content"] {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                let mut buf = [0; 2048];
                loop {
                    let n = socket.read(&mut buf).await.unwrap();
                    assert!(n > 0);
                    request.extend_from_slice(&buf[..n]);
                    assert!(request.len() < 8192);
                    if request.ends_with(b"}") {
                        break;
                    }
                }
                let request = String::from_utf8(request).unwrap();
                let (headers, body) = request.split_once("\r\n\r\n").unwrap();
                let headers = headers.to_lowercase();
                assert!(headers.contains("authorization: bearer test-only"));
                let id = headers
                    .lines()
                    .find_map(|line| line.strip_prefix("idempotency-key: "))
                    .unwrap();
                assert!(!id.is_empty());
                if let Some(old) = previous.replace(id.to_string()) {
                    assert_eq!(old, id);
                }
                let message: serde_json::Value = serde_json::from_str(body).unwrap();
                assert_eq!(message["to"], email);
                assert!(message["resetUrl"].as_str().unwrap().contains("/reset/"));
                // A slow provider must not hold the serialized writer.
                db.begin_write().await.unwrap().commit().await.unwrap();
                socket
                    .write_all(
                        format!(
                            "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        )
                        .as_bytes(),
                    )
                    .await
                    .unwrap();
            }
        });
        assert!(adapter.deliver_next(&app).await.is_err());
        assert!(!adapter.deliver_next(&app).await.unwrap());
        let mut tx = app.db.begin_write().await.unwrap();
        sqlx::query(r#"UPDATE "ResetDelivery" SET "nextAttempt"=0"#)
            .execute(tx.conn())
            .await
            .unwrap();
        tx.commit().await.unwrap();
        assert!(adapter.deliver_next(&app).await.unwrap());
        receiver.await.unwrap();
        assert!(!adapter.deliver_next(&app).await.unwrap());
    }
}
