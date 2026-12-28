import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";

export default function globalTeardown() {
  const dataDir = process.env.VERK_E2E_DATA_DIR;
  if (!dataDir || dirname(resolve(dataDir)) !== resolve(tmpdir()) ||
      !/^verk-e2e-[a-zA-Z0-9]{6}$/.test(basename(dataDir))) {
    throw new Error("Refusing to remove an unexpected test directory");
  }
  // Wait until Playwright stops the server before removing its temporary directory.
  process.once("exit", () => rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }));
}
