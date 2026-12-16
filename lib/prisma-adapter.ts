import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * Neon’s driver speaks HTTP or its own WebSocket proxy, so only a `neon.tech` host
 * gets it. Every other reachable host is a TCP Postgres — localhost in development,
 * a compose service name, a VM, a managed database — and takes the `pg` adapter.
 */
export function usesDirectPostgres(connectionString: string) {
  try {
    const host = new URL(connectionString).hostname;

    return host !== "neon.tech" && !host.endsWith(".neon.tech");
  } catch {
    return false;
  }
}

export function createPrismaAdapter(connectionString: string) {
  if (usesDirectPostgres(connectionString)) {
    return new PrismaPg(connectionString);
  }

  return new PrismaNeon({ connectionString });
}
