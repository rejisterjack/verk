import { AuthError } from "@/lib/errors";
import { fingerprint } from "@/lib/mcp/canonical";

/** How long a finished call may be replayed. */
const REPLAY_FOR_MS = 24 * 60 * 60 * 1000;
/** A call that never reported back is assumed dead after this, and its key is free again. */
const PENDING_FOR_MS = 2 * 60 * 1000;
/** Larger results are returned but not kept: replaying them is not worth the storage. */
const KEEP_UP_TO_BYTES = 256 * 1024;
/** Expired keys are swept by whoever stores next, now and then rather than every call. */
const SWEEP_ONE_CALL_IN = 25;

export type IdempotentOutcome<T> = { value: T; replayed: boolean };

/**
 * Runs `run` once per key, for one team and tool.
 *
 * - Same key, same arguments: the first result comes back without running.
 * - Same key, different arguments: refused, because a key names one request.
 * - Same key while the first call is still running: the caller is told to ask
 *   again. A reservation that has been pending far too long belongs to a call
 *   that died, and is taken over.
 * - A result `keep` refuses (a failure) is not remembered, so the key can be
 *   used to try again.
 */
export async function runIdempotent<T>(input: {
  scope: string;
  tool: string;
  key: string;
  args: unknown;
  run: () => Promise<T>;
  keep: (result: T) => boolean;
}): Promise<IdempotentOutcome<T>> {
  const { prisma } = await import("@/lib/db");
  const where = {
    teamId_tool_key: { teamId: input.scope, tool: input.tool, key: input.key },
  };
  const argsHash = fingerprint(input.args);
  const now = Date.now();

  const existing = await prisma.toolIdempotencyKey.findUnique({ where });

  if (existing) {
    if (existing.status === "done") {
      if (existing.expiresAt.getTime() > now) {
        if (existing.argsHash !== argsHash) {
          throw new AuthError(
            "This idempotencyKey was already used for a different request. Use a new key for a new request",
            "IDEMPOTENCY_KEY_REUSED",
            409,
          );
        }

        return { value: existing.result as T, replayed: true };
      }
      await forget(existing.id);
    } else if (now - existing.createdAt.getTime() < PENDING_FOR_MS) {
      throw inProgress();
    } else {
      await forget(existing.id);
    }
  }

  const reservation = await prisma.toolIdempotencyKey
    .create({
      data: {
        teamId: input.scope,
        tool: input.tool,
        key: input.key,
        argsHash,
        expiresAt: new Date(now + REPLAY_FOR_MS),
      },
    })
    .catch((error: unknown) => {
      // A second request with the same key got there first: it is the one running.
      if ((error as { code?: unknown }).code === "P2002") return null;
      throw error;
    });

  if (!reservation) throw inProgress();

  let value: T;

  try {
    value = await input.run();
  } catch (error) {
    await forget(reservation.id);
    throw error;
  }

  const stored = JSON.stringify(value ?? null);

  if (
    !input.keep(value) ||
    stored === undefined ||
    stored.length > KEEP_UP_TO_BYTES
  ) {
    await forget(reservation.id);
  } else {
    await prisma.toolIdempotencyKey.update({
      where: { id: reservation.id },
      data: { status: "done", result: JSON.parse(stored) },
    });
    if (Math.random() < 1 / SWEEP_ONE_CALL_IN) {
      await prisma.toolIdempotencyKey
        .deleteMany({ where: { expiresAt: { lt: new Date() } } })
        .catch(() => undefined);
    }
  }

  return { value, replayed: false };
}

async function forget(id: string) {
  const { prisma } = await import("@/lib/db");

  await prisma.toolIdempotencyKey
    .deleteMany({ where: { id } })
    .catch(() => undefined);
}

function inProgress() {
  return new AuthError(
    "A call with this idempotencyKey is still running. Ask again with the same key to get its result",
    "IDEMPOTENCY_IN_PROGRESS",
    409,
  );
}
