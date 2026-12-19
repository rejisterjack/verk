/**
 * Files Linear stores itself. An issue's attachments are a mix of links people pasted and files
 * uploaded to Linear; only the latter are downloaded into object storage, and the API key is only
 * ever sent to Linear's own upload host.
 */

const UPLOADS_HOST = "uploads.linear.app";

/** `Attachment.source` for a file Linear keeps, including one an earlier importer brought in. */
const FILE_SOURCES = new Set(["s3link", "imported_s3link"]);

/** The largest file one import step will pull in. */
export const LINEAR_FILE_LIMIT = 25 * 1024 * 1024;

export type LinearAttachmentNode = {
  id?: string;
  url: string;
  title?: string | null;
  subtitle?: string | null;
  /** What made the attachment: a JSON object in Linear's schema, its type where it is text. */
  source?: Record<string, unknown> | string | null;
  /** `source.type` as Linear reports it, such as `s3link`; null where nothing is recorded. */
  sourceType?: string | null;
  /** Linear's own record of the attachment, as an object or as JSON text. */
  metadata?: Record<string, unknown> | string | null;
};

/** Why a file was not downloaded; the message goes into the run's report. */
export class LinearFileError extends Error {}

function hostOf(url: string): string {
  try {
    const parsed = new URL(url);

    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      ? parsed.host
      : "";
  } catch {
    return "";
  }
}

/** Linear's own record of the attachment, or an empty object. */
function metadataOf(attachment: LinearAttachmentNode): Record<string, unknown> {
  const raw = attachment.metadata;

  if (!raw) return {};
  if (typeof raw === "object") return raw;

  try {
    const parsed: unknown = JSON.parse(raw);

    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * What made an attachment, as Linear names it: `sourceType` where it is reported, else
 * `source.type`, else `source` where a response carries the type as text.
 */
function sourceTypeOf(
  attachment: Pick<LinearAttachmentNode, "source" | "sourceType">,
): string {
  if (attachment.sourceType) return attachment.sourceType;
  if (typeof attachment.source === "string") return attachment.source;

  return typeof attachment.source?.type === "string"
    ? attachment.source.type
    : "";
}

/** A file Linear stores, as opposed to a link somebody attached. */
export function isLinearFile(
  attachment: Pick<LinearAttachmentNode, "url" | "source" | "sourceType">,
): boolean {
  return (
    FILE_SOURCES.has(sourceTypeOf(attachment)) ||
    hostOf(attachment.url) === UPLOADS_HOST
  );
}

function lastPathSegment(url: string): string {
  try {
    const segment = new URL(url).pathname.split("/").filter(Boolean).at(-1);

    return segment ? decodeURIComponent(segment) : "";
  } catch {
    return "";
  }
}

/**
 * A safe file name: the name Linear recorded, else its title, else the last stretch of its URL.
 * Path separators and control characters never survive, and a name is cut by characters, not
 * code units, so it is never split inside an emoji.
 */
export function linearFileName(attachment: LinearAttachmentNode): string {
  const meta = metadataOf(attachment);
  const recorded = typeof meta.name === "string" ? meta.name : "";
  const base =
    recorded ||
    attachment.title ||
    attachment.subtitle ||
    lastPathSegment(attachment.url);
  const name = Array.from(base)
    .map((character) => {
      const code = character.codePointAt(0) ?? 32;

      // Separators, characters Windows refuses, and control characters become spaces.
      return code < 32 || code === 127 || /[\\/:*?"<>|]/.test(character)
        ? " "
        : character;
    })
    .join("")
    .trim()
    .slice(0, 120)
    .replace(/\.+$/, "");

  return name || "attachment";
}

/** The type Linear recorded for the file, else the one its server announced. */
export function linearContentType(
  attachment: LinearAttachmentNode,
  announced: string | null,
): string {
  const meta = metadataOf(attachment);
  const recorded = typeof meta.mimeType === "string" ? meta.mimeType : "";
  const type = recorded || (announced ?? "").split(";")[0].trim();

  return type || "application/octet-stream";
}

/**
 * Downloads one file Linear stores. The key goes only to `uploads.linear.app`; when that answers
 * with a redirect, the next hop is followed without it. A file over the limit is refused before
 * it is read whole.
 */
export async function fetchLinearFile(
  apiKey: string,
  attachment: LinearAttachmentNode,
  fetchImpl: typeof fetch = fetch,
  limit = LINEAR_FILE_LIMIT,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const url = attachment.url;

  if (hostOf(url) !== UPLOADS_HOST) {
    throw new LinearFileError("not a file Linear stores");
  }
  let response = await fetchImpl(url, {
    headers: { Authorization: apiKey },
    redirect: "manual",
  });
  const location =
    response.status >= 300 && response.status < 400
      ? response.headers.get("location")
      : null;

  if (location) {
    let next: URL;

    try {
      next = new URL(location, url);
    } catch {
      throw new LinearFileError("Linear sent an address that is not a URL");
    }

    // A signed address elsewhere is fine to read, never with the key attached.
    if (next.protocol !== "https:") {
      throw new LinearFileError("refused a redirect that is not HTTPS");
    }
    response = await fetchImpl(next, { redirect: "follow" });
  }
  if (!response.ok) {
    throw new LinearFileError(`Linear answered ${response.status}`);
  }
  const tooLarge = `larger than ${Math.round(limit / 1024 / 1024)} MB`;
  const declared = Number(response.headers.get("content-length"));

  if (Number.isFinite(declared) && declared > limit) {
    throw new LinearFileError(tooLarge);
  }
  const reader = response.body?.getReader();

  if (!reader) throw new LinearFileError("empty");
  const chunks: Uint8Array[] = [];
  let size = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new LinearFileError(tooLarge);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }

  if (bytes.byteLength === 0) throw new LinearFileError("empty");
  if (bytes.byteLength > limit) throw new LinearFileError(tooLarge);

  return {
    bytes,
    contentType: linearContentType(
      attachment,
      response.headers.get("content-type"),
    ),
  };
}
