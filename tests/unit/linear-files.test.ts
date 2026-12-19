import { describe, expect, it, vi } from "vitest";

import {
  fetchLinearFile,
  isLinearFile,
  linearContentType,
  linearFileName,
} from "@/lib/import/linear-files";

const FILE = {
  id: "fa1",
  url: "https://uploads.linear.app/ws/abc/spec.png",
  title: "spec.png",
  source: "s3link",
  metadata: JSON.stringify({ name: "spec.png", mimeType: "image/png" }),
};

const ok = (body: Uint8Array | string, headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers });

/** A fetch stand-in typed loosely, so each test only spells out what it cares about. */
const asFetch = (impl: unknown) => impl as typeof fetch;

describe("isLinearFile", () => {
  it("tells a file Linear stores from a link somebody attached", () => {
    expect(isLinearFile(FILE)).toBe(true);
    expect(isLinearFile({ url: "https://uploads.linear.app/x/y" })).toBe(true);
    expect(
      isLinearFile({ url: "https://example.com/spec.png", source: "imported_s3link" }),
    ).toBe(true);
    expect(
      isLinearFile({ url: "https://example.com/design", source: "issueLink" }),
    ).toBe(false);
    expect(isLinearFile({ url: "not a url" })).toBe(false);
  });

  it("reads the same from the JSON objects Linear's schema returns as from text", () => {
    const recorded = {
      ...FILE,
      url: "https://example.com/spec.png",
      source: { type: "s3link", id: "source-1" },
      sourceType: "s3link",
      metadata: { name: "spec.png", mimeType: "image/png" },
    };

    expect(isLinearFile(recorded)).toBe(true);
    // Without the reported type, the one inside `source` still names a file Linear keeps.
    expect(isLinearFile({ ...recorded, sourceType: null })).toBe(true);
    expect(isLinearFile({ ...recorded, source: null, sourceType: null })).toBe(false);
    expect(
      isLinearFile({ ...recorded, source: { type: "github" }, sourceType: null }),
    ).toBe(false);
    expect(linearFileName(recorded)).toBe("spec.png");
    expect(linearContentType(recorded, "text/plain")).toBe("image/png");
  });
});

describe("linearFileName", () => {
  it("prefers the name Linear recorded, then the title, then the end of the URL", () => {
    expect(linearFileName(FILE)).toBe("spec.png");
    expect(linearFileName({ ...FILE, metadata: null })).toBe("spec.png");
    expect(linearFileName({ ...FILE, metadata: null, title: null })).toBe("spec.png");
    expect(
      linearFileName({
        url: "https://uploads.linear.app/ws/abc/my%20design.pdf",
        title: null,
      }),
    ).toBe("my design.pdf");
  });

  it("never lets a separator, a refused character or a control character through", () => {
    expect(linearFileName({ ...FILE, metadata: null, title: "..\\..\\etc:passwd?" })).toBe(
      ".. .. etc passwd",
    );
    expect(linearFileName({ ...FILE, metadata: JSON.stringify({ name: "a/b\u0000c.png" }) })).toBe(
      "a b c.png",
    );
  });

  it("keeps an emoji whole, drops trailing dots, and always has something to offer", () => {
    expect(linearFileName({ ...FILE, metadata: null, title: "🚀 launch." })).toBe("🚀 launch");
    expect(
      Array.from(linearFileName({ ...FILE, metadata: null, title: "x".repeat(300) })),
    ).toHaveLength(120);
    expect(linearFileName({ url: "https://uploads.linear.app/" })).toBe("attachment");
  });
});

describe("linearContentType", () => {
  it("takes the type Linear recorded, else what the server said, else a safe default", () => {
    expect(linearContentType(FILE, "text/plain")).toBe("image/png");
    expect(linearContentType({ url: FILE.url }, "text/plain; charset=utf-8")).toBe("text/plain");
    expect(linearContentType({ url: FILE.url }, null)).toBe("application/octet-stream");
  });
});

describe("fetchLinearFile", () => {
  it("sends the key only to Linear's upload host and returns the file with its recorded type", async () => {
    const fetchImpl = vi.fn(async () => ok(new Uint8Array([1, 2, 3]), { "content-type": "text/plain" }));

    const file = await fetchLinearFile("lin_key", FILE, asFetch(fetchImpl));

    expect(file).toEqual({ bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({
      headers: { Authorization: "lin_key" },
      redirect: "manual",
    });
  });

  it("follows a redirect without the key, and refuses one that is not HTTPS", async () => {
    const redirect = new Response(null, {
      status: 302,
      headers: { location: "https://cdn.linear.app/signed/spec.png" },
    });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(redirect)
      .mockResolvedValueOnce(ok("abc"));

    const file = await fetchLinearFile("lin_key", { ...FILE, metadata: null }, asFetch(fetchImpl));

    expect(new TextDecoder().decode(file.bytes)).toBe("abc");
    expect(fetchImpl.mock.calls[1]![0].href).toBe("https://cdn.linear.app/signed/spec.png");
    expect(fetchImpl.mock.calls[1]![1]).not.toHaveProperty("headers");

    const insecure = vi.fn().mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "http://cdn.example.com/x" } }),
    );

    await expect(fetchLinearFile("lin_key", FILE, asFetch(insecure))).rejects.toThrow(/not HTTPS/);
    expect(insecure).toHaveBeenCalledTimes(1);
  });

  it("refuses anything that is not on Linear's upload host without making a request", async () => {
    const fetchImpl = vi.fn();

    await expect(
      fetchLinearFile(
        "lin_key",
        { url: "https://evil.example.com/spec.png", source: "s3link" },
        asFetch(fetchImpl),
      ),
    ).rejects.toThrow(/not a file Linear stores/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a file over the limit, an empty one, and a failed download", async () => {
    await expect(
      fetchLinearFile("lin_key", FILE, asFetch(vi.fn(async () => ok(new Uint8Array([1, 2, 3])))), 2),
    ).rejects.toThrow(/larger than 0 MB/);
    await expect(
      fetchLinearFile("lin_key", FILE, asFetch(vi.fn(async () => ok(new Uint8Array())))),
    ).rejects.toThrow(/empty/);
    await expect(
      fetchLinearFile("lin_key", FILE, asFetch(vi.fn(async () => new Response("nope", { status: 404 })))),
    ).rejects.toThrow(/Linear answered 404/);
  });
});
