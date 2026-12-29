import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Result } from "./evidence.mts";
import { qualifyInstallers, required } from "./installer-matrix.mts";

test("signed results require all 25 distinct successful journeys on the approved bytes", () => {
  const dir = mkdtempSync(join(tmpdir(), "verk-installer-"));
  const results = new Map<string, Result>();
  const inventory: string[] = [];
  const qualify = () => qualifyInstallers(dir, results);
  try {
    const base = { exitCode: 0, coveredRowIds: [], command: "test", sha256: "a".repeat(64) };
    results.set("packages", { ...base, artifact: "SHA256SUMS", id: "packages", platform: "all", testName: "inventory" });
    for (const { platform, packages, journeys } of required) {
      for (const format of packages) {
        const name = "Verk_1.0.0" + (format === "nsis" ? "-setup.exe" : "." + format);
        inventory.push(base.sha256 + "  " + name);
        for (const journey of journeys) {
          const id = "installer-" + format + "-" + journey;
          const artifact = id + ".json";
          results.set(id, { ...base, id, platform, artifact, testName: journey });
          writeFileSync(join(dir, artifact), JSON.stringify({
            status: "passed", platform, package: name, packageSha256: base.sha256, journey, log: "fixture",
          }));
        }
      }
    }
    writeFileSync(join(dir, "SHA256SUMS"), inventory.join("\n"));
    expect(qualify()).toBe(25);
    const entry = results.get("installer-deb-upgrade")!;
    results.delete(entry.id);
    expect(qualify).toThrow("Missing independent trial");
    results.set(entry.id, entry);
    const ok = { status: "passed", platform: "linux", package: "Verk_1.0.0.deb",
      packageSha256: base.sha256, journey: "upgrade", log: "fixture" };
    for (const change of [{ log: "" }, { status: "skipped" }, { packageSha256: "b".repeat(64) }]) {
      writeFileSync(join(dir, entry.artifact), JSON.stringify({ ...ok, ...change }));
      expect(qualify).toThrow("mismatched");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
