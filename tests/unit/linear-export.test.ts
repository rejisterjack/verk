import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  team: { findUnique: vi.fn() },
  workspace: { findUnique: vi.fn() },
  issue: { findMany: vi.fn() },
  document: { findMany: vi.fn() },
  attachment: { findMany: vi.fn() },
  projectFile: { findMany: vi.fn(async () => []) },
  issueLink: { findMany: vi.fn() },
  issueRelation: { findMany: vi.fn(async () => []) },
}));
const storage = vi.hoisted(() => ({
  FILE_URL_PREFIX: "/api/files/",
  openObject: vi.fn(),
}));

vi.mock("@/lib/services/knowledge-policy",()=>({accessibleKnowledgeDocIds:vi.fn(async()=>["doc1","doc2"])}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/object-storage", () => storage);
vi.mock("@/lib/services/guest-scope", () => ({
  readableIssueScope: vi.fn(async () => null),
}));
vi.mock("@/lib/services/team-keys", () => ({
  resolveTeamKeys: vi.fn(async () => ({ key: "ENG", keys: ["ENG"] })),
}));
vi.mock("@/lib/services/export", () => ({ EXPORT_LIMIT: 20_000 }));

import { LINEAR_EXPORT_COLUMNS } from "@/lib/export";
import {
  buildLinearExport,
  slugPart,
  toLinearRow,
  uniqueName,
} from "@/lib/services/linear-export";
import { crc32 } from "@/lib/zip";

const at = (iso: string) => new Date(iso);

/** The issues the team has: one with everything filled in, and a bare child of it. */
const ISSUES = [
  {
    id: "i1",
    number: 1,
    title: "Fix login",
    description: "Sign-in fails",
    priority: "URGENT",
    estimate: "3",
    dueDate: at("2026-03-01T00:00:00.000Z"),
    createdAt: at("2026-01-02T03:04:05.000Z"),
    updatedAt: at("2026-01-03T03:04:05.000Z"),
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    assignee: { email: "ada@example.com" },
    labels: [{ label: { name: "Bug" } }, { label: { name: "UI" } }],
    project: { name: "Web" },
    cycle: { name: "Cycle 9" },
    milestone: { name: "Beta" },
    workflowStatus: { name: "In Progress" },
    parent: null,
  },
  {
    id: "i2",
    number: 2,
    title: "Child",
    description: "",
    priority: "NONE",
    estimate: "NONE",
    dueDate: null,
    createdAt: at("2026-01-04T03:04:05.000Z"),
    updatedAt: at("2026-01-05T03:04:05.000Z"),
    startedAt: at("2026-01-05T00:00:00.000Z"),
    completedAt: null,
    canceledAt: at("2026-01-06T00:00:00.000Z"),
    assignee: null,
    labels: [],
    project: null,
    cycle: null,
    milestone: null,
    workflowStatus: { name: "Todo" },
    parent: { id: "i1", number: 1 },
  },
];

const decoder = new TextDecoder();

/** A CSV reader for the test: quoted cells, doubled quotes, CRLF line endings, a leading BOM. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const clean = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < clean.length; i++) {
    const character = clean[i]!;

    if (quoted) {
      if (character !== '"') cell += character;
      else if (clean[i + 1] === '"') cell += '"';
      else quoted = false;
      if (character === '"' && clean[i + 1] === '"') i++;
    } else if (character === '"') quoted = true;
    else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n") {
      row.push(cell.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      cell = "";
    } else cell += character;
  }
  if (cell || row.length) {
    row.push(cell.replace(/\r$/, ""));
    rows.push(row);
  }

  return rows;
}

/** Every entry of the archive, read back through its local headers. */
function readZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(bytes.byteLength - 12, true);
  const files = new Map<string, Uint8Array>();
  let offset = 0;

  for (let i = 0; i < count; i++) {
    const crc = view.getUint32(offset + 14, true);
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const data = bytes.subarray(offset + 30 + nameLength, offset + 30 + nameLength + size);

    expect(crc32(data)).toBe(crc);
    files.set(name, data.slice());
    offset += 30 + nameLength + size;
  }

  return files;
}

const text = (files: Map<string, Uint8Array>, name: string) =>
  decoder.decode(files.get(name));

beforeEach(() => {
  vi.clearAllMocks();
  db.team.findUnique.mockResolvedValue({ workspaceId: "ws1" });
  db.workspace.findUnique.mockResolvedValue({ slug: "acme" });
  db.issue.findMany.mockResolvedValue(ISSUES);
  db.document.findMany.mockResolvedValue([
    {
      title: "Spec",
      body: "Hello **world**",
      updatedAt: at("2026-05-06T07:08:09.000Z"),
      project: { name: "Web" },
    },
    {
      title: "Spec",
      body: "Second",
      updatedAt: at("2026-05-07T07:08:09.000Z"),
      project: { name: "Web" },
    },
  ]);
  db.attachment.findMany.mockResolvedValue([
    {
      issueId: "i1",
      name: "spec.png",
      url: "/api/files/verk/t/i1/spec.png",
      size: 3,
      contentType: "image/png",
      issue: { number: 1 },
    },
    {
      issueId: "i1",
      name: "spec.png",
      url: "/api/files/verk/t/i1/spec-2.png",
      size: 2,
      contentType: "image/png",
      issue: { number: 1 },
    },
    {
      issueId: "i2",
      name: "gone.pdf",
      url: "/api/files/verk/t/i2/gone.pdf",
      size: 10,
      contentType: "application/pdf",
      issue: { number: 2 },
    },
    {
      issueId: "i2",
      name: "elsewhere.png",
      url: "https://blob.example/x.png",
      size: 5,
      contentType: "image/png",
      issue: { number: 2 },
    },
  ]);
  db.issueLink.findMany.mockResolvedValue([
    { url: "https://example.com/design", title: "Design", issue: { number: 1 } },
  ]);
  storage.openObject.mockImplementation(async (url: string) => {
    if (url.endsWith("/gone.pdf")) return null;
    const content = url.endsWith("/spec-2.png") ? [9, 9] : [1, 2, 3];

    return new Response(new Uint8Array(content), {
      headers: { "content-type": "image/png" },
    });
  });
});

describe("uniqueName and slugPart", () => {
  it("keeps a second file of the same name apart", () => {
    const taken = new Set<string>();

    expect(uniqueName("spec.png", taken)).toBe("spec.png");
    expect(uniqueName("spec.png", taken)).toBe("spec (2).png");
    expect(uniqueName("spec.png", taken)).toBe("spec (3).png");
    expect(uniqueName("notes", taken)).toBe("notes");
  });

  it("makes a safe folder name", () => {
    expect(slugPart("Web & Mobile!", "project")).toBe("web-mobile");
    expect(slugPart("日本語", "project")).toBe("project");
  });
});

describe("toLinearRow", () => {
  it("writes exactly Linear's columns", () => {
    const row = toLinearRow(ISSUES[0]!, {
      key: "ENG",
      url: "http://x/acme/issue/ENG-1",
      files: [{ name: "spec.png", path: "attachments/ENG-1/spec.png" }],
    });

    expect(Object.keys(row)).toEqual([...LINEAR_EXPORT_COLUMNS]);
    expect(row).toMatchObject({
      ID: "ENG-1",
      Priority: "Urgent",
      Status: "In Progress",
      Assignee: "ada@example.com",
      Labels: "Bug, UI",
      Project: "Web",
      Cycle: "Cycle 9",
      Milestone: "Beta",
      "Parent issue": "",
      "Due Date": "2026-03-01",
      Estimate: "3",
      "Attachment Names": "spec.png",
      "Attachment URLs": "attachments/ENG-1/spec.png",
      Link: "http://x/acme/issue/ENG-1",
    });
  });
});

describe("buildLinearExport", () => {
  const build = (opts: { includeArchived?: boolean } = {}) =>
    buildLinearExport("t1", "engineering", {
      origin: "http://localhost:23817",
      userId: "u1",
      ...opts,
    });

  it("exports threaded discussions, history and verifiable attachment bytes",async()=>{
    const {createHash}=await import("node:crypto");
    db.issue.findMany.mockResolvedValueOnce([{...ISSUES[0],
      comments:[{id:"c2",parentId:"c1",body:"![Spec](/api/files/verk/t/i1/spec.png)",reactions:[{emoji:"like",userId:"u"}]}],
      activities:[{field:"title",fromValue:"Before",toValue:"Now"}],
      stateHistory:[{name:"Review",type:"started"}],
    }]);
    const files=readZip((await build()).bytes);
    expect(JSON.parse(text(files,"comments.json"))[0]).toMatchObject({
      issue:"ENG-1",parentId:"c1",body:"![Spec](attachments/ENG-1/spec.png)",
    });
    expect(JSON.parse(text(files,"history.json"))).toMatchObject([{kind:"activity",field:"title"},{kind:"state",name:"Review"}]);
    const manifest=JSON.parse(text(files,"export.json"));
    expect(manifest.integrity).toHaveLength(files.size-1);
    for(const row of manifest.integrity){
      const content=files.get(row.name)!;
      expect(row.sha256).toBe(createHash("sha256").update(content).digest("hex"));
      expect(row.size).toBe(content.length);
    }
  });

  it("puts issues in Linear's CSV columns, documents as Markdown and files as files", async () => {
    const { bytes, summary } = await build();

    expect(summary).toEqual({
      issues: 2,
      documents: 2,
      files: 2,
      links: 1,
      missingFiles: 1,
      truncated: false,
    });
    const files = readZip(bytes);

    expect([...files.keys()]).toEqual([
      "issues.csv",
      "attachments.csv",
      "export.json",
      "documents/web/spec.md",
      "documents/web/spec (2).md",
      "attachments/ENG-1/spec.png",
      "attachments/ENG-1/spec (2).png",
    ]);
    const [header, first, second] = parseCsv(text(files, "issues.csv"));

    expect(header).toEqual([...LINEAR_EXPORT_COLUMNS]);
    expect(first).toEqual([
      "ENG-1",
      "Fix login",
      "Sign-in fails",
      "Urgent",
      "In Progress",
      "ada@example.com",
      "Bug, UI",
      "Web",
      "Cycle 9",
      "Beta",
      "",
      "",
      "2026-01-02T03:04:05.000Z",
      "2026-01-03T03:04:05.000Z",
      "",
      "",
      "",
      "",
      "2026-03-01",
      "3",
      "spec.png, spec.png",
      "attachments/ENG-1/spec.png, attachments/ENG-1/spec (2).png",
      "http://localhost:23817/acme/issue/ENG-1",
    ]);
    // The child names its parent, an unset priority and estimate are empty, and the only
    // attachment is the one kept by another store.
    expect(second).toEqual([
      "ENG-2",
      "Child",
      "",
      "No priority",
      "Todo",
      "",
      "",
      "",
      "",
      "",
      "ENG-1",
      "",
      "2026-01-04T03:04:05.000Z",
      "2026-01-05T03:04:05.000Z",
      "2026-01-05T00:00:00.000Z",
      "",
      "2026-01-06T00:00:00.000Z",
      "",
      "",
      "",
      "elsewhere.png",
      "https://blob.example/x.png",
      "http://localhost:23817/acme/issue/ENG-2",
    ]);
    expect(parseCsv(text(files, "attachments.csv")).map((cells) => cells.join("|"))).toEqual([
      "Issue|Name|Kind|Path|Size|Content Type",
      "ENG-1|spec.png|file|attachments/ENG-1/spec.png|3|image/png",
      "ENG-1|spec.png|file|attachments/ENG-1/spec (2).png|2|image/png",
      "ENG-2|gone.pdf|missing||10|application/pdf",
      "ENG-2|elsewhere.png|file|https://blob.example/x.png|5|image/png",
      "ENG-1|Design|link|https://example.com/design|0|",
    ]);
    expect(text(files, "documents/web/spec.md")).toBe(
      "# Spec\n\n> Project: Web · Updated 2026-05-06\n\nHello **world**\n",
    );
    expect(text(files, "documents/web/spec (2).md")).toContain("Second");
    expect([...files.get("attachments/ENG-1/spec.png")!]).toEqual([1, 2, 3]);
    expect([...files.get("attachments/ENG-1/spec (2).png")!]).toEqual([9, 9]);
    expect(JSON.parse(text(files, "export.json"))).toMatchObject({
      format: "linear-export",
      version: 1,
      team: { key: "ENG", workspace: "acme" },
      issues: 2,
      files: 2,
      missingFiles: 1,
      truncated: false,
    });
  });

  it("reads what the CSV export reads: open issues, capped, and only their files and links", async () => {
    await build();

    expect(db.issue.findMany.mock.calls[0]![0].where).toEqual({
      teamId: "t1",
      archivedAt: null,
    });
    expect(db.issue.findMany.mock.calls[0]![0].take).toBe(20_001);
    expect(db.attachment.findMany.mock.calls[0]![0].where).toEqual({
      issueId: { in: ["i1", "i2"] },
    });
    expect(db.issueLink.findMany.mock.calls[0]![0].where).toEqual({
      issueId: { in: ["i1", "i2"] },
    });
    expect(storage.openObject).toHaveBeenCalledTimes(3);
  });

  it("includes archived issues when asked, and says when the cap was hit", async () => {
    await build({ includeArchived: true });

    expect(db.issue.findMany.mock.calls[0]![0].where).toEqual({ teamId: "t1" });

    db.issue.findMany.mockResolvedValue(
      Array.from({ length: 20_001 }, (_, number) => ({
        ...ISSUES[1]!,
        id: `i${number}`,
        number,
        parent: null,
      })),
    );
    const { summary } = await build();

    expect(summary.issues).toBe(20_000);
    expect(summary.truncated).toBe(true);
  });

  it("still exports a document whose project is gone, under a plain folder", async () => {
    db.document.findMany.mockResolvedValue([
      {
        title: "Orphan",
        body: "Kept",
        updatedAt: at("2026-05-08T07:08:09.000Z"),
        project: null,
      },
    ]);

    const { bytes, summary } = await build();

    expect(summary.documents).toBe(1);
    expect(text(readZip(bytes), "documents/untitled-project/orphan.md")).toBe(
      "# Orphan\n\n> Project: Untitled project · Updated 2026-05-08\n\nKept\n",
    );
  });
});