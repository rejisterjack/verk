import { spawn } from "node:child_process";
import { stat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const directory = resolve(process.env.VERK_BACKUP_DIRECTORY ?? "backups");
const hourUtc = 5;
const retryMs = 15 * 60_000;
const controller = new AbortController();
process.once("SIGTERM", () => controller.abort());
process.once("SIGINT", () => controller.abort());

async function completed(path: string) {
  try {
    const [file, json] = await Promise.all([stat(path), readFile(path + ".json", "utf8")]);
    const manifest = JSON.parse(json) as { bytes?: number; sha256?: string };
    return file.size > 0 && manifest.bytes === file.size && /^[a-f0-9]{64}$/.test(manifest.sha256 ?? "");
  } catch {
    return false;
  }
}

function backup(path: string) {
  return new Promise<void>((done, fail) => {
    const child = spawn(process.execPath, ["scripts/backup-database.mts", "--scheduled", "--output", path], {
      stdio: "inherit",
      signal: controller.signal,
    });
    child.once("error", fail);
    child.once("exit", code => {
      if (code === 0) done();
      else fail(new Error("Database backup exited " + code));
    });
  });
}

while (!controller.signal.aborted) {
  const now = new Date();
  const slot = new Date(now);
  slot.setUTCHours(hourUtc, 0, 0, 0);
  if (now < slot) slot.setUTCDate(slot.getUTCDate() - 1);
  const file = resolve(directory, "verk-" + slot.toISOString().slice(0, 10) + "-scheduled.dump");
  try {
    if (!await completed(file)) await backup(file);
  } catch (error) {
    if (!controller.signal.aborted) {
      process.stderr.write(JSON.stringify({ level: "error", message: "backup.schedule.failed",
        error: error instanceof Error ? error.message : "Database backup failed" }) + "\n");
    }
  }
  await sleep(retryMs, undefined, { signal: controller.signal }).catch(() => undefined);
}
