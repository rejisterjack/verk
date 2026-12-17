import { describe, expect, it } from "vitest";

import { basicClientCredentials, oauthError } from "@/lib/oauth";

/** How the token and revocation endpoints read a client's credentials, and how they refuse. */

describe("client credentials in a Basic header", () => {
  it("decode id and secret, form-unencoded as RFC 6749 §2.3.1 asks", () => {
    const encoded = Buffer.from("verk_app_1:s%3Acr+et").toString("base64");

    expect(basicClientCredentials(`Basic ${encoded}`)).toEqual({
      clientId: "verk_app_1",
      clientSecret: "s:cr et",
    });
    expect(
      basicClientCredentials(
        `basic ${Buffer.from("id:secret").toString("base64")}`,
      ),
    ).toEqual({ clientId: "id", clientSecret: "secret" });
  });

  it("ignore any other header, and refuse one that does not decode", () => {
    expect(basicClientCredentials("Bearer verk_x")).toBeNull();
    expect(basicClientCredentials(null)).toBeNull();
    expect(basicClientCredentials("Basic !!!")).toBeNull();
    expect(
      basicClientCredentials(
        `Basic ${Buffer.from("no-separator").toString("base64")}`,
      ),
    ).toBeNull();
  });
});

describe("oauthError", () => {
  it("is never cached, and challenges Basic only on a 401", async () => {
    const refused = oauthError("invalid_client", 401);

    expect(refused.status).toBe(401);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(refused.headers.get("www-authenticate")).toBe('Basic realm="verk"');
    expect(await refused.json()).toEqual({ error: "invalid_client" });

    const bad = oauthError("invalid_grant", 400, "expired");

    expect(bad.headers.get("www-authenticate")).toBeNull();
    expect(await bad.json()).toEqual({
      error: "invalid_grant",
      error_description: "expired",
    });
  });
});
