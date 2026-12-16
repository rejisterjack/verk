import { afterEach, describe, expect, it } from "vitest";

import {
  ALLOWED_ATTACHMENT_TYPES,
  assertAttachmentFile,
  MAX_ATTACHMENT_BYTES,
} from "@/lib/services/attachments";
import { AuthError } from "@/lib/errors";

const STORAGE_VARIABLES = [
  "BLOB_READ_WRITE_TOKEN",
  "S3_ENDPOINT",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
] as const;
const saved: Record<string, string | undefined> = {};

afterEach(() => {
  for (const name of STORAGE_VARIABLES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

describe("assertAttachmentFile", () => {
  it("rejects uploads when no object storage is configured", () => {
    for (const name of STORAGE_VARIABLES) {
      saved[name] = process.env[name];
      delete process.env[name];
    }

    expect(() =>
      assertAttachmentFile({ size: 10, type: "image/png" }),
    ).toThrow(AuthError);
    expect(() =>
      assertAttachmentFile({ size: 10, type: "image/png" }),
    ).toThrow(/S3_ENDPOINT[\s\S]*BLOB_READ_WRITE_TOKEN/);
  });

  it("accepts uploads from an S3-compatible store with no Blob token", () => {
    saved.BLOB_READ_WRITE_TOKEN = process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    process.env.S3_ENDPOINT = "http://storage:9000";

    expect(() =>
      assertAttachmentFile({ size: 10, type: "image/png" }),
    ).not.toThrow();
  });

  it("rejects oversize and disallowed types", () => {
    process.env.BLOB_READ_WRITE_TOKEN = "token";
    expect(() =>
      assertAttachmentFile({
        size: MAX_ATTACHMENT_BYTES + 1,
        type: "image/png",
      }),
    ).toThrow(/10 MB/);
    expect(() =>
      assertAttachmentFile({ size: 10, type: "application/x-msdownload" }),
    ).toThrow(/not allowed/);
    expect(() =>
      assertAttachmentFile({ size: 10, type: "image/png" }),
    ).not.toThrow();
    expect(ALLOWED_ATTACHMENT_TYPES.has("application/pdf")).toBe(true);
  });
});
