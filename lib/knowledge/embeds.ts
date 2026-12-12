/**
 * Embeddable media for knowledge pages. Markdown has no native embed syntax, so
 * an embed serializes as an image whose alt text is the sentinel `embed`
 * (`![embed](https://www.youtube-nocookie.com/embed/…)`): portable — the URL
 * stays visible and clickable anywhere else — and unambiguous for the editor,
 * which claims that token before the image node does.
 *
 * Only known providers become iframes; anything else stays an ordinary link.
 */

export type EmbedProvider = "youtube" | "vimeo" | "loom" | "figma";

export type ResolvedEmbed = { provider: EmbedProvider; src: string };

/** The alt-text sentinel that marks an image as an embed. */
export const EMBED_ALT = "embed";

type Rule = {
  provider: EmbedProvider;
  match: (url: URL) => string | null;
  build: (id: string) => string;
};

const RULES: Rule[] = [
  {
    provider: "youtube",
    match: (url) => {
      const host = url.hostname.replace(/^www\./, "");
      const id =
        /(?:youtube\.com\/(?:watch|shorts\/|live\/|embed\/)|youtu\.be\/|music\.youtube\.com\/watch|youtube-nocookie\.com\/embed\/)/i.test(
          `${host}${url.pathname}`,
        )
          ? (url.searchParams.get("v") ??
            url.pathname.split("/").filter(Boolean).pop() ??
            null)
          : null;

      return id && /^[\w-]{6,}$/.test(id) ? id : null;
    },
    build: (id) => `https://www.youtube-nocookie.com/embed/${id}`,
  },
  {
    provider: "vimeo",
    match: (url) =>
      /(^|\.)vimeo\.com$/i.test(url.hostname)
        ? (url.pathname.match(/(?:video\/)?(\d{3,})/)?.[1] ?? null)
        : null,
    build: (id) => `https://player.vimeo.com/video/${id}`,
  },
  {
    provider: "loom",
    match: (url) =>
      /(^|\.)loom\.com$/i.test(url.hostname)
        ? (url.pathname.match(/\/(?:share|embed)\/([\w-]+)/)?.[1] ?? null)
        : null,
    build: (id) => `https://www.loom.com/embed/${id}`,
  },
  {
    provider: "figma",
    match: (url) =>
      /(^|\.)figma\.com$/i.test(url.hostname)
        ? (url.pathname.match(
            /\/(file|proto|board|design|embed)\/[\w-]+(?:\/[^\s]*)?/,
          )?.[0] ?? null)
        : null,
    build: (path) =>
      `https://www.figma.com/embed?url=${encodeURIComponent(
        `https://www.figma.com${path}`,
      )}`,
  },
];

/**
 * The embeddable form of a URL, or null when the URL is not an https address
 * of a known provider. Input may be a watch/share URL or already-embeddable.
 */
export function embedUrlFor(raw: string): ResolvedEmbed | null {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;

  for (const rule of RULES) {
    const id = rule.match(url);

    if (id) return { provider: rule.provider, src: rule.build(id) };
  }

  return null;
}

/** True when an image alt text marks it as an embed. */
export function isEmbedAlt(alt: string | null | undefined): boolean {
  return alt === EMBED_ALT;
}
