import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import pg from "pg";

import { it, expect } from "vitest";

// Exercises the additive migrations on a real PostgreSQL with the extensions
// Verk needs. It runs when TEST_DATABASE_URL points at a throwaway database and
// is skipped otherwise, because the unit suite must not need a database. The
// SQL it checks is the specification for the Rust rewrite (docs/desktop-plan.md).

const url = process.env.TEST_DATABASE_URL;

it.skipIf(!url)("records custom columns, completion and reopening in the writer transaction", async () => {
  const client = new pg.Client({ connectionString: url });

  try {
    await client.connect();
    await client.query(`
CREATE TABLE "Issue" (id text primary key,"teamId" text,"workflowStatusId" text,status text,"archivedAt" timestamp);
CREATE TABLE "User" (id text primary key);
CREATE TABLE "Webhook" (id text primary key, events text[]);
CREATE TABLE "Notification" (id text primary key, "issueId" text, "userId" text);
INSERT INTO "Webhook" VALUES ('legacy', ARRAY['issue.updated']);
INSERT INTO "Notification" VALUES ('notice','i','u');
CREATE TYPE "NotificationType" AS ENUM ('MENTIONED');
CREATE TABLE "WorkflowStatus" (id text primary key, "teamId" text,name text,type text);
CREATE TABLE "IssueStateHistory" (id text primary key, "issueId" text references "Issue" on delete cascade, "sourceId" text, "stateId" text,name text,type text,"startedAt" timestamp,"endedAt" timestamp,unique("issueId","sourceId"));
`);
    for (const migration of [
      "20261219120000_personal_scheduling",
      "20261219130000_workflow_history",
      "20261219140000_webhook_subscriptions",
      "20261219150000_notification_archive",
    ])
      await client.query(
        readFileSync(
          "prisma/migrations/" + migration + "/migration.sql",
          "utf8",
        ),
      );
    await client.query(`
INSERT INTO "WorkflowStatus" values ('a','t','Doing','started'),('b','t','Review','started'),('c','t','Done','completed');
INSERT INTO "Issue" values ('i','t','a','IN_PROGRESS',null);
INSERT INTO "IssueStateHistory" values ('x','i','x','a','Doing','started','2026-01-01',null);
UPDATE "Issue" SET "workflowStatusId"='b';
UPDATE "Issue" SET "workflowStatusId"='b',status='IN_PROGRESS';
UPDATE "Issue" SET "archivedAt"=now();
UPDATE "Issue" SET "workflowStatusId"='c',status='DONE';
UPDATE "Issue" SET "workflowStatusId"='a',status='IN_PROGRESS';
`);
    await client.query(`BEGIN;
UPDATE "Issue" SET "workflowStatusId"='c',status='DONE';
ROLLBACK;
`);
    expect(
      (await client.query('select events, "resourceTypes" from "Webhook"')).rows,
    ).toEqual([{ events: ["issue.updated"], resourceTypes: [] }]);
    expect(
      (
        await client.query(
          'select id from "Notification" where "archivedAt" is null',
        )
      ).rows,
    ).toEqual([{ id: "notice" }]);
    const spans = (
      await client.query<{
        name: string;
        endedAt: Date | null;
        stateId: string;
        startedAt: Date;
      }>('select * from "IssueStateHistory" order by "startedAt"')
    ).rows;
    assert.deepEqual(spans.map((s) => s.name).sort(), [
      "Doing",
      "Doing",
      "Done",
      "Review",
    ]);
    assert.equal(spans.filter((s) => !s.endedAt).length, 1);
    assert.equal(spans.find((s) => !s.endedAt)!.stateId, "a");

    expect(spans.map((row) => row.name)).toEqual([
      "Doing",
      "Review",
      "Done",
      "Doing",
    ]);
    for (let index = 1; index < spans.length; index++)
      expect(spans[index - 1]!.endedAt).toEqual(spans[index]!.startedAt);
    await client.query(`INSERT INTO "User" VALUES ('u');
INSERT INTO "Reminder" (id,"userId","issueId","remindAt") VALUES ('r','u','i',now());
INSERT INTO "RecurringIssue" (id,"userId","issueId",frequency,anchor,"timeZone","nextAt","updatedAt") VALUES ('rule','u','i','DAILY',now(),'UTC',now(),now());
DELETE FROM "Issue" WHERE id='i';`);
    for (const table of ["Reminder", "RecurringIssue", "IssueStateHistory"]) {
      expect(
        (await client.query('select id from "' + table + '"')).rows,
      ).toHaveLength(0);
    }
  } finally {
    await client.end();
  }
}, 30000);