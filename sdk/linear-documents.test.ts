import { expect, test } from "bun:test";
import { buildSchema, parse, validate } from "graphql";

test("Linear issue importer is valid against the pinned upstream schema", async () => {
  const root = import.meta.dir + "/../crates/services/";
  const schema = buildSchema(await Bun.file(root + "tests/fixtures/linear/schema.graphql").text());
  const query = parse(await Bun.file(root + "src/import_export/issues.graphql").text());
  expect(validate(schema, query).map((error) => error.message)).toEqual([]);
});
