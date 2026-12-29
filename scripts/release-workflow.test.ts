import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

test("the actual installer preflight refuses incomplete credentials before stamping", () => {
  const dir = mkdtempSync(join(tmpdir(), "verk-stamp-"));
  try {
    mkdirSync(join(dir, "crates/desktop"), { recursive: true });
    mkdirSync(join(dir, "ui"));
    writeFileSync(join(dir, "Cargo.toml"), 'version = "0.1.0"');
    for (const file of ["package.json", "ui/package.json", "crates/desktop/tauri.conf.json"])
      writeFileSync(join(dir, file), '{"bundle":{}}');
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
