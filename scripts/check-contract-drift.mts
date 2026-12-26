import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const run = (command: string[]) => {
  console.log(`> ${command.join(" ")}`);
  const result = Bun.spawnSync(command, { cwd: root, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) process.exit(result.exitCode);
};

type SdkOperation = {
  sdkMethod: string;
  method: string;
  path: string;
  operationId: string;
};

const sdkSource = await Bun.file(resolve(root, "sdk/verk.ts")).text();
const publicMethodMatches = [
  ...sdkSource.matchAll(/^  (?!constructor\b|private\b)([A-Za-z][A-Za-z0-9_]*)\(/gm),
];
const classEnd = sdkSource.indexOf("\n}\n\nexport type VerkPhaseStatus");
if (classEnd < 0) {
  console.error("Could not find the end of VerkClient while checking SDK operations");
  process.exit(1);
}
const publicMethods = new Map<string, string>();
for (const [index, match] of publicMethodMatches.entries()) {
  const method = match[1];
  if (publicMethods.has(method)) {
    console.error(`Duplicate public SDK method: ${method}`);
    process.exit(1);
  }
  publicMethods.set(
    method,
    sdkSource.slice(match.index, publicMethodMatches[index + 1]?.index ?? classEnd),
  );
}
const manifest = await Bun.file(resolve(root, "sdk/openapi-operations.json")).json() as SdkOperation[];
const manifestMethods = new Set<string>();
for (const operation of manifest) {
  if (manifestMethods.has(operation.sdkMethod)) {
    console.error(`Duplicate SDK operation manifest entry: ${operation.sdkMethod}`);
    process.exit(1);
  }
  manifestMethods.add(operation.sdkMethod);

  const implementation = publicMethods.get(operation.sdkMethod);
  if (implementation === undefined) continue;
  const pathMatch = implementation.match(/`(\/api\/[^`]+)`/);
  if (pathMatch === null) {
    console.error(`Could not find request path for SDK method: ${operation.sdkMethod}`);
    process.exit(1);
  }
  const implementedPath = pathMatch[1]
    .replace(/\$\{encodeURIComponent\(([A-Za-z][A-Za-z0-9_]*)\)\}/g, "{$1}")
    .replace(/\?.*$/, "");
  const implementedMethod = implementation.match(/method:\s*"([A-Z]+)"/)?.[1] ?? "GET";
  if (implementedPath !== operation.path || implementedMethod !== operation.method) {
    console.error(
      `${operation.sdkMethod} implementation is ${implementedMethod} ${implementedPath}, ` +
      `but its manifest entry is ${operation.method} ${operation.path}`,
    );
    process.exit(1);
  }
}
const missingManifest = [...publicMethods.keys()].filter((method) => !manifestMethods.has(method));
const missingSdkMethod = [...manifestMethods].filter((method) => !publicMethods.has(method));
if (missingManifest.length > 0 || missingSdkMethod.length > 0) {
  if (missingManifest.length > 0) {
    console.error(`Public SDK methods missing from the OpenAPI operation manifest: ${missingManifest.join(", ")}`);
  }
  if (missingSdkMethod.length > 0) {
    console.error(`OpenAPI operation manifest entries missing from VerkClient: ${missingSdkMethod.join(", ")}`);
  }
  process.exit(1);
}
console.log(`All ${publicMethods.size} public SDK methods have OpenAPI operation manifest entries`);

run(["bun", "scripts/generate-parity-ledger.mts", "--check"]);
run(["bun", "scripts/check-status-plan-coverage.mts"]);
run(["cargo", "test", "--quiet", "-p", "verk-server", "--test", "route_catalog", "--test", "openapi_contract"]);
if (await Bun.file(resolve(root, "crates/cli/tests/export_types.rs")).exists()) {
  run(["cargo", "test", "--quiet", "-p", "verk-cli", "--test", "export_types"]);
}

const directory = mkdtempSync(join(tmpdir(), "verk-contract-drift-"));
try {
  const generated = join(directory, "generated-types.ts");
  run(["cargo", "run", "--quiet", "-p", "verk-cli", "--", "export-types", "--output", generated]);
  const expectedPath = resolve(root, "ui/src/lib/generated-types.ts");
  const [expected, actual] = await Promise.all([Bun.file(expectedPath).text(), Bun.file(generated).text()]);
  if (expected !== actual) {
    console.error("ui/src/lib/generated-types.ts differs from a fresh temporary export; run bun run export-types");
    process.exit(1);
  }
  console.log("Generated UI types match a fresh temporary export");
  const sdkTypes = resolve(root, "sdk/generated-types.ts");
  if (await Bun.file(sdkTypes).exists()) {
    const sdk = await Bun.file(sdkTypes).text();
    if (sdk !== actual) {
      console.error("sdk/generated-types.ts differs from the canonical temporary export");
      process.exit(1);
    }
    console.log("Generated SDK types match the canonical temporary export");
  } else {
    console.log("Generated SDK type comparison skipped: sdk/generated-types.ts is not present yet");
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
