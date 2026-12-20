import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  buildSchema,
  isObjectType,isInputObjectType,isInterfaceType,
  parse,
  validate,
  type GraphQLSchema,
} from "graphql";
import { beforeAll, describe, expect, it } from "vitest";

import {linearSchema} from "@/lib/graphql/linear/schema";
import { LINEAR_DOCUMENTS } from "@/lib/import/linear-documents";

/**
 * The importer's contract with Linear, checked with no key and no network. The schema is
 * Linear's own, pinned by digest under `tests/fixtures/linear/` (its README has the
 * revision and the way to re-pin). Four of the seven documents were refused by that schema
 * while every mocked test passed, and a real import stopped at the first of them. Static
 * validation checks names and types only. The deployed API can differ from the published
 * schema, so a read-only run against the intended workspace is still needed before a
 * migration.
 */

const FIXTURES = join(process.cwd(), "tests", "fixtures", "linear");

/** The SHA-256 of the pinned schema. Another file is another contract: re-pin it on purpose. */
const PINNED_SHA256 =
  "c9392e267aef8f743afbbcf6113001612f877e436b7917149c9381c61cba481c";

/** The importer's own modules, where a document written inline would be sent unvalidated. */
function importerSources(): { file: string; source: string }[] {
  const names = (dir: string, keep: (name: string) => boolean) =>
    readdirSync(join(process.cwd(), dir)).filter(
      (name) => name.endsWith(".ts") && keep(name),
    );

  return [
    ...names("lib/import", (name) => name !== "linear-documents.ts"),
    ...names("lib/services", (name) => name.startsWith("import")),
  ].map((file) => {
    const dir = file.startsWith("import") ? "lib/services" : "lib/import";

    return {
      file: `${dir}/${file}`,
      source: readFileSync(join(process.cwd(), dir, file), "utf8"),
    };
  });
}

describe("the pinned Linear schema", () => {
  it("is byte for byte the schema the importer was checked against", () => {
    const digest = createHash("sha256")
      .update(readFileSync(join(FIXTURES, "schema.graphql")))
      .digest("hex");

    expect(digest).toBe(PINNED_SHA256);
  });
});

/**
 * Where Verk's Linear-shaped schema differs from the pinned Linear schema, each with its effect on
 * a Linear client and the package that owns it. The check is a ratchet: a difference that is not
 * in this table fails the gate, and a difference that is later aligned must be removed from it.
 * Nothing here is a compatibility claim — it is the list D28 has to close, or to keep on purpose
 * and document.
 */
const KNOWN_DIFFERENCES: Record<string, string> = {
  // A Linear client never sends these: Verk additions to an input Linear has, for its own model.
  "CustomerCreateInput.teamId": "a Verk customer is created for a team (D24)",
  "CustomerNeedCreateInput.projectId": "a need can be linked to a project (D24)",
  "CustomerNeedUpdateInput.projectId": "a need can be linked to a project (D24)",
  "InitiativeCreateInput.parentId": "initiatives nest (D21)",
  "InitiativeUpdateInput.parentId": "initiatives nest (D21)",
  "ProjectCreateInput.initiativeIds": "a project sits under several initiatives (D21)",
  "ProjectUpdateInput.initiativeIds": "a project sits under several initiatives (D21)",
  // A Linear client never reads these: Verk additions to an output type.
  "Comment.sourceAuthorName": "an imported comment is credited to someone without an account, by name (ADR 0022)",
  "Reaction.sourceAuthorName": "an imported reaction is credited to someone without an account, by name (ADR 0022)",
  "ReleaseNote.content": "a release note carries a body (D25)",
  "Release.owner": "a release has an owner (D25)",
  // A Linear client never passes these: Verk adds a `filter` argument to a field Linear has without one.
  "Initiative.initiativeUpdates(filter)": "D28",
  "Project.initiatives(filter)": "D28",
  "Project.projectUpdates(filter)": "D28",
  "ReleasePipeline.stages(filter)": "D28",
  "ReleasePipeline.releases(filter)": "D28",
  "ReleaseStage.releases(filter)": "D28",
  // A Linear client may send null here, and Verk refuses it.
  "ProjectMilestoneFilter.name": "Linear's comparator is nullable (D28)",
  "ProjectMilestoneFilter.project": "Linear's filter is nullable (D28)",
  "InitiativeFilter.id": "Linear takes an entity identifier (D28)",
  "CustomerNeedFilter.customer": "Linear's filter is nullable (D28)",
  "CustomerNeedCreateInput.customerId": "Linear's is optional (D28)",
  // Linear takes `hash` or `id`, either optional; Verk requires `id` and has no `hash`.
  "Query.comment(id)": "D28",
};

describe("the documents the Linear importer sends", () => {
  let schema: GraphQLSchema;

  beforeAll(() => {
    schema = buildSchema(readFileSync(join(FIXTURES, "schema.graphql"), "utf8"));
  });

  it("differs from the pinned schema only where it says so",()=>{
    const drift=new Set<string>();
    const detail:string[]=[];
    for(const t of Object.values(linearSchema.getTypeMap())){
      if(t.name.startsWith("__") || !(isObjectType(t) || isInputObjectType(t) || isInterfaceType(t)))continue;
      const pinned=schema.getType(t.name);
      if(!(isObjectType(pinned)||isInputObjectType(pinned)||isInterfaceType(pinned))){drift.add(t.name);detail.push(`${t.name}: no such type in Linear`);continue;}
      for(const field of Object.values(t.getFields())){
        const source=pinned.getFields()[field.name];
        const path=t.name+"."+field.name;
        if(String(field.type)!==String(source?.type)){
          drift.add(path);
          detail.push(`${path}: Linear ${source?.type??"has no such field"}, Verk ${field.type}`);
        }
        if("args" in field && source && "args" in source){
          for(const arg of field.args){
            const target=source.args.find(a=>a.name===arg.name);
            if(String(target?.type)!==String(arg.type)){
              drift.add(path+"("+arg.name+")");
              detail.push(`${path}(${arg.name}): Linear ${target?.type??"has no such argument"}, Verk ${arg.type}`);
            }
          }
        }
      }
    }
    // Anything new fails with the reason shown; anything aligned must leave the table.
    expect([...drift].filter(d=>!(d in KNOWN_DIFFERENCES)),detail.join("\n")).toEqual([]);
    expect(Object.keys(KNOWN_DIFFERENCES).filter(d=>!drift.has(d)),"now matches Linear: remove it from KNOWN_DIFFERENCES").toEqual([]);
  });

  for (const [name, document] of Object.entries(LINEAR_DOCUMENTS)) {
    it(`${name} validates against it`, () => {
      const errors = validate(schema, parse(document));

      expect(errors.map((error) => error.message)).toEqual([]);
    });
  }

  it("all live in the one module this suite reads", () => {
    // The pages test proves each fetcher sends one of the documents above. This catches a
    // document that was written inline and never registered: an operation at the start of a
    // multi-line template literal, which inline code in a comment never is.
    const inline: string[] = [];

    for (const { file, source } of importerSources()) {
      for (const match of source.matchAll(/`((?:[^`\\]|\\.)*)`/gs)) {
        if (/^\n\s*(query|mutation)\b/.test(match[1]!)) inline.push(file);
      }
    }

    expect(inline).toEqual([]);
  });
});
