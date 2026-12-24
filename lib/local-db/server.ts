import { createServer, type Socket } from "node:net";

import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { vector } from "@electric-sql/pglite-pgvector";

/**
 * A Postgres wire server over PGlite, for local development only.
 *
 * PGlite is one Postgres session, shared by every TCP connection. So a whole
 * exchange (Parse … Sync) runs without interruption, and a connection that is
 * inside a transaction keeps the session until it commits or rolls back.
 * Interleaving either one hands a client another client's statement.
 */

const SSL_REQUEST = 80877103;
const GSS_REQUEST = 80877104;
const CANCEL_REQUEST = 80877102;
const IDLE = "I".charCodeAt(0);

type Client = { socket: Socket; buffer: Buffer; batch: Buffer[]; ready: boolean };
type Job = { client: Client | null; run: () => Promise<void> };

export async function startLocalDatabase(options: {
  dataDir?: string;
  port: number;
}) {
  const db = await PGlite.create({
    dataDir: options.dataDir,
    extensions: { vector, pg_trgm, pgcrypto },
  });
  const clients = new Set<Client>();
  const queue: Job[] = [];
  let owner: Client | null = null;
  let pumping = false;
  let closing = false;

  async function pump() {
    if (pumping) return;
    pumping = true;

    for (;;) {
      const index = queue.findIndex((job) => !owner || job.client === owner);

      if (index < 0) break;

      const [job] = queue.splice(index, 1);

      try {
        await job.run();
      } catch (error) {
        console.error("local database:", error);
        job.client?.socket.destroy();
      }
    }

    pumping = false;
  }

  function enqueue(client: Client | null, run: Job["run"]) {
    queue.push({ client, run });
    void pump();
  }

  async function execute(client: Client, messages: Buffer[]) {
    let last: Uint8Array | undefined;

    for (const message of messages) {
      const reply = await db.execProtocolRaw(new Uint8Array(message));

      if (reply.length === 0) continue;
      last = reply;
      if (client.socket.writable) client.socket.write(reply);
    }

    // Every exchange ends in ReadyForQuery, whose last byte is the
    // transaction status.
    if (last) owner = last[last.length - 1] === IDLE ? null : client;
  }

  /** Splits the stream into protocol messages and queues complete exchanges. */
  function receive(client: Client, chunk: Buffer) {
    client.buffer = Buffer.concat([client.buffer, chunk]);

    for (;;) {
      const { buffer } = client;

      if (!client.ready) {
        // Untyped start-up packets: int32 length, int32 code.
        if (buffer.length < 8 || buffer.length < buffer.readInt32BE(0)) return;

        const length = buffer.readInt32BE(0);
        const code = buffer.readInt32BE(4);
        const message = buffer.subarray(0, length);

        client.buffer = buffer.subarray(length);

        if (code === SSL_REQUEST || code === GSS_REQUEST) {
          client.socket.write("N");
        } else if (code === CANCEL_REQUEST) {
          client.socket.end();
        } else {
          client.ready = true;
          enqueue(client, () => execute(client, [message]));
        }

        continue;
      }

      // Typed messages: one type byte, then int32 length.
      if (buffer.length < 5 || buffer.length < 1 + buffer.readInt32BE(1)) return;

      const length = 1 + buffer.readInt32BE(1);
      const message = buffer.subarray(0, length);
      const type = String.fromCharCode(message[0]);

      client.buffer = buffer.subarray(length);

      // Terminate would end the one session everybody shares.
      if (type === "X") {
        client.socket.end();

        continue;
      }

      client.batch.push(message);

      // Sync, simple Query and password each get an answer of their own.
      if (type === "S" || type === "Q" || type === "p") {
        const batch = client.batch;

        client.batch = [];
        enqueue(client, () => execute(client, batch));
      }
    }
  }

  function disconnect(client: Client) {
    clients.delete(client);
    // Closing the database discards the session; there is nothing to tidy.
    if (closing) return;

    for (let index = queue.length - 1; index >= 0; index -= 1) {
      if (queue[index].client === client) queue.splice(index, 1);
    }

    // Queued under the client so it runs even while that client owns the session.
    enqueue(client, async () => {
      if (owner === client) {
        await db.exec("ROLLBACK");
        owner = null;
      }
      // Prepared statements and advisory locks outlive a connection here.
      if (clients.size === 0) await db.exec("DISCARD ALL");
    });
  }

  const server = createServer((socket) => {
    const client: Client = {
      socket,
      buffer: Buffer.alloc(0),
      batch: [],
      ready: false,
    };

    clients.add(client);
    socket.setNoDelay(true);
    socket.on("data", (chunk) => receive(client, chunk));
    socket.on("error", () => socket.destroy());
    socket.on("close", () => disconnect(client));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", resolve);
  });

  const address = server.address();
  const port =
    address && typeof address === "object" ? address.port : options.port;

  return {
    port,
    url: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`,
    async close() {
      closing = true;

      const closed = new Promise((resolve) => server.close(resolve));

      for (const client of clients) client.socket.destroy();
      await closed;

      while (pumping || queue.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await db.close();
    },
  };
}