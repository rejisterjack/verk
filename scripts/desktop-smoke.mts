import { required } from "./installer-matrix.mts";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const help = `Verk packaged desktop smoke

Usage:
  bun scripts/desktop-smoke.mts --help
  bun scripts/desktop-smoke.mts --matrix
  bun scripts/desktop-smoke.mts --executable <path> [--port 23817] [--timeout 30000]

The smoke test launches the packaged executable with an isolated VERK_DATA_DIR,
waits for the loopback health endpoint, records the reported version, and then
terminates the process. It never reuses a developer database.
`;

const args = process.argv.slice(2);
if (args.includes("--help") || args.length === 0) {
  process.stdout.write(help);
  process.exit(0);
}
if (args.includes("--matrix")) {
  process.stdout.write(`${JSON.stringify({
    schemaVersion: 1,
    required,
  }, null, 2)}\n`);
  process.exit(0);
}

function value(flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

const executable = value("--executable");
if (!executable) throw new Error("--executable is required");
const port = Number(value("--port") ?? "23817");
const timeout = Number(value("--timeout") ?? "30000");
if (port !== 23817) throw new Error("Packaged Verk uses port 23817");
if (!Number.isFinite(timeout) || timeout < 1000) throw new Error("Invalid --timeout");

// A running desktop could answer health checks for the wrong binary.
await new Promise<void>((resolve, reject) => {
  const probe = createServer();
  probe.once("error", () => reject(new Error("Verk port is already occupied")));
  probe.listen(port, "127.0.0.1", () => probe.close(error => error ? reject(error) : resolve()));
});

const dataDir = await mkdtemp(join(tmpdir(), "verk-desktop-smoke-"));

const child = Bun.spawn([executable], {
  env: {
    ...process.env,
    VERK_DATA_DIR: dataDir,
    VERK_MAIL_TOKEN: "",
    VERK_MAIL_ENDPOINT: "",
  },
  stdout: "pipe",
  stderr: "pipe",
});

const deadline = Date.now() + timeout;
let health: unknown;
try {
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Desktop exited early with ${child.exitCode}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) {
        health = await response.json();
        break;
      }
    } catch {
      // Startup races are expected until the embedded server binds.
    }
    await Bun.sleep(100);
  }
  if (!health) throw new Error(`Desktop health endpoint did not become ready within ${timeout}ms`);
  if ((health as {state?:string}).state !== "setup") throw new Error("Cold launch must require Google sign-in");
  const base = "http://127.0.0.1:23817";
  for (const route of ["/api/auth/me", "/api/mcp", "/api/setup/resume"]) {
    const response = await fetch(base + route, {
      method: route === "/api/auth/me" ? "GET" : "POST",
      headers: { Cookie:"verk_session=expired-fixture" },
    });
    if (response.ok) throw new Error("Unexpected cold-launch access to " + route);
  }
  if ((await readdir(dataDir,{recursive:true})).some(name=>name.includes(".master-key"))) throw new Error("Unexpected local key material");
  process.stdout.write(`${JSON.stringify({ executable, port, health })}\n`);
} finally {
  child.kill();
  await child.exited;
  await rm(dataDir, { recursive: true, force: true });
}
