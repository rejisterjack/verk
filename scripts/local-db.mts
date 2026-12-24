import { mkdirSync } from "node:fs";

import { startLocalDatabase } from "../lib/local-db/server.ts";

const dataDir = ".data/db";

mkdirSync(dataDir, { recursive: true });

const database = await startLocalDatabase({ dataDir, port: 23818 });

console.log(`Local database ready (data in ${dataDir}).`);
console.log(`DATABASE_URL="${database.url}"`);
console.log("Stop it with Ctrl+C.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void database.close().then(() => process.exit(0));
  });
}