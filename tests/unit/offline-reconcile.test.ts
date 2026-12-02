import { describe, expect, it } from "vitest";

import { staleLocalRowIds } from "@/lib/offline/reconcile";

const server = [
  { id: "new-1", number: 1 },
  { id: "new-2", number: 2 },
  { id: "new-3", number: 3 },
];

describe("staleLocalRowIds", () => {
  it("flags rows whose number the server now serves under a different id", () => {
    const local = [
      { id: "new-1", number: 1, syncStatus: "synced" }, // current — keep
      { id: "old-2", number: 2, syncStatus: "synced" }, // stale seed — evict
      { id: "tmp-abc", number: null, syncStatus: "pending" }, // offline create — keep
    ];

    expect([...staleLocalRowIds(server, local)]).toEqual(["old-2"]);
  });

  it("never evicts rows with queued offline work", () => {
    const local = [
      { id: "old-2", number: 2, syncStatus: "pending" },
      { id: "old-3", number: 3, syncStatus: "conflict" },
    ];

    expect(staleLocalRowIds(server, local).size).toBe(0);
  });

  it("ignores numbers the server does not know about", () => {
    const local = [{ id: "old-9", number: 9, syncStatus: "synced" }];

    expect(staleLocalRowIds(server, local).size).toBe(0);
  });

  it("is a no-op when ids match", () => {
    const local = server.map((s) => ({ ...s, syncStatus: "synced" }));

    expect(staleLocalRowIds(server, local).size).toBe(0);
  });
});