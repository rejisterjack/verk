import { s3CanonicalPath, sha256Hex, signS3Request } from "./s3-signature";

import { logger } from "@/lib/logger";

/**
 * The S3-compatible driver: one signed `fetch` per operation, path-style
 * addressing (what RustFS, MinIO, Ceph and Garage expect on a plain host:port),
 * and no SDK. Only what Verk does is here — put, stream, delete, list and
 * "make sure the bucket exists".
 */

export type S3Config = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export class ObjectStorageError extends Error {
  /** The HTTP status of the failed request, when one was made. */
  status: number | null;
  /** The S3 error code (`NoSuchBucket`, `AccessDenied`, …) when the reply had one. */
  code: string | null;

  constructor(
    message: string,
    status: number | null = null,
    code: string | null = null,
  ) {
    super(message);
    this.name = "ObjectStorageError";
    this.status = status;
    this.code = code;
  }
}

const REQUEST_TIMEOUT_MS = 30_000;
// A download streams through the app; the clock covers the whole transfer.
const DOWNLOAD_TIMEOUT_MS = 120_000;

type RequestOptions = {
  body?: Uint8Array;
  contentType?: string;
  query?: Record<string, string>;
  timeoutMs?: number;
};

function xmlValue(xml: string, tag: string): string | null {
  return new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? null;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCharCode(parseInt(code, 16)),
    )
    .replace(/&amp;/g, "&");
}

async function s3Request(
  config: S3Config,
  method: "GET" | "HEAD" | "PUT" | "DELETE",
  key: string,
  options: RequestOptions = {},
): Promise<Response> {
  const path = s3CanonicalPath(config.bucket, key);
  const signed = signS3Request({
    method,
    canonicalPath: path,
    query: options.query,
    host: new URL(config.endpoint).host,
    headers: options.contentType
      ? { "content-type": options.contentType }
      : undefined,
    payloadSha256: options.body ? sha256Hex(options.body) : undefined,
    region: config.region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  });
  // A copy with its own ArrayBuffer: the HTTP body types accept exactly that.
  const body = options.body
    ? (options.body.buffer.slice(
        options.body.byteOffset,
        options.body.byteOffset + options.body.byteLength,
      ) as ArrayBuffer)
    : undefined;

  try {
    return await fetch(
      `${config.endpoint}${path}${signed.query ? `?${signed.query}` : ""}`,
      {
        method,
        headers: {
          ...signed.headers,
          authorization: signed.authorization,
        },
        body,
        signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      },
    );
  } catch (error) {
    throw new ObjectStorageError(
      `${method} ${path} failed: ${error instanceof Error ? error.message : String(error)}`,
      null,
      null,
    );
  }
}

function storageError(response: Response, xml: string, action: string) {
  const code = xmlValue(xml, "Code");
  const message = xmlValue(xml, "Message");

  return new ObjectStorageError(
    `${action} failed: HTTP ${response.status}${code ? ` (${code})` : ""}${message ? ` — ${message}` : ""}`,
    response.status,
    code,
  );
}

export async function s3PutObject(
  config: S3Config,
  key: string,
  body: Uint8Array,
  contentType?: string,
): Promise<void> {
  const response = await s3Request(config, "PUT", key, { body, contentType });

  if (!response.ok) {
    throw storageError(
      response,
      await response.text().catch(() => ""),
      `Storing ${key}`,
    );
  }
}

/**
 * The upstream reply untouched: 200 with the bytes to stream, or 404 when the
 * object is gone. Anything else is an outage and throws.
 */
export async function s3GetObject(
  config: S3Config,
  key: string,
): Promise<Response> {
  const response = await s3Request(config, "GET", key, {
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
  });

  if (response.ok || response.status === 404) return response;

  throw storageError(
    response,
    await response.text().catch(() => ""),
    `Reading ${key}`,
  );
}

/** S3 deletes are idempotent: a missing object answers 204 as well. */
export async function s3DeleteObject(
  config: S3Config,
  key: string,
): Promise<void> {
  const response = await s3Request(config, "DELETE", key);

  if (!response.ok) {
    throw storageError(
      response,
      await response.text().catch(() => ""),
      `Deleting ${key}`,
    );
  }
}

/** Every key under a prefix, across ListObjectsV2 pages. */
export async function s3ListKeys(
  config: S3Config,
  prefix: string,
): Promise<string[]> {
  const keys: string[] = [];
  let continuationToken: string | null = null;

  do {
    const query: Record<string, string> = { "list-type": "2", prefix };

    if (continuationToken) query["continuation-token"] = continuationToken;

    const response = await s3Request(config, "GET", "", { query });
    const xml = await response.text().catch(() => "");

    if (!response.ok) throw storageError(response, xml, `Listing ${prefix}`);

    for (const contents of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const key = xmlValue(contents[1]!, "Key");

      if (key !== null) keys.push(decodeXml(key));
    }
    continuationToken = xmlValue(xml, "NextContinuationToken");
    if (continuationToken !== null) {
      continuationToken = decodeXml(continuationToken);
    }
  } while (continuationToken);

  return keys;
}

/**
 * Makes the bucket exist. A concurrent creator is not an error: both
 * `BucketAlreadyOwnedByYou` and `BucketAlreadyExists` leave a usable bucket.
 */
export async function s3EnsureBucket(config: S3Config): Promise<{
  bucket: string;
  created: boolean;
}> {
  const head = await s3Request(config, "HEAD", "");

  if (head.ok) return { bucket: config.bucket, created: false };

  // A HEAD reply carries no body; the status is all there is.
  if (head.status !== 404) {
    throw new ObjectStorageError(
      `Checking bucket ${config.bucket} failed: HTTP ${head.status}`,
      head.status,
    );
  }

  // Outside us-east-1 S3 wants the region in the body; us-east-1 wants none.
  const xml =
    config.region === "us-east-1"
      ? ""
      : `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${config.region}</LocationConstraint></CreateBucketConfiguration>`;
  const created = await s3Request(config, "PUT", "", {
    ...(xml
      ? { body: Buffer.from(xml, "utf8"), contentType: "application/xml" }
      : {}),
  });
  const reply = await created.text().catch(() => "");

  if (created.ok) return { bucket: config.bucket, created: true };

  const code = xmlValue(reply, "Code");

  if (code === "BucketAlreadyOwnedByYou" || code === "BucketAlreadyExists") {
    return { bucket: config.bucket, created: false };
  }

  throw storageError(created, reply, `Creating bucket ${config.bucket}`);
}

/** The bucket outcome, logged once for whoever prepares storage at startup. */
export async function s3EnsureBucketLogged(config: S3Config) {
  const result = await s3EnsureBucket(config);

  logger.info("storage.bucket.ready", result);

  return result;
}
