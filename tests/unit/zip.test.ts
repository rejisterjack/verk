import { describe, expect, it } from "vitest";

import { crc32, zipStore, ZipError } from "@/lib/zip";

const encoder = new TextEncoder();

/** Reads an archive the way a simple reader does: local headers in a row, then the directory. */
function readZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const end = bytes.byteLength - 22;

  expect(view.getUint32(end, true)).toBe(0x06054b50);

  const count = view.getUint16(end + 10, true);
  const files = new Map<string, Uint8Array>();
  let offset = 0;

  for (let i = 0; i < count; i++) {
    expect(view.getUint32(offset, true)).toBe(0x04034b50);
    const crc = view.getUint32(offset + 14, true);
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const data = bytes.subarray(offset + 30 + nameLength, offset + 30 + nameLength + size);

    // Stored, not compressed, and the checksum matches what was written.
    expect(view.getUint16(offset + 8, true)).toBe(0);
    expect(crc32(data)).toBe(crc);
    files.set(name, data.slice());
    offset += 30 + nameLength + size;
  }
  // The central directory follows the last entry, where the end record says it is.
  if (count > 0) {
    expect(view.getUint32(offset, true)).toBe(0x02014b50);
    expect(view.getUint32(end + 16, true)).toBe(offset);
  } else {
    expect(offset).toBe(0);
  }

  return files;
}

describe("crc32", () => {
  it("matches the reference checksum", () => {
    expect(crc32(encoder.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe("zipStore", () => {
  it("stores text and bytes under UTF-8 names, in the order given", () => {
    const files = readZip(
      zipStore([
        { name: "issues.csv", data: "a,b\r\n" },
        { name: "documents/web/spéc.md", data: "# Écrit\n" },
        { name: "attachments/ENG-1/spec.png", data: new Uint8Array([0, 255, 1]) },
      ]),
    );

    expect([...files.keys()]).toEqual([
      "issues.csv",
      "documents/web/spéc.md",
      "attachments/ENG-1/spec.png",
    ]);
    expect(new TextDecoder().decode(files.get("issues.csv"))).toBe("a,b\r\n");
    expect(new TextDecoder().decode(files.get("documents/web/spéc.md"))).toBe("# Écrit\n");
    expect([...files.get("attachments/ENG-1/spec.png")!]).toEqual([0, 255, 1]);
  });

  it("is a valid empty archive with no entries", () => {
    const files = readZip(zipStore([]));

    expect(files.size).toBe(0);
  });

  it("refuses what a reader could not open", () => {
    const entry = { name: "a.txt", data: "a" };

    expect(() => zipStore([entry, entry])).toThrow(ZipError);
    for (const name of ["/absolute.txt", "../escape.txt", "a//b.txt", "", "dir/"]) {
      expect(() => zipStore([{ name, data: "a" }]), name).toThrow(ZipError);
    }
  });
});
