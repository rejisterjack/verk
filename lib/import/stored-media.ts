import { createHash } from "node:crypto";
import { FILE_URL_PREFIX, openObject } from "@/lib/object-storage";
import { LINEAR_FILE_LIMIT } from "@/lib/import/linear-files";

/** Read privately stored data in bounded chunks. External links are never fetched here. */
export async function storedMediaMatches(file: {
  url: string;
  size: number | null;
  contentHash: string | null;
}) {
  if (!file.url.startsWith(FILE_URL_PREFIX)) return null;
  if (
    !file.contentHash ||
    file.size === null ||
    file.size < 0 ||
    file.size > LINEAR_FILE_LIMIT
  )
    return false;
  const object = await openObject(file.url);
  if (!object || object.status === 404) return false;
  if (!object.ok || !object.body)
    throw new Error("Object storage is temporarily unavailable");
  const reader = object.body.getReader();
  const hash = createHash("sha256");
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > file.size) {
        await reader.cancel();
        return false;
      }
      hash.update(part.value);
    }
    return size === file.size && hash.digest("hex") === file.contentHash;
  } finally {
    reader.releaseLock();
  }
}
