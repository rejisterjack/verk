import * as Y from "yjs";

export interface DocumentState {
  type: "state" | "ack";
  revision: number;
  epoch: number;
  title: string;
  content: string;
}

// Textarea offsets and Y.Text both count UTF-16 code units.
export function applyTextEdit(doc: Y.Doc, next: string) {
  const text = doc.getText("content");
  const before = text.toString();
  if (before === next) return;
  let start = 0;
  const limit = Math.min(before.length, next.length);
  while (start < limit && before[start] === next[start]) start++;
  if (start && /[\uD800-\uDBFF]/.test(before[start - 1])) start--;
  let end = 0;
  while (end < limit - start && before.at(-1 - end) === next.at(-1 - end)) end++;
  if (end && /[\uDC00-\uDFFF]/.test(before[before.length - end])) end--;
  doc.transact(() => {
    if (before.length > start + end) text.delete(start, before.length - start - end);
    if (next.length > start + end) text.insert(start, next.slice(start, next.length - end));
  }, "local");
}

export function openDocument(
  url: string,
  onState: (frame: DocumentState, visible: string, pending: boolean) => void,
  onStatus: (status: "live" | "offline" | "conflict" | "revoked" | "pending") => void,
) {
  const doc = new Y.Doc();
  let epoch: number | undefined;
  let pending: Uint8Array[] = [];
  let timer: number | undefined;
  let socket: WebSocket | undefined;
  let stopped = false;
  let initialized = false;
  let delay = 500;

  function stop() {
    stopped = true;
    window.clearTimeout(timer);
    socket?.close();
    doc.destroy();
  }

  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "local") return;
    pending.push(update);
    onStatus("pending");
    if (initialized && socket?.readyState === WebSocket.OPEN) socket.send(update);
  });

  const connect = () => {
    initialized = false;
    let snapshot: Uint8Array | undefined;
    const ws = new WebSocket(url);
    socket = ws;
    ws.binaryType = "arraybuffer";
    ws.onclose = () => {
      if (stopped) return;
      onStatus("offline");
      timer = window.setTimeout(connect, delay);
      delay = Math.min(10000, delay * 2);
    };
    ws.onmessage = (event) => {
      if (stopped) return;
      if (event.data instanceof ArrayBuffer) {
        snapshot = new Uint8Array(event.data);
        return;
      }
      try {
        const frame = JSON.parse(event.data) as DocumentState | { type: "error"; code: string };
        if (frame.type === "error") {
          if (["UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND"].includes(frame.code)) {
            stop();
            onStatus("revoked");
          } else if (frame.code === "CONFLICT" || frame.code === "VALIDATION_ERROR") {
            stop();
            onStatus("conflict");
          } else ws.close();
          return;
        }
        if (!snapshot || (epoch !== undefined && epoch !== frame.epoch)) {
          stop();
          onStatus("conflict");
          return;
        }
        epoch = frame.epoch;
        Y.applyUpdate(doc, snapshot, "remote");
        snapshot = undefined;
        if (frame.type === "ack") pending.shift();
        if (!initialized) {
          initialized = true;
          delay = 500;
          if (pending.length) {
            pending = [Y.mergeUpdates(pending)];
            ws.send(pending[0]);
          }
        }
        onState(frame, doc.getText("content").toString(), pending.length > 0);
        onStatus(pending.length ? "pending" : "live");
      } catch {
        stop();
        onStatus("conflict");
      }
    };
  };
  connect();
  return {
    edit: (next: string) => {
      if (!stopped && epoch !== undefined) applyTextEdit(doc, next);
    },
    stop,
  };
}
