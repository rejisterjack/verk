import { randomBytes } from "node:crypto";

import {
  type S3Config,
  ObjectStorageError,
  s3DeleteObject,
  s3EnsureBucketLogged,
  s3GetObject,
  s3ListKeys,
  s3PutObject,
} from "./s3";
import { awsUriEncode } from "./s3-signature";

/**
 * Object storage — the one place Verk writes bytes that are not rows.
 *
 * Two drivers behind one interface: Vercel Blob (`BLOB_READ_WRITE_TOKEN`,
 * public URLs) and any S3-compatible store (`S3_*`: RustFS, MinIO, Ceph…).
 * Services never import `@vercel/blob` or sign a request themselves.
 *
 * S3 objects are private. What the database keeps is the app's own URL,
 * `/api/files/<key>`: attachments are served from it after authorization
 * (`app/api/files/[...key]`), and document assets and exports are streamed by
 * the routes that already authorize them (`openObject`). Nothing in a bucket
 * is ever world-readable.
 */

export { ObjectStorageError, type S3Config } from "./s3";

/** Where the app serves stored files; the key follows it, encoded like the S3 path. */
export const FILE_URL_PREFIX = "/api/files/";

export function fileUrlForKey(key: string): string {
  return (
    FILE_URL_PREFIX +
    key
      .split("/")
      .map((segment) => awsUriEncode(segment))
      .join("/")
  );
}

/** The key behind one of our URLs, or null for anything else (a Vercel Blob URL). */
export function keyForFileUrl(url: string): string | null {
  if (!url.startsWith(FILE_URL_PREFIX)) return null;

  try {
    return url
      .slice(FILE_URL_PREFIX.length)
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
  } catch {
    return null;
  }
}

/** `dir/name.ext` → `dir/name.k3j9x2qm7ab1.ext`: same-named uploads never overwrite each other. */
export function withRandomSuffix(path: string): string {
  const start = path.lastIndexOf("/") + 1;
  const dot = path.lastIndexOf(".");
  const suffix = randomBytes(6).toString("hex");

  if (dot <= start) return `${path}.${suffix}`;

  return `${path.slice(0, dot)}.${suffix}${path.slice(dot)}`;
}

export function s3Config(
  env: NodeJS.ProcessEnv = process.env,
): S3Config | null {
  const endpoint = env.S3_ENDPOINT?.trim();
  const accessKeyId = env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY?.trim();

  if (!endpoint || !accessKeyId || !secretAccessKey) return null;

  return {
    endpoint: endpoint.replace(/\/+$/, ""),
    region: env.S3_REGION?.trim() || "us-east-1",
    bucket: env.S3_BUCKET?.trim() || "verk",
    accessKeyId,
    secretAccessKey,
  };
}

function s3Requested(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    env.S3_ENDPOINT || env.S3_ACCESS_KEY_ID || env.S3_SECRET_ACCESS_KEY,
  );
}

/**
 * Which driver is active. Any `S3_*` variable selects S3 — a half-configured
 * S3 driver must fail loudly, never fall back to Blob.
 */
export function objectStorageKind(
  env: NodeJS.ProcessEnv = process.env,
): "s3" | "vercel-blob" | null {
  if (s3Requested(env)) return "s3";

  return env.BLOB_READ_WRITE_TOKEN ? "vercel-blob" : null;
}

export function objectStorageConfigured(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return objectStorageKind(env) !== null;
}

const HOW_TO_CONFIGURE =
  "set S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY for an S3-compatible store (RustFS, MinIO), or BLOB_READ_WRITE_TOKEN for Vercel Blob";

/** The message every "storage is off" refusal shares, so one regex finds them all. */
export function storageUnavailableMessage(feature: string): string {
  return `${feature} need object storage: ${HOW_TO_CONFIGURE}.`;
}

function requireS3(env: NodeJS.ProcessEnv = process.env): S3Config {
  const config = s3Config(env);

  if (!config) {
    throw new ObjectStorageError(
      `S3 storage is incomplete: ${HOW_TO_CONFIGURE}.`,
    );
  }

  return config;
}

export type ObjectBody = Blob | Uint8Array | string;

export type PutObjectOptions = {
  contentType?: string;
  /** A random infix before the extension, so `report.png` twice never collides. */
  addRandomSuffix?: boolean;
};

async function bytesOf(body: ObjectBody): Promise<Uint8Array> {
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if (body instanceof Uint8Array) return body;

  return new Uint8Array(await body.arrayBuffer());
}

/**
 * Stores one object and returns what the database should keep: in S3 mode the
 * app's own URL and the key; with Vercel Blob, its public URL and pathname.
 */
export async function putObject(
  path: string,
  body: ObjectBody,
  options: PutObjectOptions = {},
): Promise<{ url: string; key: string }> {
  const kind = objectStorageKind();

  if (kind === "s3") {
    const key = options.addRandomSuffix ? withRandomSuffix(path) : path;

    await s3PutObject(
      requireS3(),
      key,
      await bytesOf(body),
      options.contentType,
    );

    return { url: fileUrlForKey(key), key };
  }

  if (kind === "vercel-blob") {
    const { put } = await import("@vercel/blob");
    const blob = await put(path, body as Parameters<typeof put>[1], {
      access: "public",
      addRandomSuffix: options.addRandomSuffix ?? false,
      contentType: options.contentType,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });

    return { url: blob.url, key: blob.pathname };
  }

  throw new ObjectStorageError(storageUnavailableMessage("Uploads"));
}

/**
 * Removes one object, whichever driver wrote it. A Vercel Blob URL from before
 * a deployment moved to S3 is deleted from Vercel Blob, when its token is set.
 */
export async function deleteObject(url: string): Promise<void> {
  const key = keyForFileUrl(url);

  if (key !== null) return s3DeleteObject(requireS3(), key);

  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const { del } = await import("@vercel/blob");

    await del(url, { token: process.env.BLOB_READ_WRITE_TOKEN });
  }
}

export async function listObjects(
  prefix: string,
): Promise<{ url: string; key: string }[]> {
  const kind = objectStorageKind();

  if (kind === "s3") {
    return (await s3ListKeys(requireS3(), prefix)).map((key) => ({
      key,
      url: fileUrlForKey(key),
    }));
  }

  if (kind === "vercel-blob") {
    const { list } = await import("@vercel/blob");
    const token = process.env.BLOB_READ_WRITE_TOKEN;
    const objects: { url: string; key: string }[] = [];
    let cursor: string | undefined;

    do {
      const page = await list({ prefix, token, cursor });

      objects.push(
        ...page.blobs.map((blob) => ({ url: blob.url, key: blob.pathname })),
      );
      cursor = page.cursor;
    } while (cursor);

    return objects;
  }

  return [];
}

/**
 * Opens a stored object for streaming: the upstream reply (200 or 404) for an
 * S3 object, or null for a public Vercel Blob URL — callers redirect to those.
 */
export async function openObject(url: string): Promise<Response | null> {
  const key = keyForFileUrl(url);

  if (key === null) return null;

  return s3GetObject(requireS3(), key);
}

/**
 * Prepares storage at startup: makes the S3 bucket exist (and proves the
 * credentials work). Throws when no driver is configured.
 */
export async function ensureObjectStorage(): Promise<"s3" | "vercel-blob"> {
  const kind = objectStorageKind();

  if (kind === "s3") {
    await s3EnsureBucketLogged(requireS3());

    return "s3";
  }

  if (kind === "vercel-blob") return "vercel-blob";

  throw new ObjectStorageError(`Object storage is off: ${HOW_TO_CONFIGURE}.`);
}

type StreamedObjectOptions = {
  fileName?: string;
  /** Send it as a download instead of letting the browser display it. */
  download?: boolean;
  cacheControl?: string;
};

function contentDisposition(fileName: string, download: boolean): string {
  const fallback =
    fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "'") || "file";
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  return `${download ? "attachment" : "inline"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * Turns an opened object into the client's response: the bytes stream through
 * unchanged, `nosniff` keeps a stored text file from ever rendering as HTML,
 * and the caller decides how long a browser may keep its private copy.
 */
export function streamedObjectResponse(
  upstream: Response,
  options: StreamedObjectOptions = {},
): Response {
  const headers = new Headers({
    "cache-control": options.cacheControl ?? "private, max-age=3600",
    "content-type":
      upstream.headers.get("content-type") ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
  });
  const length = upstream.headers.get("content-length");

  if (length) headers.set("content-length", length);
  if (options.fileName) {
    headers.set(
      "content-disposition",
      contentDisposition(options.fileName, options.download ?? false),
    );
  }

  return new Response(upstream.body, { status: upstream.status, headers });
}
