import { createHash } from "node:crypto";

import {
  fetchLinearFile,
  isLinearFile,
  linearFileName,
  type LinearAttachmentNode,
} from "@/lib/import/linear-files";
import {
  objectStorageConfigured,
  putObject,
  storageUnavailableMessage,
} from "@/lib/object-storage";

/**
 * A picture Linear stores inside a text: the `![alt](address)` form of an image pasted into a
 * description or a comment. It is part of the words, not an attachment, so it is brought over
 * for its own sake and the text is pointed at the stored copy (AT-01). A picture hosted
 * somewhere else is left where it is: it is not Linear's to move.
 */
const INLINE_PICTURE =
  /(?:!\[[^\]]*\]\(|<(?:linear-image|img)\b[^>]*?\bsrc=["'])(https:\/\/[^\s)"'>]+)/gi;

/** The most pictures one text brings over; any others are said, not fetched. */
export const MAX_INLINE_PICTURES = 50;

/** The pictures Linear stores inside a text, each address once. */
export function inlineMedia(text: string): LinearAttachmentNode[] {
  const seen = new Set<string>();
  const pictures: LinearAttachmentNode[] = [];

  for (const match of text.matchAll(INLINE_PICTURE)) {
    const url = match[1]!;

    if (seen.has(url) || !isLinearFile({ url })) continue;
    seen.add(url);
    pictures.push({ url });
  }

  return pictures;
}

/**
 * A name for a stored picture that no other picture shares, even one whose address ends the
 * same way. The extension is kept, so the file is served as the kind of image it is.
 */
export function inlineMediaName(url: string): string {
  const digest = createHash("sha256").update(url).digest("hex").slice(0, 16);
  const base = linearFileName({ url });
  const dot = base.lastIndexOf(".");

  return dot > 0
    ? `${base.slice(0, dot)}-${digest}${base.slice(dot)}`
    : `${base}-${digest}`;
}

/** The text with each stored picture's address where Linear's was, everywhere it occurred. */
export function pointAtStored(
  text: string,
  stored: ReadonlyMap<string, string>,
): string {
  let out = text;

  for (const [linear, url] of stored) out = out.split(linear).join(url);

  return out;
}

/** What the importer keeps of a run, as far as pictures inside a text are concerned. */
export type ImportedMedia = {
  name: string;
  contentType: string;
  contentHash: string;
  size: number;
  url: string;
};

export type MediaReport = {
  errors?: string[];
  /** Said once: pictures stayed on Linear because this deployment has no object storage. */
  inlineMediaNeedStorage?: boolean;
};

/**
 * The pictures Linear stores inside a text, brought into object storage so the text keeps
 * reading after the move (AT-01). They are kept apart from attachment files. Without a store
 * the addresses stay as they are and the report says so once; a picture that cannot be fetched
 * stays on Linear and is said. What is said goes through `say`, so a run writes it its own way.
 */
export async function bringInlineMedia(input: {
  text: string;
  apiKey: string;
  /** Where the pictures go, such as `verk/<teamId>`. */
  keyPrefix: string;
  /** How the text is named in what is said about it. */
  label: string;
  counts: { inlineMedia?: number };
  report: MediaReport;
  reuse?: (name: string) => Promise<string | null>;
  register: (asset: ImportedMedia) => string | Promise<string>;
  say: (message: string) => void;
}): Promise<string> {
  const { text, apiKey, keyPrefix, label, counts, report, say } = input;
  const pictures = inlineMedia(text);

  if (!pictures.length) return text;

  if (!objectStorageConfigured()) {
    if (!report.inlineMediaNeedStorage) {
      report.inlineMediaNeedStorage = true;
      say(
        `Pictures inside text stay on Linear: ${storageUnavailableMessage("inline pictures")}`,
      );
    }

    return text;
  }

  if (pictures.length > MAX_INLINE_PICTURES) {
    say(
      `${label}: ${pictures.length} pictures inside the text, only the first ${MAX_INLINE_PICTURES} brought over`,
    );
  }

  const stored = new Map<string, string>();

  for (const picture of pictures.slice(0, MAX_INLINE_PICTURES)) {
    try {
      const name = inlineMediaName(picture.url);
      const previous = await input.reuse?.(name);
      if (previous) {
        stored.set(picture.url, previous);
        continue;
      }
      const file = await fetchLinearFile(apiKey, picture);
      const put = await putObject(
        `${keyPrefix}/inline/${inlineMediaName(picture.url)}`,
        file.bytes,
        { contentType: file.contentType, addRandomSuffix: true },
      );

      const reference = await input.register({
        name: inlineMediaName(picture.url),
        contentType: file.contentType,
        contentHash: createHash("sha256").update(file.bytes).digest("hex"),
        size: file.bytes.byteLength,
        url: put.url,
      });

      stored.set(picture.url, reference);
      counts.inlineMedia = (counts.inlineMedia ?? 0) + 1;
    } catch (error) {
      say(
        `${label}: ${inlineMediaName(picture.url)} stays on Linear (${error instanceof Error ? error.message : "it could not be fetched"})`,
      );
    }
  }

  return pointAtStored(text, stored);
}
