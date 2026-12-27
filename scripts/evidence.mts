import { createHash, createPublicKey, verify } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Candidate = { commit: string; reference: string; version: string; run: string };
export type Result = {
  id: string; artifact: string; sha256: string; command: string; testName: string;
  platform: string; coveredRowIds: string[]; exitCode: number;
};

// The trust anchor is supplied by a protected environment, never by the artifact.
// Sign the exact UTF-8 bytes of candidate.json using an independent CI identity.
export function verifyCandidate(directory: string, publicKey: string, expected: Candidate,
  tasks: string[], requiredRows: string[]) {
  if (!directory || !publicKey || !expected.run) throw new Error("Missing signed candidate evidence, run ID or trusted key");
  if (expected.run === process.env.GITHUB_RUN_ID) throw new Error("Independent qualification run required");
  for (const name of ["candidate.json", "candidate.sig"]) {
    if (!lstatSync(join(directory, name)).isFile()) throw new Error("Invalid evidence input");
  }
  const bytes = readFileSync(join(directory, "candidate.json"));
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== "ed25519" ||
      !verify(null, bytes, key, readFileSync(join(directory, "candidate.sig"))))
    throw new Error("Invalid candidate signature");
  const manifest = JSON.parse(bytes.toString("utf8"));
  for (const field of ["commit", "reference", "version", "run"] as const) {
    if (!expected[field] || manifest[field] !== expected[field]) throw new Error("Candidate mismatch: " + field);
  }
  if (manifest.schemaVersion !== 1 || manifest.approved !== true || !Array.isArray(manifest.results))
    throw new Error("Candidate is not approved");
  const results = new Map<string, Result>();
  const covered = new Set<string>();
  const required = new Set(requiredRows);
  for (const result of manifest.results as Result[]) {
    if (typeof result.id !== "string" || !result.id.trim() || results.has(result.id) || result.exitCode !== 0 ||
        ![result.command, result.testName, result.platform].every(s => typeof s === "string" && s.trim()) ||
        !Array.isArray(result.coveredRowIds) || typeof result.artifact !== "string" ||
        ["candidate.sig","candidate.json"].includes(result.artifact) || !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(result.artifact))
      throw new Error("Invalid or failed evidence result");
    const path = join(directory, result.artifact);
    const stat = lstatSync(path);
    if (!stat.isFile() || !stat.size ||
        createHash("sha256").update(readFileSync(path)).digest("hex") !== result.sha256)
      throw new Error("Missing or mismatched result artifact: " + result.id);
    for (const id of result.coveredRowIds) {
      if (!required.has(id)) throw new Error("Unrecognized contract " + id);
      covered.add(id);
    }
    results.set(result.id, result);
  }
  for (const task of tasks) if (!results.has(task)) throw new Error("Missing completion evidence: " + task);
  for (const id of required) if (!covered.has(id)) throw new Error("Missing contract evidence: " + id);
  return results;
}
