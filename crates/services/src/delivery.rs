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
