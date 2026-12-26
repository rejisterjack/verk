use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::response::IntoResponse;
use futures::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::sync::broadcast;
use verk_domain::Role;
use verk_services::AppServices;
use verk_services::knowledge::{
    KnowledgeCapability, persist_collab_content, read_document_content, require_document_capability,
};
use yrs::updates::decoder::Decode;
use yrs::{Doc, GetString, ReadTxn, Text, Transact, Update};

use crate::extractors::{ApiError, authenticate_team};

#[derive(Clone, Debug)]
enum CollabBroadcast {
    Binary(Vec<u8>),
    Text(String),
}

struct CollabRoom {
    /// Serialized Yjs v1 document state snapshot (`Send + Sync`, merged via `yrs::Doc` synchronously).
    state: StdMutex<Vec<u8>>,
    /// Latest converged plaintext/markdown body for durable persistence and SPA clients.
    text_body: StdMutex<String>,
    tx: broadcast::Sender<CollabBroadcast>,
}

impl CollabRoom {
    fn snapshot(&self) -> Vec<u8> {
        self.state.lock().map(|g| g.clone()).unwrap_or_default()
    }

    fn current_text(&self) -> String {
        self.text_body.lock().map(|g| g.clone()).unwrap_or_default()
    }

    fn seed_from_db_if_empty(&self, initial_content: &str) {
        if let Ok(mut state) = self.state.lock()
            && state.is_empty()
            && !initial_content.is_empty()
        {
            let doc = Doc::new();
            let text = doc.get_or_insert_text("content");
            {
                let mut txn = doc.transact_mut();
                text.push(&mut txn, initial_content);
            }
            *state = doc
                .transact()
                .encode_state_as_update_v1(&Default::default());
            if let Ok(mut body) = self.text_body.lock() {
                *body = initial_content.to_string();
            }
        }
    }

    fn apply_binary_update(&self, incoming: &[u8]) -> Option<String> {
        let update = Update::decode_v1(incoming).ok()?;
        let mut guard = self.state.lock().ok()?;
        let doc = Doc::new();
        let text = doc.get_or_insert_text("content");
        {
            let mut txn = doc.transact_mut();
            if !guard.is_empty()
                && let Ok(prev) = Update::decode_v1(&guard)
            {
                let _ = txn.apply_update(prev);
            }
            let _ = txn.apply_update(update);
        }
        let read_txn = doc.transact();
        *guard = read_txn.encode_state_as_update_v1(&Default::default());
        let converged = text.get_string(&read_txn);
        if let Ok(mut body) = self.text_body.lock()
            && !converged.is_empty()
        {
            *body = converged.clone();
        }
        Some(converged)
    }

    fn apply_text_sync(&self, next_content: &str) -> Vec<u8> {
        let doc = Doc::new();
        let text = doc.get_or_insert_text("content");
        {
            let mut txn = doc.transact_mut();
            text.push(&mut txn, next_content);
        }
        let encoded = doc
            .transact()
            .encode_state_as_update_v1(&Default::default());
        if let Ok(mut guard) = self.state.lock() {
            *guard = encoded.clone();
        }
        if let Ok(mut body) = self.text_body.lock() {
            *body = next_content.to_string();
        }
        encoded
    }
}

type Hub = StdMutex<HashMap<String, Arc<CollabRoom>>>;

fn collab_hub() -> &'static Hub {
    static HUB: OnceLock<Hub> = OnceLock::new();
    HUB.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn get_or_create_room(doc_id: &str) -> Arc<CollabRoom> {
    let mut map = collab_hub().lock().expect("collab hub lock");
    map.entry(doc_id.to_string())
        .or_insert_with(|| {
            let (tx, _) = broadcast::channel(64);
            Arc::new(CollabRoom {
                state: StdMutex::new(Vec::new()),
                text_body: StdMutex::new(String::new()),
                tx,
            })
        })
        .clone()
}

/// Real-time Yjs (`yrs`) collaborative document WebSocket endpoint
/// (`GET /api/teams/{teamId}/documents/{docId}/collab`).
/// Multiple desktop windows editing the same document exchange binary Yjs v1 updates
/// or JSON text frames in real time with durable SQLite persistence.
pub async fn document_collab_ws(
    State(services): State<AppServices>,
    Path((team_id, doc_id)): Path<(String, String)>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, ApiError> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    require_document_capability(&services.db, &actor, &doc_id, KnowledgeCapability::Edit).await?;

    let initial_content = read_document_content(&services.db, &doc_id)
        .await
        .unwrap_or_default();

    Ok(
        ws.on_upgrade(move |socket| {
            handle_collab_socket(socket, services, doc_id, initial_content)
        }),
    )
}

async fn persist_converged_body(services: &AppServices, doc_id: &str, body: &str) {
    let _ = persist_collab_content(&services.db, doc_id, body).await;
}

async fn handle_collab_socket(
    socket: WebSocket,
    services: AppServices,
    doc_id: String,
    initial_content: String,
) {
    let room = get_or_create_room(&doc_id);
    room.seed_from_db_if_empty(&initial_content);
    let mut rx = room.tx.subscribe();
    let (mut sender, mut receiver) = socket.split();

    // Send initial CRDT state snapshot and JSON sync frame to newly joined window.
    let initial_state = room.snapshot();
    if !initial_state.is_empty() {
        let _ = sender.send(Message::Binary(initial_state.into())).await;
    }
    let current_text = room.current_text();
    let hello = json!({
        "type": "state",
        "documentId": doc_id,
        "content": current_text,
    })
    .to_string();
    let _ = sender.send(Message::Text(hello.into())).await;

    let send_task = tokio::spawn(async move {
        while let Ok(msg) = rx.recv().await {
            let wire = match msg {
                CollabBroadcast::Binary(b) => Message::Binary(b.into()),
                CollabBroadcast::Text(t) => Message::Text(t.into()),
            };
            if sender.send(wire).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(msg)) = receiver.next().await {
        match msg {
            Message::Binary(bytes) => {
                if let Some(converged) = room.apply_binary_update(&bytes) {
                    let _ = room.tx.send(CollabBroadcast::Binary(bytes.to_vec()));
                    if !converged.is_empty() {
                        persist_converged_body(&services, &doc_id, &converged).await;
                        let frame = json!({
                            "type": "update",
                            "documentId": doc_id,
                            "content": converged,
                        })
                        .to_string();
                        let _ = room.tx.send(CollabBroadcast::Text(frame));
                    }
                }
            }
            Message::Text(txt) => {
                if let Ok(parsed) = serde_json::from_str::<Value>(&txt)
                    && let Some(content) = parsed.get("content").and_then(Value::as_str)
                {
                    let encoded = room.apply_text_sync(content);
                    persist_converged_body(&services, &doc_id, content).await;
                    let frame = json!({
                        "type": "update",
                        "documentId": doc_id,
                        "content": content,
                    })
                    .to_string();
                    let _ = room.tx.send(CollabBroadcast::Text(frame));
                    let _ = room.tx.send(CollabBroadcast::Binary(encoded));
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    send_task.abort();
}
