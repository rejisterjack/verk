const EXPECTED_PGVECTOR_DRIFT = [
  "[*] Changed the `SearchDocument` table",
  "[-] Removed index on columns (embedding)",
];

/**
 * Prisma cannot model indexes on Unsupported fields such as pgvector columns.
 * Accept only the explicitly managed HNSW index difference and reject all other drift.
 */
export function isExpectedMigrationDrift(output: string) {
  const differences = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^\[[*+~-]\]/.test(line));

  return (
    differences.length === EXPECTED_PGVECTOR_DRIFT.length &&
    differences.every(
      (difference, index) => difference === EXPECTED_PGVECTOR_DRIFT[index],
    )
  );
}
