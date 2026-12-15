import { describe, expect, it } from "vitest";

import {
  buildContentSecurityPolicy,
  buildSecurityHeaders,
} from "@/lib/security-headers.mjs";

function header(isDev: boolean, key: string) {
  return buildSecurityHeaders(isDev).find((item) => item.key === key);
}

const NONCE = "dGVzdC1ub25jZQ==";

function policy(isDev: boolean) {
  return buildContentSecurityPolicy(isDev, NONCE);
}

/** One directive of the policy, e.g. `script-src 'self' 'nonce-…'`. */
function directive(isDev: boolean, name: string) {
  return (
    policy(isDev)
      .split("; ")
      .find((part) => part.startsWith(`${name} `)) ?? ""
  );
}

describe("buildSecurityHeaders", () => {
  it("omits HSTS on a development server", () => {
    expect(header(true, "Strict-Transport-Security")).toBeUndefined();
  });

  it("sends HSTS in production", () => {
    expect(header(false, "Strict-Transport-Security")?.value).toBe(
      "max-age=31536000; includeSubDomains; preload",
    );
  });

  it("never sets the CSP statically: it is built per request with a nonce", () => {
    for (const isDev of [true, false]) {
      expect(header(isDev, "Content-Security-Policy")).toBeUndefined();
    }
  });

  it("always sends the framing and content-type headers", () => {
    for (const isDev of [true, false]) {
      expect(header(isDev, "X-Frame-Options")?.value).toBe("DENY");
      expect(header(isDev, "X-Content-Type-Options")?.value).toBe("nosniff");
      expect(
        buildSecurityHeaders(isDev).some((item) => item.key === "X-Powered-By"),
      ).toBe(false);
    }
  });
});

describe("buildContentSecurityPolicy", () => {
  it("allows scripts only through the per-request nonce and what they go on to load", () => {
    for (const isDev of [true, false]) {
      const scripts = directive(isDev, "script-src");

      expect(scripts).toContain(`'nonce-${NONCE}'`);
      expect(scripts).toContain("'strict-dynamic'");
      expect(scripts).not.toContain("'unsafe-inline'");
      expect(scripts).toContain("https://www.clarity.ms");
      expect(scripts).not.toContain("https://evil.example");
    }
    expect(directive(true, "script-src")).toContain("'unsafe-eval'");
    expect(directive(false, "script-src")).not.toContain("'unsafe-eval'");
  });

  it("frames only the embed providers, and is never framed itself", () => {
    expect(directive(false, "frame-src")).toBe(
      "frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://www.loom.com https://www.figma.com",
    );
    expect(directive(false, "frame-ancestors")).toBe(
      "frame-ancestors 'none'",
    );
  });

  it("keeps inline styles and the same-origin service worker, and allows no plugins", () => {
    expect(directive(false, "style-src")).toBe("style-src 'self' 'unsafe-inline'");
    expect(directive(false, "worker-src")).toBe("worker-src 'self'");
    expect(directive(false, "object-src")).toBe("object-src 'none'");
  });

  it("refuses to build a nonce-less policy", () => {
    expect(() => buildContentSecurityPolicy(false, "")).toThrow();
  });
});
