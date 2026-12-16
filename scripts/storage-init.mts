/**
 * `bun scripts/storage-init.mts` — prepare object storage for a deployment.
 *
 * With the S3 driver (`S3_*`) this creates the configured bucket when it is
 * missing and proves the credentials work on the way. With Vercel Blob there is
 * nothing to create; with no driver the features that need storage stay off.
 * The container stack's `init` service runs it after the migrations.
 */
import "dotenv/config";

import { ensureObjectStorage, objectStorageKind } from "../lib/object-storage";

const kind = objectStorageKind();

if (kind === null) {
  console.log(
    "object storage: not configured — attachments, document assets and large exports stay off",
  );
  process.exit(0);
}

try {
  await ensureObjectStorage();
  console.log(`object storage: ready (${kind})`);
} catch (error) {
  console.error(
    `object storage: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
