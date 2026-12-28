use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock, Weak};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::response::IntoResponse;
use serde_json::{Value, json};
use tokio::sync::broadcast;
use verk_domain::{DomainError, Role};
use verk_services::AppServices;
use verk_services::knowledge::{
    CollabSnapshot, KnowledgeCapability, apply_collaboration_update, collaboration_snapshot,
    require_document_capability, update_document,
};

use crate::extractors::{ApiError, authenticate_team};

// Broadcast invalidations only. Content always comes from committed PostgreSQL state
// after re-authenticating the recipient and checking the document grant.
type Room = broadcast::Sender<()>;
fn room_for(id: &str) -> Arc<Room> {
    static HUB: OnceLock<Mutex<HashMap<String, Weak<Room>>>> = OnceLock::new();
    let mut rooms = HUB
        .get_or_init(Default::default)
        .lock()
        .expect("collab hub lock");
    rooms.retain(|_, room| room.strong_count() > 0);
    if let Some(room) = rooms.get(id).and_then(Weak::upgrade) {
        return room;
    }
    let room = Arc::new(broadcast::channel(16).0);
    rooms.insert(id.to_owned(), Arc::downgrade(&room));
    room
}

pub async fn document_collab_ws(
    State(services): State<AppServices>,
    Path((team_id, doc_id)): Path<(String, String)>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, ApiError> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    require_document_capability(&services.db, &actor, &doc_id, KnowledgeCapability::Edit).await?;
    Ok(ws
        .max_message_size(4 * 1024 * 1024)
        .on_upgrade(move |socket| async move {
            let mut socket = socket;
            if let Err(e) = sync(&mut socket, &services, &headers, &team_id, &doc_id).await {
                let _ = socket
                    .send(Message::Text(
                        json!({"type":"error","code":e.code()}).to_string().into(),
                    ))
                    .await;
            }
        }))
}

async fn send_snapshot(
    socket: &mut WebSocket,
    snapshot: CollabSnapshot,
    ack: bool,
) -> Result<(), DomainError> {
    let meta = json!({"type": if ack {"ack"} else {"state"}, "epoch":snapshot.epoch,
        "revision":snapshot.revision, "title":snapshot.title, "content":snapshot.body});
    for msg in [
        Message::Binary(snapshot.state.into()),
        Message::Text(meta.to_string().into()),
    ] {
        socket
            .send(msg)
            .await
            .map_err(|_| DomainError::Unavailable("Socket closed".into()))?;
    }
    Ok(())
}

async fn sync(
    socket: &mut WebSocket,
    services: &AppServices,
    headers: &HeaderMap,
    team: &str,
    id: &str,
) -> Result<(), DomainError> {
    let room = room_for(id);
    let mut changes = room.subscribe();
    let mut remote = crate::setup::subscribe();
    let db = &services.db;
    let actor = authenticate_team(services, headers, team, Role::Member)
        .await
        .map_err(|e| e.0)?;
    let first = collaboration_snapshot(db, &actor, id).await?;
    let mut epoch = first.epoch;
    let mut revision = first.revision;
    send_snapshot(socket, first, false).await?;
    loop {
        let input = tokio::select! {
            _ = remote.recv()=> None,
            event = changes.recv() => {
                if matches!(event, Err(broadcast::error::RecvError::Closed)) { break; }
                None
            },
            frame = socket.recv() => match frame {
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(msg @ (Message::Text(_) | Message::Binary(_)))) => Some(msg),
                _ => continue,
            }
        };
        let actor = authenticate_team(services, headers, team, Role::Member)
            .await
            .map_err(|e| e.0)?;
        let ack = input.is_some();
        match input {
            Some(Message::Binary(bytes)) => {
                apply_collaboration_update(db, &actor, id, epoch, &bytes).await?
            }
            Some(Message::Text(text)) => {
                let data: Value = serde_json::from_str(&text)
                    .map_err(|_| DomainError::validation("Invalid document frame"))?;
                let content = data["content"]
                    .as_str()
                    .ok_or_else(|| DomainError::validation("Missing content"))?;
                update_document(
                    db,
                    &actor,
                    id,
                    None,
                    Some(content),
                    data["revision"].as_i64(),
                    None,
                )
                .await?;
            }
            _ => {}
        }
        if ack {
            let _ = room.send(());
        }
        let current = collaboration_snapshot(db, &actor, id).await?;
        if !ack && current.revision == revision {
            continue;
        }
        if current.epoch != epoch && !ack {
            return Err(DomainError::conflict(
                "Document replaced",
                Some(current.revision),
            ));
        }
        revision = current.revision;
        epoch = current.epoch;
        send_snapshot(socket, current, ack).await?;
    }
    Ok(())
}
