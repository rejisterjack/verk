import { SQL } from "bun";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { behaviorProbes, compare, migrations, referenceColumns, referenceRawSql, targetChecks } from "./compare-schema.mts";

const raw = process.env.VERK_TEST_DATABASE_URL;
if (!raw) throw new Error("Set VERK_TEST_DATABASE_URL for a disposable local verk_test database");
const url = new URL(raw);
if (!["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/verk_test" ||
    [...url.searchParams.keys()].some(k => k !== "sslmode")) {
  throw new Error("PostgreSQL comparison requires localhost/verk_test");
}
const directory = resolve(import.meta.dir, "../crates/db/postgres");
const files = readdirSync(directory).filter(name => /^\d+_.*\.sql$/.test(name)).sort();
const registration = readFileSync(resolve(directory, "../src/pool.rs"), "utf8");
const registered = [...registration.matchAll(/include_str!\("\.\.\/postgres\/([^"]+\.sql)"\)/g)].map(m => m[1]);
if (!files.length || JSON.stringify(files) !== JSON.stringify(registered)) {
  throw new Error("PostgreSQL files and registered migrations differ");
}
const client = new SQL(raw, { max: 1 });
const schema = "test_inventory_" + crypto.randomUUID().replaceAll("-", "");
const expected = referenceColumns();
const {inventory,problems}=compare(migrations);
if (problems.length) throw new Error(problems.join(", "));
const rawChecks=referenceRawSql();
const rollback = new Error("Inventory complete");
try {
  await client.begin(async tx => {
    await tx.unsafe("CREATE SCHEMA " + schema);
    await tx.unsafe("SET LOCAL search_path TO " + schema + ", pg_catalog");
    for (const name of files) {
      await tx.unsafe(readFileSync(resolve(directory, name), "utf8")).simple();
    }
    const actual = await tx`SELECT table_name, column_name, data_type, is_nullable, column_default
      FROM information_schema.columns WHERE table_schema = ${schema}`;
    const fields = new Map(actual.map(row => [row.table_name + "." + row.column_name, row]));
    const differences: string[] = [];
    for (const { table, name, type, required } of expected) {
      const key = table + "." + name;
      const field = fields.get(key);
      if (!field || field.data_type !== type || (field.is_nullable === "NO") !== required) {
        differences.push(key + " expected " + type + (required ? " required" : " nullable"));
      }
      const rawDefault = inventory.defaults.get(key);
      const dbDefault = field?.column_default as string | null;
      // The wire format uses UTC epoch milliseconds, plus one native boolean.
      const normalized = dbDefault === null ? null : dbDefault
        ?.replace(/::text$/, "").replace(/^\((-?\d+)\)$/, "$1")
        .replace(/^false$/, "0").replace(/^true$/, "1");
      if (rawDefault?.startsWith("CAST((julianday")) {
        if (normalized?.replace(/[()\s]/g,"").toLowerCase() !== "extractepochfromclock_timestamp*1000::numeric::bigint")
          differences.push(key + " timestamp " + normalized);
      } else if (rawDefault !== normalized) {
        differences.push(key+" default "+normalized+" expected "+rawDefault);
      }
    }
    const indexes = await tx`SELECT t.relname AS name, i.indisunique AS uq, i.indisprimary AS pk,
        (SELECT string_agg(a.attname,',' ORDER BY k.ord) FROM unnest(i.indkey) WITH ORDINALITY k(n,ord)
          JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.n WHERE k.ord<=i.indnkeyatts) AS fields
        FROM pg_index i JOIN pg_class t ON t.oid=i.indrelid
        WHERE t.relnamespace=current_schema()::regnamespace AND i.indisvalid
          AND i.indpred IS NULL AND i.indexprs IS NULL`;
    for (const [name,fields] of inventory.primary) {
      if ((indexes.find(i=>i.name===name && i.pk)?.fields ?? "") !== fields) differences.push(name+" primary "+fields);
    }
    for (const {name,fields,unique} of inventory.indexes) {
      if (!indexes.some(i=>i.name===name && i.uq===unique && i.fields===fields)) differences.push(name+" index "+fields);
    }
    const fks = await tx`SELECT t.relname AS name, r.relname AS target,
        c.confupdtype::text AS upd, c.confdeltype::text AS del,
        (SELECT string_agg(a.attname,',' ORDER BY k.ord) FROM unnest(c.conkey) WITH ORDINALITY k(n,ord)
          JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.n) AS src,
        (SELECT string_agg(a.attname,',' ORDER BY k.ord) FROM unnest(c.confkey) WITH ORDINALITY k(n,ord)
          JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum=k.n) AS dest
        FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_class r ON r.oid=c.confrelid
        WHERE c.connamespace=current_schema()::regnamespace AND c.contype='f' AND c.convalidated`;
    const actions:Record<string,string> = {"SET NULL":"n","CASCADE":"c","RESTRICT":"r","NO ACTION":"a"};
    for (const {name,from,to,base,remove} of inventory.relations) {
      if (!fks.some(k=>k.name===name && k.src===from && k.dest===to && k.target===base && k.upd==="c" && k.del===actions[remove]))
        differences.push(name+" relation "+from+" -> "+base+" "+remove);
    }
    const checks = await tx`SELECT t.relname AS name, pg_get_constraintdef(c.oid) AS def
        FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
        WHERE c.connamespace=current_schema()::regnamespace AND c.contype='c' AND c.convalidated`;
    const normalize = (s:string) => s.replace(/::(integer|text)/g,"").replace(/[\s"()]/g,"");
    const hasCheck = (table:string, expression:string) =>
      checks.some(c=>c.name===table && normalize(c.def)===normalize("CHECK "+expression));
    for (const [key,variants] of inventory.enums) {
      const [table,col] = key.split(".");
      if (!hasCheck(table,col+"=ANYARRAY["+variants.map(v=>"'"+v+"'").join(",")+"]"))
        differences.push(key+" enum");
    }
    if (!hasCheck("ProjectDependency","projectId<>dependsOnId")) differences.push("Self dependency");
    for (const [name,components] of Object.entries(targetChecks)) {
      const sum = components.map(k=>k==="type=EVIDENCE" ? "type='EVIDENCE'" : k+" IS NOT NULL").join("+");
      if (!hasCheck(name,sum+"=1")) differences.push(name+" exclusive target");
    }
    for (const probe of behaviorProbes) {
      await tx.unsafe("SAVEPOINT behavior_check");
      try {
        const result = await tx.unsafe(probe.sql);
        if (probe.error) differences.push("PostgreSQL accepted "+probe.sql);
        if (probe.count !== undefined && Number(result[0].n)!==probe.count) differences.push("Cascade "+probe.sql);
      } catch (error) {
        await tx.unsafe("ROLLBACK TO SAVEPOINT behavior_check");
        const failure = error as {errno?:string; code?:string};
        if (!probe.error || (failure.errno ?? failure.code)!==probe.error) throw error;
      }
      await tx.unsafe("RELEASE SAVEPOINT behavior_check");
    }
    if (expected.length !== 1374 || differences.length) {
      throw new Error("PostgreSQL schema differences (" + differences.length + ") " + differences.join(", "));
    }
    console.log(files.length, "registered migrations,", new Set(expected.map(c => c.table)).size,
      "reference models,", expected.length, "columns matched by name, storage type and nullability");
    console.log(inventory.primary.size, "primary-key definitions,", inventory.indexes.length, "indexes,", inventory.relations.length,
      "foreign keys with actions,", inventory.defaults.size, "defaults,", inventory.enums.size, "enum checks,", rawChecks.checks,
      "raw constraints and", rawChecks.partial,"reference partial indexes matched,", behaviorProbes.length,"runtime probes passed");
    throw rollback;
  });
} catch (error) {
  if (error !== rollback) throw error;
} finally {
  await client.close();
}
