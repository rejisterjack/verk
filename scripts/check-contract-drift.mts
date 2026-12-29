import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const run = (command: string[]) => {
  console.log(`> ${command.join(" ")}`);
  const result = Bun.spawnSync(command, { cwd: root, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) process.exit(result.exitCode);
};

// The typed case map must cover keyof VerkClient. Execute each method with
// a recording transport so helpers, generics and computed URLs are checked.
run(["bun", "--cwd", "sdk", "typecheck"]);
run(["bun", "test", "./sdk/operations.test.ts"]);

run(["bun", "scripts/generate-parity-ledger.mts", "--check", "--snapshot"]);
run(["bun", "scripts/check-status-plan-coverage.mts"]);
run(["cargo", "test", "--quiet", "-p", "verk-server", "--test", "route_catalog", "--test", "openapi_contract"]);
run(["cargo", "test", "--quiet", "-p", "verk-cli", "--test", "export_types"]);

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
  const sdk = await Bun.file(sdkTypes).text();
  if (sdk !== actual) throw new Error("sdk/generated-types.ts differs from the canonical temporary export");
  console.log("Generated SDK types match the canonical temporary export");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
