import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { fingerprint } from "@/lib/mcp/canonical";

/** How long a dry run may be acted on. */
export const PREVIEW_TTL_SECONDS = 10 * 60;

type Claim = {
  team: string;
  tool: string;
  /** The arguments the dry run was shown for. */
  args: string;
  /** Every row it would touch, each at the revision it was shown at. */
  rows: string;
  exp: number;
};

function key(): Buffer {
  const secret = process.env.AUTH_SECRET;

  if (!secret) {
    throw new Error("AUTH_SECRET is required to seal previews");
  }

  return createHash("sha256").update(`verk:preview:${secret}`).digest();
}

function sign(payload: string): string {
  return createHmac("sha256", key()).update(payload).digest("base64url");
}

/** Each row with the revision it is at now. */
export function pinsOf(rows: ReadonlyArray<{ id: string; revision: number }>) {
  return Object.fromEntries(rows.map((row) => [row.id, row.revision]));
}

export type Preview =
  | { ok: true; rows: string }
  | {
      ok: false;
      code: "PREVIEW_INVALID" | "PREVIEW_EXPIRED" | "PREVIEW_MISMATCH";
      message: string;
    };

/**
 * Seals a dry run: the team, the tool, the arguments, and a fingerprint of
 * every row at the revision it was shown. The token is short on purpose, so an
 * agent can send it back however many rows are involved.
 */
export function sealPreview(input: {
  teamId: string;
  tool: string;
  args: unknown;
  pins: Record<string, number>;
  now?: Date;
}): string {
  const claim: Claim = {
    team: input.teamId,
    tool: input.tool,
    args: fingerprint(input.args),
    rows: fingerprint(input.pins),
    exp:
      Math.floor((input.now ?? new Date()).getTime() / 1000) +
      PREVIEW_TTL_SECONDS,
  };
  const payload = Buffer.from(JSON.stringify(claim)).toString("base64url");

  return `${payload}.${sign(payload)}`;
}

/** Opens a token for one request. The rows it pins are compared by the caller. */
export function openPreview(
  token: string,
  input: { teamId: string; tool: string; args: unknown; now?: Date },
): Preview {
  const invalid: Preview = {
    ok: false,
    code: "PREVIEW_INVALID",
    message:
      "This is not a previewToken from this Verk. Call again with dryRun: true",
  };
  const [payload, signature, ...rest] = token.split(".");

  if (!payload || !signature || rest.length > 0) return invalid;
  const given = Buffer.from(signature);
  const wanted = Buffer.from(sign(payload));

  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return invalid;
  }

  let claim: Claim;

  try {
    claim = JSON.parse(Buffer.from(payload, "base64url").toString()) as Claim;
  } catch {
    return invalid;
  }
  if (claim.exp * 1000 <= (input.now ?? new Date()).getTime()) {
    return {
      ok: false,
      code: "PREVIEW_EXPIRED",
      message:
        "The preview has run out. Call again with dryRun: true and use the new previewToken",
    };
  }
  if (
    claim.team !== input.teamId ||
    claim.tool !== input.tool ||
    claim.args !== fingerprint(input.args)
  ) {
    return {
      ok: false,
      code: "PREVIEW_MISMATCH",
      message:
        "This previewToken was issued for a different request. Call again with dryRun: true with these arguments",
    };
  }

  return { ok: true, rows: claim.rows };
}
