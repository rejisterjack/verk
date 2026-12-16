import { describe, expect, it } from "vitest";

import {
  awsUriEncode,
  EMPTY_PAYLOAD_SHA256,
  s3CanonicalPath,
  sha256Hex,
  signS3Request,
  signStringToSign,
} from "@/lib/object-storage/s3-signature";

describe("awsUriEncode", () => {
  it("keeps unreserved characters and encodes every other byte in uppercase hex", () => {
    expect(awsUriEncode("aZ09-._~")).toBe("aZ09-._~");
    expect(awsUriEncode("a b")).toBe("a%20b");
    expect(awsUriEncode("a+b")).toBe("a%2Bb");
    expect(awsUriEncode("!'()*")).toBe("%21%27%28%29%2A");
    expect(awsUriEncode("ü")).toBe("%C3%BC");
  });

  it("encodes a slash everywhere except inside an object key", () => {
    expect(awsUriEncode("a/b")).toBe("a%2Fb");
    expect(awsUriEncode("a/b", true)).toBe("a/b");
  });
});

describe("s3CanonicalPath", () => {
  it("encodes each key segment and keeps the separators", () => {
    expect(s3CanonicalPath("verk")).toBe("/verk");
    expect(s3CanonicalPath("verk", "verk/team/issue")).toBe(
      "/verk/verk/team/issue",
    );
    expect(s3CanonicalPath("verk", "verk/t/i/report final (1).png")).toBe(
      "/verk/verk/t/i/report%20final%20%281%29.png",
    );
  });
});

describe("SigV4 signing", () => {
  const secret = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
  const base = {
    method: "GET" as const,
    canonicalPath: "/verk/test.txt",
    host: "storage:9000",
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: secret,
    now: new Date("2013-05-24T00:00:00Z"),
  };

  it("derives the signing key the way AWS documents it", () => {
    // AWS, "Authenticating Requests: Using the Authorization Header": secret
    // wJalr…, date 20130524, region us-east-1, service s3, and the string to
    // sign of the documented GET /test.txt request.
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      "20130524T000000Z",
      "20130524/us-east-1/s3/aws4_request",
      "7344ae5b7ee6c3e7e6b0fe0640412a37625d1fbfff95c48bbb2dc43964946972",
    ].join("\n");

    expect(
      signStringToSign(secret, "20130524", "us-east-1", stringToSign),
    ).toBe("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
  });

  it("signs host, the date, the payload hash and every extra header, lower-cased and sorted", () => {
    const signed = signS3Request({
      ...base,
      headers: { "X-Amz-Storage-Class": "STANDARD", Range: "bytes=0-9" },
    });

    expect(signed.headers).toEqual({
      "x-amz-content-sha256": EMPTY_PAYLOAD_SHA256,
      "x-amz-date": "20130524T000000Z",
      "x-amz-storage-class": "STANDARD",
      range: "bytes=0-9",
    });
    expect(signed.headers).not.toHaveProperty("host");
    expect(signed.authorization).toBe(
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20130524\/us-east-1\/s3\/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date;x-amz-storage-class, Signature=[0-9a-f]{64}$/.exec(
        signed.authorization,
      )?.[0],
    );
    expect(EMPTY_PAYLOAD_SHA256).toBe(sha256Hex(""));
  });

  it("is deterministic, and commits to method, path, query, body and credentials", () => {
    const signed = signS3Request(base);
    const vary = (patch: Partial<typeof base>) =>
      signS3Request({ ...base, ...patch }).authorization;

    expect(signS3Request(base).authorization).toBe(signed.authorization);
    expect(vary({ method: "PUT" })).not.toBe(signed.authorization);
    expect(vary({ canonicalPath: "/verk/other.txt" })).not.toBe(
      signed.authorization,
    );
    expect(vary({ host: "storage:9001" })).not.toBe(signed.authorization);
    expect(vary({ secretAccessKey: "another-secret" })).not.toBe(
      signed.authorization,
    );
    expect(
      signS3Request({ ...base, payloadSha256: sha256Hex("body") })
        .authorization,
    ).not.toBe(signed.authorization);
    expect(
      signS3Request({ ...base, query: { prefix: "verk/" } }).authorization,
    ).not.toBe(signed.authorization);
  });

  it("sorts and encodes the query the way S3 recomputes it", () => {
    expect(
      signS3Request({
        ...base,
        query: { prefix: "a b/&ü", "list-type": "2" },
      }).query,
    ).toBe("list-type=2&prefix=a%20b%2F%26%C3%BC");
    expect(signS3Request(base).query).toBe("");
  });
});
