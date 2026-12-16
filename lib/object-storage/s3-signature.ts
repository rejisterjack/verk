import { createHash, createHmac } from "node:crypto";

/**
 * AWS Signature Version 4 for the S3 REST API — the pure functions behind the
 * storage driver (`./s3.ts`), with no SDK. The signature travels in the
 * Authorization header (nothing here presigns a URL). Every function is free of
 * the network and the environment, so tests pin exact values.
 */

const NOT_UNRESERVED = /[!'()*]/g;

/**
 * AWS `UriEncode`: unreserved characters stay, every other byte becomes `%XX`
 * in uppercase, and a space is `%20` — never `+`. Slashes are kept in object
 * keys and encoded everywhere else.
 */
export function awsUriEncode(value: string, keepSlash = false): string {
  const encoded = encodeURIComponent(value).replace(
    NOT_UNRESERVED,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  return keepSlash ? encoded.replace(/%2F/g, "/") : encoded;
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** What a request without a body (GET, HEAD, DELETE) signs as its payload hash. */
export const EMPTY_PAYLOAD_SHA256 = sha256Hex("");

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

/**
 * The final step of SigV4: derive the signing key from the secret and HMAC the
 * string to sign with it. Exposed on its own because this is the part AWS
 * publishes test vectors for.
 */
export function signStringToSign(
  secretAccessKey: string,
  date: string,
  region: string,
  stringToSign: string,
): string {
  const kDate = hmac(`AWS4${secretAccessKey}`, date);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");

  return hmac(hmac(kService, "aws4_request"), stringToSign).toString("hex");
}

/** `20261216T014500Z` and its `20261216` date. */
export function amzTimestamp(now: Date): { amzDate: string; date: string } {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");

  return { amzDate, date: amzDate.slice(0, 8) };
}

/** The canonical URI of a bucket (and, given a key, of an object), path-style. */
export function s3CanonicalPath(bucket: string, key = ""): string {
  const segments = key
    ? key.split("/").map((segment) => awsUriEncode(segment))
    : [];

  return `/${awsUriEncode(bucket)}${segments.length ? `/${segments.join("/")}` : ""}`;
}

export type S3SigningInput = {
  method: "GET" | "HEAD" | "PUT" | "DELETE";
  /** The canonical URI as it goes on the wire — see `s3CanonicalPath`. */
  canonicalPath: string;
  query?: Record<string, string>;
  /** The `Host` header. Signed, never sent by hand: the HTTP client sets it. */
  host: string;
  /** Signed alongside host, x-amz-content-sha256 and x-amz-date (lower-cased). */
  headers?: Record<string, string>;
  payloadSha256?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Defaults to now; tests pass a fixed clock. */
  now?: Date;
};

export type SignedS3Request = {
  authorization: string;
  /** Every header the signature commits to, lower-cased, except `host`. */
  headers: Record<string, string>;
  /** The encoded query string, empty when there is none. */
  query: string;
};

/**
 * Signs one request. Header names are lower-cased and sorted, values trimmed;
 * the canonical query is sorted by name and AWS-encoded — the rules S3 applies
 * again on its side to recompute the signature.
 */
export function signS3Request(input: S3SigningInput): SignedS3Request {
  const { amzDate } = amzTimestamp(input.now ?? new Date());
  const date = amzDate.slice(0, 8);
  const payloadSha256 = input.payloadSha256 ?? EMPTY_PAYLOAD_SHA256;
  const headers: Record<string, string> = {
    host: input.host.trim(),
    "x-amz-content-sha256": payloadSha256,
    "x-amz-date": amzDate,
  };

  for (const [name, value] of Object.entries(input.headers ?? {})) {
    headers[name.toLowerCase()] = value.trim();
  }

  const signedHeaders = Object.keys(headers).sort().join(";");
  const canonicalHeaders = Object.keys(headers)
    .sort()
    .map((name) => `${name}:${headers[name]}\n`)
    .join("");
  const query = Object.entries(input.query ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, value]) => `${awsUriEncode(name)}=${awsUriEncode(value)}`)
    .join("&");
  const canonicalRequest = [
    input.method,
    input.canonicalPath,
    query,
    canonicalHeaders,
    signedHeaders,
    payloadSha256,
  ].join("\n");
  const scope = `${date}/${input.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const signature = signStringToSign(
    input.secretAccessKey,
    date,
    input.region,
    stringToSign,
  );

  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    headers: Object.fromEntries(
      Object.entries(headers).filter(([name]) => name !== "host"),
    ),
    query,
  };
}
