import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const blob = { put: vi.fn(), del: vi.fn(), list: vi.fn() };

vi.mock("@vercel/blob", () => blob);

import { deploymentHealth } from "@/lib/config-health";
import {
  deleteObject,
  ensureObjectStorage,
  fileUrlForKey,
  keyForFileUrl,
  listObjects,
  ObjectStorageError,
  objectStorageConfigured,
  objectStorageKind,
  openObject,
  putObject,
  streamedObjectResponse,
  storageUnavailableMessage,
  withRandomSuffix,
} from "@/lib/object-storage";
import { sha256Hex } from "@/lib/object-storage/s3-signature";
import { assertAttachmentFile } from "@/lib/services/attachments";

/**
 * Object storage: which driver answers, what the database keeps for a stored
 * object, and that nothing reaches the network unsigned. `fetch` stands in for
 * the S3 server and the mock for Vercel Blob; the real servers are exercised
 * by the container stack (docs/docker.md).
 */

const VARIABLES = [
  "BLOB_READ_WRITE_TOKEN",
  "S3_ENDPOINT",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
  "S3_REGION",
  "S3_BUCKET",
] as const;
const saved: Record<string, string | undefined> = {};
const fetchMock = vi.fn();

function useS3() {
  process.env.S3_ENDPOINT = "http://storage:9000/";
  process.env.S3_ACCESS_KEY_ID = "key";
  process.env.S3_SECRET_ACCESS_KEY = "secret";
  process.env.S3_BUCKET = "verk";
}

function methodOf(call: unknown[] | undefined): string | undefined {
  return (call?.[1] as RequestInit | undefined)?.method;
}

beforeEach(() => {
  for (const name of VARIABLES) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  vi.clearAllMocks();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  for (const name of VARIABLES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  vi.unstubAllGlobals();
});

describe("driver selection", () => {
  it("is off without either driver, Blob with only a token, S3 when any S3_* is set", () => {
    expect(objectStorageKind()).toBeNull();
    expect(objectStorageConfigured()).toBe(false);

    process.env.BLOB_READ_WRITE_TOKEN = "vercel-token";

    expect(objectStorageKind()).toBe("vercel-blob");

    // Half-configured S3 must fail loudly later, never fall back to Blob.
    process.env.S3_ENDPOINT = "http://storage:9000";

    expect(objectStorageKind()).toBe("s3");
  });

  it("refuses to store anything with an incomplete S3 driver", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel-token";
    process.env.S3_ENDPOINT = "http://storage:9000";

    await expect(putObject("verk/a.png", "x")).rejects.toThrow(
      /S3_SECRET_ACCESS_KEY/,
    );
    expect(blob.put).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names both drivers in the message every refusal shares", () => {
    const message = storageUnavailableMessage("Attachments");

    expect(message).toMatch(/^Attachments need object storage/);
    expect(message).toContain("BLOB_READ_WRITE_TOKEN");
    expect(message).toContain("S3_ENDPOINT");
  });
});

describe("stored URLs", () => {
  it("round-trips a key through the app URL, encoded segment by segment", () => {
    const key = "verk/team/issue/report final (1) ü.png";
    const url = fileUrlForKey(key);

    expect(url).toBe(
      "/api/files/verk/team/issue/report%20final%20%281%29%20%C3%BC.png",
    );
    expect(keyForFileUrl(url)).toBe(key);
  });

  it("recognises only its own URLs", () => {
    expect(
      keyForFileUrl("https://x.public.blob.vercel-storage.com/a"),
    ).toBeNull();
    expect(keyForFileUrl("/api/teams/t/issues")).toBeNull();
    // A sequence that is not valid percent-encoding is not a key either.
    expect(keyForFileUrl("/api/files/%E0%A4%A")).toBeNull();
  });

  it("adds a random infix before the extension, or appends one", () => {
    expect(withRandomSuffix("dir/report.png")).toMatch(
      /^dir\/report\.[0-9a-f]{12}\.png$/,
    );
    expect(withRandomSuffix("dir/README")).toMatch(
      /^dir\/README\.[0-9a-f]{12}$/,
    );
    expect(withRandomSuffix("dir/.env")).toMatch(/^dir\/\.env\.[0-9a-f]{12}$/);
    expect(withRandomSuffix("a.b/c")).toMatch(/^a\.b\/c\.[0-9a-f]{12}$/);
  });
});

describe("Vercel Blob driver", () => {
  beforeEach(() => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel-token";
  });

  it("stores publicly with a random suffix and keeps the public URL", async () => {
    blob.put.mockResolvedValue({
      url: "https://blob.local/report.png",
      pathname: "verk/t/i/report.png",
    });

    const stored = await putObject("verk/t/i/report.png", new Blob(["x"]), {
      addRandomSuffix: true,
      contentType: "image/png",
    });

    expect(blob.put).toHaveBeenCalledWith(
      "verk/t/i/report.png",
      expect.any(Blob),
      {
        access: "public",
        addRandomSuffix: true,
        contentType: "image/png",
        token: "vercel-token",
      },
    );
    expect(stored).toEqual({
      url: "https://blob.local/report.png",
      key: "verk/t/i/report.png",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deletes by public URL and never redirects away from one", async () => {
    blob.del.mockResolvedValue(undefined);

    await deleteObject("https://blob.local/report.png");

    expect(blob.del).toHaveBeenCalledWith("https://blob.local/report.png", {
      token: "vercel-token",
    });
    expect(await openObject("https://blob.local/report.png")).toBeNull();
  });

  it("walks every page of a prefix listing", async () => {
    blob.list
      .mockResolvedValueOnce({
        blobs: [{ url: "https://blob.local/a", pathname: "verk/ws/p1/a" }],
        cursor: "next",
      })
      .mockResolvedValueOnce({
        blobs: [{ url: "https://blob.local/b", pathname: "verk/ws/p2/b" }],
        cursor: undefined,
      });

    const objects = await listObjects("verk/");

    expect(blob.list).toHaveBeenNthCalledWith(1, {
      prefix: "verk/",
      token: "vercel-token",
      cursor: undefined,
    });
    expect(blob.list).toHaveBeenNthCalledWith(2, {
      prefix: "verk/",
      token: "vercel-token",
      cursor: "next",
    });
    expect(objects.map((object) => object.key)).toEqual([
      "verk/ws/p1/a",
      "verk/ws/p2/b",
    ]);
  });
});

describe("S3 driver", () => {
  beforeEach(useS3);

  it("signs every request and keeps the app URL, not a storage URL", async () => {
    const stored = await putObject(
      "verk/t/i/report.png",
      new Uint8Array([1, 2, 3]),
      { addRandomSuffix: true, contentType: "image/png" },
    );

    expect(stored.key).toMatch(/^verk\/t\/i\/report\.[0-9a-f]{12}\.png$/);
    expect(stored.url).toBe(`/api/files/${stored.key}`);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    // The endpoint's trailing slash is dropped; the path is the bucket, then the key.
    expect(url).toBe(`http://storage:9000/verk/${stored.key}`);
    expect(init.method).toBe("PUT");
    const headers = init.headers as Record<string, string>;

    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=key\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(headers["x-amz-content-sha256"]).toBe(
      sha256Hex(new Uint8Array([1, 2, 3])),
    );
    expect(headers["content-type"]).toBe("image/png");
    expect(headers).not.toHaveProperty("host");
  });

  it("deletes and opens through the app URL", async () => {
    const key = "verk-assets/ws/p1/a b.png";

    await deleteObject(fileUrlForKey(key));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://storage:9000/verk/verk-assets/ws/p1/a%20b.png",
    );
    expect(methodOf(fetchMock.mock.calls[0])).toBe("DELETE");

    const opened = await openObject(fileUrlForKey(key));

    expect(opened).toBeInstanceOf(Response);
    expect(methodOf(fetchMock.mock.calls[1])).toBe("GET");
  });

  it("turns an upstream failure into an error that names the S3 code", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        "<Error><Code>AccessDenied</Code><Message>Access denied</Message></Error>",
        { status: 403 },
      ),
    );

    await expect(putObject("verk/t/i/report.png", "x")).rejects.toThrow(
      /HTTP 403 \(AccessDenied\).*Access denied/,
    );
  });

  it("lists across pages and decodes the keys", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          "<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>t&amp;1</NextContinuationToken><Contents><Key>verk-assets/ws/p1/a.png</Key></Contents></ListBucketResult>",
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          "<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>verk-assets/ws/p2/b&amp;c.png</Key></Contents></ListBucketResult>",
        ),
      );

    const objects = await listObjects("verk-assets/");

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "http://storage:9000/verk?list-type=2&prefix=verk-assets%2F",
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      "continuation-token=t%261",
    );
    expect(objects).toEqual([
      {
        key: "verk-assets/ws/p1/a.png",
        url: "/api/files/verk-assets/ws/p1/a.png",
      },
      {
        key: "verk-assets/ws/p2/b&c.png",
        url: "/api/files/verk-assets/ws/p2/b%26c.png",
      },
    ]);
  });

  it("creates the bucket once and treats a concurrent creation as success", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      // A later run that loses a creation race is not an error either.
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        new Response("<Error><Code>BucketAlreadyOwnedByYou</Code></Error>", {
          status: 409,
        }),
      );

    await expect(ensureObjectStorage()).resolves.toBe("s3");
    await expect(ensureObjectStorage()).resolves.toBe("s3");
    expect(fetchMock.mock.calls.map(methodOf)).toEqual([
      "HEAD",
      "PUT",
      "HEAD",
      "PUT",
    ]);
    expect(
      fetchMock.mock.calls.every(
        (call) => call[0] === "http://storage:9000/verk",
      ),
    ).toBe(true);
  });

  it("does not prepare storage when no driver is configured", async () => {
    delete process.env.S3_ENDPOINT;
    delete process.env.S3_ACCESS_KEY_ID;
    delete process.env.S3_SECRET_ACCESS_KEY;

    await expect(ensureObjectStorage()).rejects.toBeInstanceOf(
      ObjectStorageError,
    );
  });
});

describe("streamedObjectResponse", () => {
  it("streams the bytes with the upstream type, a safe disposition and caching", async () => {
    const response = streamedObjectResponse(
      new Response("hello", {
        headers: { "content-type": "text/plain", "content-length": "5" },
      }),
      {
        fileName: "Bericht final (1).txt",
        download: true,
        cacheControl: "private, no-store",
      },
    );

    expect(await response.text()).toBe("hello");
    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(response.headers.get("content-length")).toBe("5");
    // A stored text file must never render as HTML.
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toBe(
      "attachment; filename=\"Bericht final (1).txt\"; filename*=UTF-8''Bericht%20final%20%281%29.txt",
    );
  });

  it("keeps a non-ASCII name in the extended parameter and a placeholder in the plain one", () => {
    const response = streamedObjectResponse(new Response("x"), {
      fileName: "日本語.png",
    });

    // The ASCII extension survives in the plain name; the rest is replaced.
    expect(response.headers.get("content-disposition")).toBe(
      "inline; filename=\"___.png\"; filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.png",
    );
  });
});

describe("features that need storage", () => {
  it("attachments upload with either driver and refuse without one", () => {
    const png = { size: 10, type: "image/png" };

    expect(() => assertAttachmentFile(png)).toThrow(/S3_ENDPOINT/);

    process.env.BLOB_READ_WRITE_TOKEN = "vercel-token";

    expect(() => assertAttachmentFile(png)).not.toThrow();

    delete process.env.BLOB_READ_WRITE_TOKEN;
    useS3();

    expect(() => assertAttachmentFile(png)).not.toThrow();
  });

  it("deployment health counts either driver, and no half-configured one", () => {
    const attachments = () =>
      deploymentHealth().integrations.find(
        (entry) => entry.key === "attachments",
      )?.configured;

    expect(attachments()).toBe(false);

    process.env.BLOB_READ_WRITE_TOKEN = "vercel-token";

    expect(attachments()).toBe(true);

    delete process.env.BLOB_READ_WRITE_TOKEN;
    process.env.S3_ENDPOINT = "http://storage:9000";

    expect(attachments()).toBe(false);

    useS3();

    expect(attachments()).toBe(true);
  });
});
