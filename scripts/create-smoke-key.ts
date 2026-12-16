import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";

import { PrismaClient } from "../lib/generated/prisma/client";
import { createPrismaAdapter } from "../lib/prisma-adapter";

/**
 * Prints a new MEMBER API key for one member of one team, and nothing else:
 * the database is never seeded.
 *
 * Usage: bun scripts/create-smoke-key.ts <team-slug> <member-email>
 */
const [teamSlug = "", email = ""] = process.argv.slice(2);

if (!teamSlug || !email) {
  console.error(
    "usage: bun scripts/create-smoke-key.ts <team-slug> <member-email>",
  );
  process.exit(1);
}

const adapter = createPrismaAdapter(process.env.DATABASE_URL!);
const prisma = new PrismaClient({ adapter });

async function main() {
  const secret = `verk_${randomBytes(24).toString("hex")}`;
  const prefix = secret.slice(0, 12);
  const keyHash = createHash("sha256").update(secret).digest("hex");
  const team = await prisma.team.findUnique({ where: { slug: teamSlug } });
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
  });

  if (!team || !user) {
    throw new Error(
      `no team "${teamSlug}" or member "${email}" in this database`,
    );
  }
  await prisma.apiKey.create({
    data: {
      teamId: team.id,
      name: "smoke",
      prefix,
      keyHash,
      createdById: user.id,
    },
  });
  process.stdout.write(secret);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
