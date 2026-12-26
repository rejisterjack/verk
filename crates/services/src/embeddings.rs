use serde::{Deserialize, Serialize};
use serde_json::Value;
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, sha256_hex};

use crate::config::{EmbeddingConfig, EmbeddingProviderKind};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredEmbedding {
    model: String,
    dimensions: usize,
    source_hash: String,
    vector: Vec<f32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingSource {
    pub document_id: String,
    pub team_id: String,
    pub source_hash: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EmbedDocumentResult {
    Updated,
    AlreadyCurrent,
    SourceChanged,
}

pub fn content_hash(title: &str, body: &str) -> String {
    sha256_hex(&format!("{title}\n{body}"))
}

pub async fn load_embedding_source(
    db: &Database,
    team_id: &str,
    document_id: &str,
) -> DomainResult<EmbeddingSource> {
    let row: Option<(String, String, String)> = sqlx::query_as(
        r#"SELECT "teamId", "title", "body" FROM "SearchDocument" WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(document_id)
    .bind(team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((stored_team_id, title, body)) = row else {
        return Err(DomainError::not_found("Search document not found"));
    };
    Ok(EmbeddingSource {
        document_id: document_id.to_string(),
        team_id: stored_team_id,
        source_hash: content_hash(&title, &body),
        text: format!("{title}\n{body}"),
    })
}

pub async fn embedding_is_current(
    db: &Database,
    source: &EmbeddingSource,
    config: &EmbeddingConfig,
) -> DomainResult<bool> {
    let raw: Option<String> = sqlx::query_scalar(
        r#"SELECT "embedding" FROM "SearchDocument" WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(&source.document_id)
    .bind(&source.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    .flatten();
    let Some(raw) = raw else {
        return Ok(false);
    };
    let Ok(stored) = serde_json::from_str::<StoredEmbedding>(&raw) else {
        return Ok(false);
    };
    Ok(stored.model == config.model
        && stored.dimensions == config.dimensions
        && stored.source_hash == source.source_hash)
}

pub async fn embed_document(
    db: &Database,
    config: &EmbeddingConfig,
    team_id: &str,
    document_id: &str,
) -> DomainResult<EmbedDocumentResult> {
    let source = load_embedding_source(db, team_id, document_id).await?;
    if embedding_is_current(db, &source, config).await? {
        return Ok(EmbedDocumentResult::AlreadyCurrent);
    }

    // Provider work happens before opening the write transaction.
    let vector = generate_embedding(config, &source.text).await?;
    if vector.len() != config.dimensions {
        return Err(DomainError::validation(format!(
            "Embedding provider returned {} dimensions; expected {}",
            vector.len(),
            config.dimensions
        )));
    }

    let stored = StoredEmbedding {
        model: config.model.clone(),
        dimensions: vector.len(),
        source_hash: source.source_hash.clone(),
        vector,
    };
    let encoded = serde_json::to_string(&stored)
        .map_err(|e| DomainError::Internal(format!("Failed to encode embedding: {e}")))?;

    let mut tx = db.begin_write().await?;
    let current: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "title", "body" FROM "SearchDocument" WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(document_id)
    .bind(team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((title, body)) = current else {
        tx.rollback().await?;
        return Ok(EmbedDocumentResult::SourceChanged);
    };
    if content_hash(&title, &body) != source.source_hash {
        tx.rollback().await?;
        return Ok(EmbedDocumentResult::SourceChanged);
    }
    sqlx::query(r#"UPDATE "SearchDocument" SET "embedding" = ? WHERE "id" = ? AND "teamId" = ?"#)
        .bind(encoded)
        .bind(document_id)
        .bind(team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(EmbedDocumentResult::Updated)
}

async fn generate_embedding(config: &EmbeddingConfig, text: &str) -> DomainResult<Vec<f32>> {
    match config.provider {
        EmbeddingProviderKind::Disabled => {
            Err(DomainError::validation("Embedding provider is disabled"))
        }
        EmbeddingProviderKind::Deterministic => {
            Ok(deterministic_embedding(text, config.dimensions))
        }
        EmbeddingProviderKind::OpenAiCompatible => openai_compatible_embedding(config, text).await,
    }
}

fn deterministic_embedding(text: &str, dimensions: usize) -> Vec<f32> {
    let digest = sha256_hex(text);
    let bytes = digest.as_bytes();
    (0..dimensions)
        .map(|idx| (f32::from(bytes[idx % bytes.len()]) - 79.5) / 47.5)
        .collect()
}

async fn openai_compatible_embedding(
    config: &EmbeddingConfig,
    text: &str,
) -> DomainResult<Vec<f32>> {
    let endpoint = config
        .endpoint
        .as_deref()
        .ok_or_else(|| DomainError::validation("Embedding endpoint is not configured"))?;
    let api_key = config
        .api_key
        .as_deref()
        .ok_or_else(|| DomainError::validation("Embedding credential is not configured"))?;
    let client = reqwest::Client::builder()
        .timeout(config.timeout())
        .build()
        .map_err(|_| DomainError::Internal("Failed to initialize embedding provider".into()))?;
    let response = client
        .post(endpoint)
        .bearer_auth(api_key)
        .json(&serde_json::json!({
            "model": config.model,
            "input": text,
            "dimensions": config.dimensions,
        }))
        .send()
        .await
        .map_err(|_| DomainError::Internal("Embedding provider request failed".into()))?;
    if !response.status().is_success() {
        return Err(DomainError::Internal(format!(
            "Embedding provider returned HTTP {}",
            response.status().as_u16()
        )));
    }
    let body: Value = response
        .json()
        .await
        .map_err(|_| DomainError::Internal("Embedding provider returned invalid JSON".into()))?;
    let vector = body
        .get("data")
        .and_then(Value::as_array)
        .and_then(|data| data.first())
        .and_then(|item| item.get("embedding"))
        .and_then(Value::as_array)
        .ok_or_else(|| {
            DomainError::Internal("Embedding provider response omitted vector".into())
        })?;
    vector
        .iter()
        .map(|value| {
            value.as_f64().map(|v| v as f32).ok_or_else(|| {
                DomainError::Internal("Embedding provider returned invalid vector".into())
            })
        })
        .collect()
}
