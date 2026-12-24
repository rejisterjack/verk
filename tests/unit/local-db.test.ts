// @vitest-environment node
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { startLocalDatabase } from "@/lib/local-db/server";

let database: Awaited<ReturnType<typeof startLocalDatabase>>;

beforeAll(async () => {
  database = await startLocalDatabase({ port: 0 });
}, 60_000);

afterAll(async () => {
  await database.close();
});

async function connect() {
  const client = new pg.Client({ connectionString: database.url });

  await client.connect();

  return client;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it("keeps one connection's exchange whole while another one queries", async () => {
  const a = await connect();
  const b = await connect();
  const rows: string[][] = [];

  // Parse first, the rest later: the gap another connection must not fill.
  const done = new Promise<void>((resolve, reject) => {
    a.query({
      // Not async: `pg` reads any returned value, a promise too, as an error.
      submit(connection: pg.Connection) {
        connection.parse(
          { text: "select 'A' as v, $1::text", name: "", types: [] },
          true,
        );
        setTimeout(() => {
          connection.bind({ values: ["from-a"] }, true);
          connection.describe({ type: "P", name: "" }, true);
          connection.execute({ portal: "", rows: "0" }, true);
          connection.sync();
        }, 100);
      },
      handleRowDescription() {},
      handleDataRow: (message: { fields: Buffer[] }) =>
        rows.push(message.fields.map(String)),
      handleCommandComplete() {},
      handleError: reject,
      handleReadyForQuery: () => resolve(),
    } as unknown as pg.Submittable);
  });

  await wait(30);
  const other = await b.query("select 'B' as v, $1::text as p", ["from-b"]);
  await done;

  expect(rows).toEqual([["A", "from-a"]]);
  expect(other.rows).toEqual([{ v: "B", p: "from-b" }]);
  await Promise.all([a.end(), b.end()]);
});

it("holds other connections until a transaction ends", async () => {
  const a = await connect();
  const b = await connect();

  await a.query("create table t (n int)");
  await a.query("begin");
  await a.query("insert into t values (1)");

  let seen: number | undefined;
  const reading = b
    .query("select count(*)::int as n from t")
    .then((result) => (seen = result.rows[0].n));

  await wait(100);
  expect(seen).toBeUndefined();
  await a.query("rollback");
  await reading;
  expect(seen).toBe(0);
  await Promise.all([a.end(), b.end()]);
});

it("reports a failed statement and carries on", async () => {
  const a = await connect();

  await expect(a.query("select $1::bigint", ["nope"])).rejects.toMatchObject({
    code: "22P02",
  });

  const result = await a.query("select $1::text as v", ["still here"]);

  expect(result.rows[0].v).toBe("still here");
  await a.end();
});

it("rolls back when a client vanishes inside a transaction", async () => {
  const a = await connect();
  const b = await connect();

  await a.query("create table u (n int)");
  await a.query("begin");
  await a.query("insert into u values (1)");
  await a.end();

  const result = await b.query("select count(*)::int as n from u");

  expect(result.rows[0].n).toBe(0);
  await b.end();
});