#!/usr/bin/env bun
/**
 * Removes test artifacts left behind by tests/e2e/*.spec.ts runs against the
 * suite''s own team (see tests/e2e/global-setup.ts; what the specs create is
 * name-prefixed "E2E"). Safe to run repeatedly; reports what it removed.
 * Context snapshots are audit rows and are deliberately left alone.
 *
 *   bun scripts/cleanup-e2e-artifacts.mts
 */
import { prisma } from "../lib/db";

const comments = await prisma.documentComment.deleteMany({
  where: { body: { startsWith: "E2E comment" } },
});
const pages = await prisma.document.deleteMany({
  where: { title: { startsWith: "E2E Page" } },
});
const spaces = await prisma.knowledgeSpace.deleteMany({
  where: { name: { startsWith: "E2E Space" } },
});
const phases = await prisma.projectPhase.deleteMany({
  where: { name: { startsWith: "E2E Phase" } },
});

process.stdout.write(
  `${JSON.stringify(
    {
      comments: comments.count,
      pages: pages.count,
      spaces: spaces.count,
      phases: phases.count,
    },
    null,
    2,
  )}\n`,
);

await prisma.$disconnect();