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

describe("the documents the Linear importer sends", () => {
  let schema: GraphQLSchema;

  beforeAll(() => {
    schema = buildSchema(readFileSync(join(FIXTURES, "schema.graphql"), "utf8"));
  });

  it("keeps each exposed workspace field and argument compatible with its source type",()=>{
    const drift:string[]=[];
    for(const t of Object.values(linearSchema.getTypeMap())){
      if(t.name.startsWith("__") || !(isObjectType(t) || isInputObjectType(t) || isInterfaceType(t)))continue;
      const pinned=schema.getType(t.name);
      if(!(isObjectType(pinned)||isInputObjectType(pinned)||isInterfaceType(pinned))){drift.push(t.name);continue;}
      for(const field of Object.values(t.getFields())){
        const source=pinned.getFields()[field.name];
        const path=t.name+"."+field.name;
        if(String(field.type)!==String(source?.type))drift.push(path+" expected "+source?.type+" received "+field.type);
        if("args" in field && source && "args" in source){
          for(const arg of field.args){
            const target=source.args.find(a=>a.name===arg.name);
            if(String(target?.type)!==String(arg.type))drift.push(path+"("+arg.name+")");
          }
        }
      }
    }
    expect(drift).toEqual([]);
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
