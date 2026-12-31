import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Step = { name?: string; run?: string; env?: Record<string, string> };
type Job = { environment?: string; if: string; steps: Step[] };
const yaml = readFileSync(join(import.meta.dir, "../.github/workflows/release-desktop.yml"), "utf8");
const { jobs } = Bun.YAML.parse(yaml) as { jobs: Record<string, Job> };
const build = jobs["build-installers"];
const promote = jobs["publish-release"];

function execute(job: Job, prefix: string, cwd: string, env: Record<string, string>) {
  const script = job.steps.find(step => step.name?.startsWith(prefix))?.run;
  if (!script) throw new Error("Missing workflow step " + prefix);
  return Bun.spawnSync(["bash", "-ec", script], { cwd, env: { PATH: process.env.PATH, ...env } });
}

test("only the approved main installer build passes the updater key to Tauri", () => {
  for (const job of [build, promote]) {
    expect(job.environment).toBe("desktop-release");
    expect(job.if).toContain("github.ref == 'refs/heads/main'");
  }
  expect(promote.if).toContain("github.event_name == 'workflow_dispatch'");
  for (const key of ["TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"]) {
    const consumers = Object.values(jobs).flatMap(job => job.steps)
      .filter(step => Object.values(step.env ?? {}).includes("${{ secrets." + key + " }}"));
    expect(consumers.map(step => step.name)).toEqual(["Build Tauri 2 installers"]);
  }
});

test("beta builds preserve their version and cannot be promoted to stable", () => {
  const dir = mkdtempSync(join(tmpdir(), "verk-beta-"));
  try {
    mkdirSync(join(dir, "crates/desktop"), { recursive: true });
    writeFileSync(join(dir, "crates/desktop/tauri.conf.json"), '{"version":"0.3.0-beta.1"}');
    const output = join(dir, "output");
    const run = (override: Record<string, string>) => execute(jobs["resolve-version"],
      "Compute next release", dir, { GITHUB_OUTPUT: output, INPUT_BUMP: "auto", ...override });
    expect(run({ PROMOTING: "true" }).exitCode).not.toBe(0);
    expect(run({ INPUT_VERSION: "0.3.0" }).exitCode).not.toBe(0);
    expect(run({}).exitCode).toBe(0);
    expect(readFileSync(output, "utf8")).toBe("version=0.3.0-beta.1\ntag=v0.3.0-beta.1\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the actual installer preflight refuses incomplete credentials before stamping", () => {
  const dir = mkdtempSync(join(tmpdir(), "verk-stamp-"));
  try {
    mkdirSync(join(dir, "crates/desktop"), { recursive: true });
    mkdirSync(join(dir, "ui"));
    writeFileSync(join(dir, "Cargo.toml"), 'version = "0.1.0"');
    for (const file of ["package.json", "ui/package.json", "crates/desktop/tauri.conf.json"])
      writeFileSync(join(dir, file), '{"bundle":{"targets":["nsis","msi","dmg","appimage","deb"]}}');
    const config = { HAS_GOOGLE_CLIENT: "true", HAS_PRIVATE_KEY: "true", HAS_KEY_PASSWORD: "true",
      UPDATER_PUBKEY: "fixture", REPO: "owner/project", RELEASE_VERSION: "1.2.3" };
    const run = (override: Record<string, string>) =>
      execute(build, "Require signed updater", dir, { ...config, ...override });
    for (const name of ["HAS_GOOGLE_CLIENT", "HAS_PRIVATE_KEY", "HAS_KEY_PASSWORD", "UPDATER_PUBKEY"]) {
      expect(run({ [name]: "" }).exitCode).not.toBe(0);
      expect(readFileSync(join(dir, "Cargo.toml"), "utf8")).toContain("0.1.0");
    }
    expect(run({}).exitCode).toBe(0);
    const configAfter = JSON.parse(readFileSync(join(dir, "crates/desktop/tauri.conf.json"), "utf8"));
    expect(configAfter.bundle.createUpdaterArtifacts).toBe(true);
    expect(configAfter.plugins.updater.pubkey).toBe("fixture");
    expect(configAfter.bundle.targets).toContain("msi");
    expect(configAfter.bundle.targets).toContain("app");
    expect(run({ RELEASE_VERSION: "0.3.0-beta.1" }).exitCode).toBe(0);
    const beta = JSON.parse(readFileSync(join(dir, "crates/desktop/tauri.conf.json"), "utf8"));
    expect(beta.bundle.targets).toEqual(["nsis", "dmg", "appimage", "deb", "app"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("collect only Verk packages and their signatures from Tauri bundle directories", () => {
  const dir = mkdtempSync(join(tmpdir(), "verk-bundle-"));
  try {
    const root = join(dir, "target/release/bundle");
    mkdirSync(root, { recursive: true });
    const packages = ["Verk_0.3.0-beta.1_amd64.AppImage", "Verk_0.3.0-beta.1_amd64.deb",
      "Verk_0.3.0-beta.1_x64-setup.exe", "Verk_0.3.0_universal.dmg", "Verk.app.tar.gz",
      "Verk_0.3.0_x64_en-US.msi"];
    const expected = packages.flatMap(name => [name, name + ".sig"]);
    for (const file of [...expected, "linuxdeploy-07333c6-x86_64.AppImage",
      "linuxdeploy-plugin-appimage.AppImage", "data.tar.gz", "control.tar.gz", "orphan.sig"])
      writeFileSync(join(root, file), "fixture");
    expect(execute(build, "Collect release artifacts", dir, {}).exitCode).toBe(0);
    expect(readdirSync(join(dir, "release-stage")).sort()).toEqual(expected.sort());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("promotion requires a separate qualification run and Ed25519 verification key", () => {
  const key = generateKeyPairSync("ed25519").publicKey.export({ format: "pem", type: "spki" }).toString();
  const run = (override: Record<string, string>) => execute(promote, "Require independent qualification",
    tmpdir(), { CANDIDATE_RUN: "11", EVIDENCE_RUN: "22", GITHUB_RUN_ID: "33", EVIDENCE_KEY: key, ...override });
  for (const id of ["", "0", "11", "33", "invalid"]) expect(run({ EVIDENCE_RUN: id }).exitCode).not.toBe(0);
  expect(run({ EVIDENCE_KEY: "" }).exitCode).not.toBe(0);
  expect(run({}).exitCode).toBe(0);
});

test("installer builds take optional GitHub registration from public variables", () => {
  const step = build.steps.find(step => step.name === "Build Tauri 2 installers");
  for (const key of ["VERK_GITHUB_APP_CLIENT_ID", "VERK_GITHUB_APP_SLUG", "VERK_GITHUB_APP_ID"]) {
    expect(step?.env?.[key]).toBe("${{ vars." + key + " }}");
  }
});
