import { describe, it, expect, vi } from "vitest";
import { ComposerDraft } from "@/lib/composer-draft";
import { collectFiles, uploadIssueFiles } from "@/lib/composer-files";
import { formToDraftFields, draftToIssueInput } from "@/lib/drafts";
import { buildCreateOutboxPayload } from "@/lib/offline/outbox-payload";

function data(title: string) {
  const fd = new FormData();
  fd.set("title", title);
  return fd;
}
describe("composer", () => {
  it("serializes writes under the first id before publishing", async () => {
    const s = new ComposerDraft();
    const write = vi.fn(async (_form: FormData, _id?: string) => ({
      id: "saved",
    }));
    const first = data("First");
    const second = data("Second");
    s.change(first, write);
    void s.flush(write);
    s.change(second, write);
    void s.flush(write);
    expect(await s.publish()).toBe("saved");
    expect(write.mock.calls).toEqual([
      [first, undefined],
      [second, "saved"],
    ]);
  });
  it("drops a pending save on submission and ignores blank or unchanged snapshots", async () => {
    const s = new ComposerDraft("original");
    const write = vi.fn(async () => ({ id: "original" }));
    for (const title of [" ", "Hello", "Hello"]) {
      s.change(data(title), write);
      await s.flush(write);
    }
    s.change(data("Publish instead"), write);
    expect(await s.publish()).toBe("original");
    await s.flush(write);
    expect(write).toHaveBeenCalledTimes(1);
  });
  it("retains dates, parent references, labels and the offline workflow", () => {
    const fd = data("Title");
    fd.set("startDate", "2026-02-02");
    fd.set("parentIssue", "ENG-42");
    fd.append("labelIds", "x");
    fd.append("labelIds", "y");
    const fields = formToDraftFields(fd);
    expect(fields).toMatchObject({
      startDate: "2026-02-02",
      parentIssue: "ENG-42",
      labelIds: ["x", "y"],
    });
    expect(draftToIssueInput(fields).startDate?.toISOString()).toBe(
      "2026-02-02T00:00:00.000Z",
    );
    expect(
      buildCreateOutboxPayload(
        {
          title: "Title",
          startDate: fields.startDate,
          workflowStatusId: "s",
          milestoneId: "m",
          draftId: "d",
        },
        "q",
      ),
    ).toMatchObject({
      workflowStatusId: "s",
      milestoneId: "m",
      draftId: "d",
      startDate: "2026-02-02T00:00:00.000Z",
    });
  });
  it("filters oversized files and retries only failed uploads", async () => {
    const one = new File(["a"], "a.txt"),
      two = new File(["b"], "b.txt");
    const result = collectFiles(
      [one],
      [two, { name: "big", size: 11 * 1024 * 1024 } as File],
    );
    expect(result.files).toEqual([one, two]);
    expect(result.errors).toHaveLength(1);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 201 }))
      .mockRejectedValueOnce(new Error("Offline"));
    vi.stubGlobal("fetch", fetch);
    try {
      const uploads = await uploadIssueFiles("t", "i", result.files);
      expect(uploads.failed).toEqual([two]);
      expect(uploads.errors[0]).toContain("b.txt");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
