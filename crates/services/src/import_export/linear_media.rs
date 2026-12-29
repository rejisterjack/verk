//! Download only organization-scoped uploads. No redirects or remote URLs in error reports.
use super::*;
use crate::entitlements::{Resource, account};
use std::time::Duration;

const FILE_LIMIT: usize = 8 * 1024 * 1024;
const PAGE_LIMIT: usize = 24 * 1024 * 1024;
pub(super) struct Image {
    source: String,
    bytes: Vec<u8>,
    kind: &'static str,
    ext: &'static str,
    digest: String,
}
#[derive(Default)]
pub(super) struct Images {
    items: HashMap<String, Vec<Image>>,
    pub missed: HashSet<String>,
    pub written: Vec<String>,
}
async fn download(
    client: &reqwest::Client,
    key: &str,
    src: &str,
    remaining: usize,
) -> Option<Image> {
    let mut auth = reqwest::header::HeaderValue::from_str(key).ok()?;
    auth.set_sensitive(true);
    let mut resp = client
        .get(src)
        .header(reqwest::header::AUTHORIZATION, auth)
        .send()
        .await
        .ok()?;
    if resp.status() != reqwest::StatusCode::OK {
        return None;
    }
    let limit = remaining.min(FILE_LIMIT);
    let expected = resp.content_length();
    if expected.is_some_and(|n| n > limit as u64) {
        return None;
    }
    let mime = resp
        .headers()
        .get("content-type")?
        .to_str()
        .ok()?
        .split(';')
        .next()?
        .trim()
        .to_ascii_lowercase();
    let mut bytes = Vec::new();
    let mut hash = Sha256::new();
    while let Some(chunk) = resp.chunk().await.ok()? {
        if chunk.len() > limit - bytes.len() {
            return None;
        }
        hash.update(&chunk);
        bytes.extend_from_slice(&chunk);
    }
    if expected.is_some_and(|n| n != bytes.len() as u64) {
        return None;
    }
    let (kind, ext) = match mime.as_str() {
        "image/png"
            if bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.ends_with(b"IEND\xaeB\x60\x82") =>
        {
            ("image/png", "png")
        }
        "image/jpeg" if bytes.starts_with(b"\xff\xd8\xff") && bytes.ends_with(b"\xff\xd9") => {
            ("image/jpeg", "jpg")
        }
        "image/webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => {
            ("image/webp", "webp")
        }
        "image/gif"
            if (bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a"))
                && bytes.ends_with(b";") =>
        {
            ("image/gif", "gif")
        }
        _ => return None,
    };
    Some(Image {
        source: src.to_string(),
        bytes,
        kind,
        ext,
        digest: format!("{:x}", hash.finalize()),
    })
}
impl Images {
    pub async fn fetch(body: &Value, key: &str, rows: &[PlannedIssue]) -> DomainResult<Self> {
        let org = body["data"]["organization"]["id"]
            .as_str()
            .filter(|v| valid_org(v))
            .ok_or_else(|| DomainError::validation("Missing source organization"))?;
        let prefix = format!("https://uploads.linear.app/{org}/");
        let re = regex::Regex::new(r"!\[[^\]\r\n]*\]\((https://uploads\.linear\.app/[^()\s]+)\)")
            .expect("image pattern");
        let client = reqwest::Client::builder()
            .https_only(true)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(6))
            .build()
            .map_err(|_| DomainError::Unavailable("Cannot start media import".into()))?;
        let mut result = Self::default();
        let mut budget = PAGE_LIMIT;
        let mut count = 0;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(50);
        for row in rows {
            let mut seen = HashSet::new();
            for cap in re.captures_iter(&row.description) {
                let src = cap.get(1).unwrap().as_str();
                if !seen.insert(src) {
                    continue;
                }
                let allowed = src.len() <= 1024
                    && src.strip_prefix(&prefix).is_some_and(|s| {
                        s.split('/').all(|p| {
                            !p.is_empty()
                                && p != "."
                                && p != ".."
                                && p.bytes()
                                    .all(|c| c.is_ascii_alphanumeric() || b"_-.".contains(&c))
                        })
                    });
                let mut found = None;
                if allowed && budget > 0 && count < 32 {
                    count += 1;
                    for _ in 0..2 {
                        if tokio::time::Instant::now() >= deadline {
                            break;
                        }
                        found =
                            tokio::time::timeout_at(deadline, download(&client, key, src, budget))
                                .await
                                .ok()
                                .flatten();
                        if found.is_some() {
                            break;
                        }
                    }
                }
                if let Some(asset) = found {
                    budget -= asset.bytes.len();
                    result
                        .items
                        .entry(row.source_id.clone())
                        .or_default()
                        .push(asset);
                } else {
                    result.missed.insert(row.source_id.clone());
                }
            }
        }
        Ok(result)
    }
    pub fn prepare(
        &mut self,
        row: &mut PlannedIssue,
        team: &str,
        issue: &str,
    ) -> Vec<(String, String, Image)> {
        let mut parts = Vec::new();
        for img in self.items.remove(&row.source_id).unwrap_or_default() {
            let id = new_id();
            let key = format!("teams/{team}/issues/{issue}/{id}.{}", img.ext);
            let next = row.description.replace(
                &format!("]({})", img.source),
                &format!("](/api/files/{key})"),
            );
            if next.chars().count() > MAX_DESCRIPTION_CHARS {
                self.missed.insert(row.source_id.clone());
                continue;
            }
            row.description = next;
            parts.push((id, key, img));
        }
        parts
    }
    pub async fn stage(
        &mut self,
        files: &FileStorage,
        parts: &[(String, String, Image)],
    ) -> DomainResult<()> {
        for (_, key, img) in parts {
            self.written.push(key.clone());
            files.put(key, &img.bytes).await?;
        }
        Ok(())
    }
    pub async fn persist(
        &mut self,
        tx: &mut verk_db::WriteTx,
        actor: &TeamActor,
        issue: &str,
        parts: Vec<(String, String, Image)>,
    ) -> DomainResult<usize> {
        let count = parts.len();
        for (id, key, img) in parts {
            let size = img.bytes.len() as i64;
            account(
                tx.conn(),
                &actor.workspace_id,
                Resource::Attachment(size),
                &id,
            )
            .await?;
            let url = format!("/api/files/{key}");
            sqlx::query(r#"INSERT INTO "Attachment"(id,"issueId",url,name,size,"contentType","createdById","createdAt","contentHash") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)"#)
              .bind(&id).bind(issue).bind(url).bind(format!("Linear-{}.{}",&img.digest[..12],img.ext)).bind(size).bind(img.kind).bind(&actor.principal.user_id).bind(now_ms()).bind(img.digest)
              .execute(tx.conn()).await.map_err(|_|DomainError::Internal("Cannot save imported image".into()))?;
        }
        Ok(count)
    }
}
fn valid_org(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}
