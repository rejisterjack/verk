import { expect, it } from "bun:test";
import operations from "./openapi-operations.json";
import { VerkClient } from "./verk";

import { cases } from "./operation-cases";

it("has one transport case for every declared SDK operation", () => {
  expect(Object.keys(cases).sort()).toEqual(
    operations.map((op) => op.sdkMethod).sort(),
  );
});

for (const { sdkMethod, method, path } of operations) {
  it(`${sdkMethod} sends its declared method and encoded path and surfaces authorization errors`, async () => {
    let calls = 0;
    const transport = async (
      input: URL | string | Request,
      init?: RequestInit,
    ) => {
      calls++;
      const url = new URL(String(input));
      expect(url.origin).toBe("http://127.0.0.1:23817");
      expect(url.pathname).toBe(path.replace(/\{(\w+?)(?:Id)?\}/g, "$1%2Fid"));
      expect(init?.method ?? "GET").toBe(method);
      expect(init?.redirect).toBe("error");
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Bearer fixture");
      if (
        [
          "updateIssue",
          "updateCustomerRequest",
          "archiveCustomerRequest",
          "updateDocumentLinks",
        ].includes(sdkMethod)
      ) {
        expect(headers.get("If-Match")).toBe('"7"');
      }
      if (sdkMethod === "restoreArchive") {
        expect(headers.get("Content-Type")).toBe("application/zip");
        expect(headers.get("X-Verk-Restore-Sha256")).toBe("fixture");
      } else if (init?.body)
        expect(headers.get("Content-Type")).toBe("application/json");
      return Response.json(
        { error: "Denied", code: "FORBIDDEN" },
        { status: 403 },
      );
    };
    const client = new VerkClient(
      "http://127.0.0.1:23817",
      "fixture",
      transport as typeof fetch,
    );
    const key = sdkMethod as keyof VerkClient;
    await expect(
      Reflect.apply(client[key], client, cases[key]),
    ).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
    });
    expect(calls).toBe(1);
  });
}
it("sends cleanup preview with a proposed policy via POST", async () => {
  const client = new VerkClient("http://127.0.0.1:23817", null, (async (url, init) => {
    expect(String(url)).toBe("http://127.0.0.1:23817/api/teams/team%2Fid/issue-lifecycle");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(cases.saveCleanupPolicy[1]);
    return Response.json({ items: [] });
  }) as typeof fetch);
  await client.previewCleanup("team/id", cases.saveCleanupPolicy[1]);
});
