import { createHmac } from "node:crypto";

export function signWebhookBody(secret: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

/** The bare hex HMAC-SHA256 of the body: the form Linear sends in `Linear-Signature`. */
export function signWebhookBodyHex(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/**
 * Every header a delivery carries. The `X-Verk-*` set goes to every hook. A hook that asked for
 * Linear's format also gets Linear's delivery, event, signature and timestamp headers,
 * so a receiver written for Linear verifies the body without changes. `Linear-Event` is the
 * envelope's `type` (Issue, Comment, ...), as Linear sends it.
 */
export function webhookHeaders(input: {
  format: string;
  secret: string;
  body: string;
  event: string;
  deliveryId: string;
  linearType?: string | null;
  timestamp?: number;
}): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Verk-Event": input.event,
    "X-Verk-Delivery": input.deliveryId,
    "X-Verk-Signature": signWebhookBody(input.secret, input.body),
  };

  if (input.format === "linear") {
    if (input.timestamp !== undefined)
      headers["Linear-Timestamp"] = String(input.timestamp);
    headers["Linear-Delivery"] = input.deliveryId;
    headers["Linear-Signature"] = signWebhookBodyHex(input.secret, input.body);
    if (input.linearType) headers["Linear-Event"] = input.linearType;
  }

  return headers;
}
