/**
 * Response headers applied to every path. HSTS is production-only so a local HTTP server cannot be cached as HTTPS-only.
 *
 * The Content-Security-Policy is deliberately NOT in this list. It carries a per-request nonce, so
 * `proxy.ts` builds it per document with `buildContentSecurityPolicy`. A static policy set here as
 * well would be intersected with the per-request one by the browser, and its script rules would
 * undo the nonce (a second policy without the nonce forbids exactly the scripts the nonce allows).
 */
export function buildSecurityHeaders(isDev) {
  return [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-DNS-Prefetch-Control", value: "on" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=()",
    },
    ...(isDev
      ? []
      : [
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains; preload",
          },
        ]),
  ];
}

/** The hosts the knowledge editor may embed. Anything else stays a plain link. */
const EMBED_FRAME_SOURCES = [
  "https://www.youtube-nocookie.com",
  "https://player.vimeo.com",
  "https://www.loom.com",
  "https://www.figma.com",
];

/**
 * The Content-Security-Policy for one document. `nonce` is fresh for every request
 * (`proxy.ts`); Next.js reads it back from the request and puts it on every script it
 * emits, so scripts need no `'unsafe-inline'`. `'strict-dynamic'` then lets those scripts
 * load the app's lazy chunks and third-party tags (Clarity) without listing each one.
 */
export function buildContentSecurityPolicy(isDev, nonce) {
  if (!nonce) {
    throw new Error(
      "buildContentSecurityPolicy needs the per-request nonce from proxy.ts",
    );
  }

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    // react-aria and the editors size things with inline style attributes. Style
    // injection cannot execute script, so this one keeps 'unsafe-inline'.
    "style-src 'self' 'unsafe-inline'",
    `frame-src ${EMBED_FRAME_SOURCES.join(" ")}`,
    "worker-src 'self'",
    // Clarity's hosts are listed for browsers without 'strict-dynamic'; modern ones
    // trust the tag because the nonce'd bootstrap script inserted it.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${
      isDev ? " 'unsafe-eval'" : ""
    } https://www.clarity.ms https://scripts.clarity.ms`,
    "connect-src 'self' https: wss:",
  ].join("; ");
}
