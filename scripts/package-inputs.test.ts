import { inspectResources } from "./package-inputs.mts";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the release directory may only contain installer payloads and their metadata", () => {
  const dir = mkdtempSync(join(tmpdir(), "verk-package-"));
  const verify = (version = "1.2.30") => Bun.spawnSync([process.execPath,
    join(import.meta.dir, "verify-desktop-artifacts.mts"), "--directory", dir, "--version", version]);
  try {
    writeFileSync(join(dir, "Verk_1.2.30_x64-setup.exe"), "fixture");
    expect(verify().exitCode).toBe(0);
    expect(verify("1.2.3").exitCode).not.toBe(0);
    for (const name of ["local.db", "users.sqlite-wal", ".master-key", ".env", "backup.zip",
      "Verk_1.2.30.db.exe", "orphan.exe.sig", "notes.txt"]) {
      writeFileSync(join(dir, name), "fixture");
      expect(verify().stderr.toString()).toContain("Unexpected package input");
      rmSync(join(dir, name));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

test("rejects renamed databases and secret contents before packaging without logging them", () => {
  const dir = mkdtempSync(join(tmpdir(), "verk-resources-"));
  try {
    const asset = join(dir, "app.js");
    writeFileSync(asset, "console.log('fixture')");
    inspectResources(dir);
    for (const value of ["SQLite format 3\0fixture", "VERK_MAIL_TOKEN=fixture",
      "-----BEGIN PRIVATE KEY-----\nfixture"]) {
      writeFileSync(asset, value);
      expect(() => inspectResources(dir)).toThrow(/^Sensitive content in desktop resources$/);
    }
    rmSync(asset);
    writeFileSync(join(dir, ".env.local"), "fixture");
    expect(() => inspectResources(dir)).toThrow(/^Local data or secret in desktop resources$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("updater preflight rejects a wrong platform, altered bytes, missing signature and external URL", () => {
  const dir = mkdtempSync(join(tmpdir(), "verk-updates-"));
  const verify = (mode: string) => Bun.spawnSync([process.execPath,
    join(import.meta.dir, "verify-desktop-artifacts.mts"), "--directory", dir, "--version", "1.2.3",
    "--require-updater", mode]);
  try {
    const name = "Verk_1.2.3_x64-setup.exe";
    const url = "https://github.com/" + (process.env.GITHUB_REPOSITORY ?? "rejisterjack/verk")
      + "/releases/download/v1.2.3/" + name;
    const manifest = (platform = "windows-x86_64", location = url) => writeFileSync(
      join(dir, "latest.json"), JSON.stringify({ version: "1.2.3", platforms: {
        [platform]: { url: location, signature: "fixture" },
      } }));
    writeFileSync(join(dir, name), "installer");
    manifest();
    expect(verify("--write-checksums").stderr.toString()).toContain("signatures are required");
    writeFileSync(join(dir, name + ".sig"), "fixture");
    manifest("linux-x86_64");
    expect(verify("--write-checksums").stderr.toString()).toContain("Wrong update package");
    manifest("windows-x86_64", "https://example.test/" + name);
    expect(verify("--write-checksums").stderr.toString()).toContain("Untrusted update URL");
    manifest();
    expect(verify("--write-checksums").exitCode).toBe(0);
    expect(verify("--verify-checksums").exitCode).toBe(0);
    writeFileSync(join(dir, name), "changed");
    expect(verify("--verify-checksums").stderr.toString()).toContain("Checksum mismatch");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
