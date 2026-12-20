import { listObjects, objectStorageConfigured } from "@/lib/object-storage";

import { referencedObjectKeys } from "@/lib/services/backup-integrity";

/** How many names of each kind a report lists; the counts are always whole. */
const SAMPLE = 100;

export type StorageReport = {
  configured: boolean;
  checkedAt: string;
  /** Objects in storage and keys the database points at. */
  stored: number;
  referenced: number;
  /** In storage and pointed at by no attachment, document asset or project file. */
  unreferenced: { count: number; sample: string[] };
  /** Pointed at by the database and not in storage. */
  missing: { count: number; sample: string[] };
};

/**
 * Compares object storage with the keys the database points at. It changes nothing.
 *
 * `unreferenced` is a list to judge, not a list to delete: an export part, a knowledge export
 * or an upload still being attached lives in storage without being one of the three kinds of
 * row this reads. `missing` is always a fault: a row points at an object that is gone.
 */
export async function storageReport(): Promise<StorageReport> {
  const checkedAt = new Date().toISOString();

  if (!objectStorageConfigured())
    return {
      configured: false,
      checkedAt,
      stored: 0,
      referenced: 0,
      unreferenced: { count: 0, sample: [] },
      missing: { count: 0, sample: [] },
    };
  const [stored, referenced] = await Promise.all([
    listObjects(""),
    referencedObjectKeys(),
  ]);
  const storedKeys = new Set(stored.map((object) => object.key));
  const referencedKeys = new Set(referenced);
  const unreferenced = stored
    .map((object) => object.key)
    .filter((key) => !referencedKeys.has(key))
    .sort();
  const missing = referenced
    .filter((key) => !storedKeys.has(key))
    .sort();

  return {
    configured: true,
    checkedAt,
    stored: stored.length,
    referenced: referenced.length,
    unreferenced: { count: unreferenced.length, sample: unreferenced.slice(0, SAMPLE) },
    missing: { count: missing.length, sample: missing.slice(0, SAMPLE) },
  };
}
