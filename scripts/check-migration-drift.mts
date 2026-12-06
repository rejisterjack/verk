import { isExpectedMigrationDrift } from "../lib/migration-drift";

const processResult = Bun.spawn(
  [
    "bunx",
    "prisma",
    "migrate",
    "diff",
    "--from-config-datasource",
    "--to-schema",
    "prisma/schema.prisma",
    "--exit-code",
  ],
  { stdout: "pipe", stderr: "pipe" },
);

const [exitCode, stdout, stderr] = await Promise.all([
  processResult.exited,
  new Response(processResult.stdout).text(),
  new Response(processResult.stderr).text(),
]);

if (exitCode === 0) {
  console.info("Migration drift check passed.");
  process.exit(0);
}

if (exitCode === 2 && isExpectedMigrationDrift(stdout)) {
  console.info(
    "Migration drift check passed with the expected externally managed pgvector HNSW index.",
  );
  process.exit(0);
}

process.stderr.write(stderr);
process.stderr.write(stdout);
process.exit(exitCode || 1);
