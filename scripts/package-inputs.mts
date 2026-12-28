import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export function inspectResources(path: string): void {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) throw new Error("Symlink in desktop resources");
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) {
      if (/^(?:\.data|\.git|\.env.*|\.master-key.*|verk-recovery-key.*|PG_VERSION|pg_wal|pg_control|credentials.*|secrets?.*)$|\.(?:sqlite3?|db)(?:-(?:wal|shm|journal))?$|\.(?:pem|p12|key|pfx|sql|dump|bak|verkbackup)$/i.test(name))
        throw new Error("Local data or secret in desktop resources");
      inspectResources(join(path, name));
    }
    return;
  }
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw new Error("Unexpected resource type or size");
  const bytes = readFileSync(path);
  if (bytes.includes("SQLite format 3\0") ||
      /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|(?:^|\n)\s*(?:CREDENTIAL_ENCRYPTION_KEY|VERK_MAIL_TOKEN|AUTH_SECRET|TAURI_SIGNING_PRIVATE_KEY)\s*=\s*\S/.test(bytes.toString("utf8")))
    throw new Error("Sensitive content in desktop resources");
}

if (import.meta.main) {
  const desktop = resolve(import.meta.dir, "../crates/desktop");
  const config = JSON.parse(readFileSync(join(desktop, "tauri.conf.json"), "utf8"));
  const allowed = {
    "../../ui/dist/": "ui/",
    "linux/dev.verk.desktop.metainfo.xml": "linux/dev.verk.desktop.metainfo.xml",
  };
  const resources = config.bundle.resources;
  if (Object.keys(resources).length !== Object.keys(allowed).length ||
      Object.entries(allowed).some(([source, dest]) => resources[source] !== dest) ||
      config.bundle.externalBin?.length || config.build.frontendDist !== "../../ui/dist")
    throw new Error("Unreviewed Tauri bundle sources");
  for (const name of Object.keys(resources)) inspectResources(resolve(desktop, name));
  console.log("Desktop resource input check passed");
}
