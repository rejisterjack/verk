import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "./evidence.mts";

const journeys = ["fresh-install", "upgrade", "rollback", "deep-link", "uninstall"];
export const required = [
  { platform: "windows", packages: ["nsis", "msi"], journeys },
  { platform: "macos", packages: ["dmg"], journeys },
  { platform: "linux", packages: ["deb", "appimage"], journeys },
];
const extensions: Record<string, RegExp> = {
  nsis: /-setup\.exe$/i, msi: /\.msi$/i, dmg: /\.dmg$/i, deb: /\.deb$/i, appimage: /\.AppImage$/i,
};

// Only call with byte-verified artifacts from the independent signed manifest.
export function qualifyInstallers(directory: string, results: Map<string, Result>) {
  if (results.get("packages")?.artifact !== "SHA256SUMS") throw new Error("Missing signed package inventory");
  const inventory = new Map<string, string>();
  for (const line of readFileSync(join(directory, "SHA256SUMS"), "utf8").trimEnd().split(/\r?\n/)) {
    const pair = /^([a-f0-9]{64})  ([A-Za-z0-9][A-Za-z0-9._+ -]*)$/.exec(line);
    if (!pair || inventory.has(pair[2])) throw new Error("Invalid signed package inventory");
    inventory.set(pair[2], pair[1]);
  }
  const artifacts = new Set<string>();
  for (const { platform, packages } of required) {
    for (const format of packages) {
      const matches = [...inventory.keys()].filter(name => extensions[format].test(name));
      if (matches.length !== 1) throw new Error("Expected one qualified package for " + format);
      const [name] = matches;
      for (const journey of journeys) {
        const id = "installer-" + format + "-" + journey;
        const result = results.get(id);
        if (!result || result.platform !== platform || result.testName !== journey ||
            result.exitCode !== 0 || artifacts.has(result.artifact)) throw new Error("Missing independent trial " + id);
        artifacts.add(result.artifact);
        let record;
        try {
          record = JSON.parse(readFileSync(join(directory, result.artifact), "utf8"));
        } catch {
          throw new Error("Unreadable trial record " + id);
        }
        if (record?.status !== "passed" || record.journey !== journey || record.platform !== platform ||
            record.package !== name || record.packageSha256 !== inventory.get(name) ||
            typeof record.log !== "string" || !record.log.trim())
          throw new Error("Incomplete or mismatched installer trial " + id);
      }
    }
  }
  return artifacts.size;
}
