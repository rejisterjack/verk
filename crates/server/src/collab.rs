use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::response::IntoResponse;
use futures::{SinkExt, StreamExt};
use tokio::sync::broadcast;
use verk_domain::Role;
use verk_services::AppServices;
use verk_services::knowledge::{KnowledgeCapability, require_document_capability};
use yrs::updates::decoder::Decode;
use yrs::{Doc, ReadTxn, Transact, Update};

use crate::extractors::{ApiError, authenticate_team};

struct CollabRoom {
    /// Serialized Yjs v1 document state snapshot (`Send + Sync`, merged via `yrs::Doc` synchronously).
    state: StdMutex<Vec<u8>>,
    tx: broadcast::Sender<Vec<u8>>,
}

impl CollabRoom {
    fn snapshot(&self) -> Vec<u8> {
        self.state.lock().map(|g| g.clone()).unwrap_or_default()
    }

    fn apply_update(&self, incoming: &[u8]) -> bool {
        let Ok(update) = Update::decode_v1(incoming) else {
            return false;
        };
        let Ok(mut guard) = self.state.lock() else {
            return false;
        };
        let doc = Doc::new();
        {
            let mut txn = doc.transact_mut();
            if !guard.is_empty()
                && let Ok(prev) = Update::decode_v1(&guard)
            {
                let _ = txn.apply_update(prev);
            }
            let _ = txn.apply_update(update);
        }
        *guard = doc
            .transact()
            .encode_state_as_update_v1(&Default::default());
        true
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
                tx,
            })
        })
        .clone()
}

/// Real-time Yjs (`yrs`) collaborative document WebSocket endpoint
/// (`GET /api/teams/{teamId}/documents/{docId}/collab`).
/// Multiple desktop windows editing the same document exchange binary Yjs v1 updates in real time.
pub async fn document_collab_ws(
    State(services): State<AppServices>,
    Path((team_id, doc_id)): Path<(String, String)>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, ApiError> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    require_document_capability(&services.db, &actor, &doc_id, KnowledgeCapability::Edit).await?;
    Ok(ws.on_upgrade(move |socket| handle_collab_socket(socket, doc_id)))
}

async fn handle_collab_socket(socket: WebSocket, doc_id: String) {
    let room = get_or_create_room(&doc_id);
    let mut rx = room.tx.subscribe();
    let (mut sender, mut receiver) = socket.split();

    // Send initial CRDT state snapshot to newly joined window
    let initial_state = room.snapshot();
    if !initial_state.is_empty() {
        let _ = sender.send(Message::Binary(initial_state.into())).await;
    }

    let send_task = tokio::spawn(async move {
        while let Ok(update) = rx.recv().await {
            if sender.send(Message::Binary(update.into())).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(msg)) = receiver.next().await {
        if let Message::Binary(bytes) = msg
            && room.apply_update(&bytes)
        {
            let _ = room.tx.send(bytes.to_vec());
        }
    }

    send_task.abort();
}
