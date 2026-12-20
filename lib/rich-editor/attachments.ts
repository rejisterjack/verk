/**
 * Attachment handling shared by the rich editor surfaces: collecting files from
 * pickers, paste and drop, uploading with progress, and inserting pictures.
 * Pure DOM, no React, so the composer, the knowledge editor and tests share it.
 */
import type { Editor } from "@tiptap/core";

import { MAX_ATTACHMENTS_PER_ISSUE } from "@/lib/attachment-files";
import { altForFile } from "@/lib/rich-editor/markdown";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** The files a paste or drop carried that are pictures (the ones inserted inline). */
export function imageFilesOf(list: FileList | null | undefined): File[] {
  return Array.from(list ?? []).filter((file) => file.type.startsWith("image/"));
}

/**
 * Adds `incoming` to `previous`, refusing files over the size limit and stopping
 * at the per-issue cap. Refused files are reported by name; the rest are kept.
 */
export function collectFiles(
  previous: File[],
  incoming: File[],
  maxFiles = MAX_ATTACHMENTS_PER_ISSUE,
) {
  const files = [...previous];
  const errors: string[] = [];

  for (const file of incoming) {
    if (file.size > MAX_UPLOAD_BYTES) {
      errors.push(file.name + " exceeds 10 MB");
      continue;
    }
    if (files.length >= maxFiles) {
      errors.push("At most " + maxFiles + " files per issue");
      break;
    }
    files.push(file);
  }

  return { files, errors };
}

export type UploadResult =
  | { ok: true; status: number; json: unknown }
  | { ok: false; status: number; message: string };

/**
 * One multipart upload with progress. `fetch` cannot report bytes sent, and the
 * composer shows a progress bar for large files, so a caller that asks for
 * progress gets XHR; without a progress listener the request goes through
 * `fetch`. A network failure comes back as `{ ok: false, status: 0 }` —
 * retryable — while an HTTP error carries the server's message.
 */
export function uploadWithProgress(
  url: string,
  file: Blob,
  options: {
    /** The name the server stores; a plain Blob (one kept for an offline upload) has none. */
    filename?: string;
    onProgress?: (sent: number, total: number) => void;
    signal?: AbortSignal;
  } = {},
): Promise<UploadResult> {
  if (!options.onProgress || typeof XMLHttpRequest === "undefined")
    return uploadWithFetch(url, file, options);

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();

    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.responseType = "text";
    if (options.signal) {
      if (options.signal.aborted) {
        resolve({ ok: false, status: 0, message: "Upload cancelled" });

        return;
      }
      options.signal.addEventListener("abort", () => xhr.abort(), {
        once: true,
      });
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress?.(event.loaded, event.total);
    };
    xhr.onload = () => {
      const json = parseJson(xhr.responseText);
      const ok = xhr.status >= 200 && xhr.status < 300;

      resolve(
        ok
          ? { ok: true, status: xhr.status, json }
          : {
              ok: false,
              status: xhr.status,
              message:
                (json && typeof json === "object" && "error" in json
                  ? String((json as { error: unknown }).error)
                  : "") ||
                xhr.statusText ||
                "Upload failed",
            },
      );
    };
    xhr.onerror = () =>
      resolve({ ok: false, status: 0, message: "Network error" });
    xhr.onabort = () =>
      resolve({ ok: false, status: 0, message: "Upload cancelled" });
    xhr.ontimeout = () =>
      resolve({ ok: false, status: 0, message: "Upload timed out" });

    const body = new FormData();

    body.append(
      "file",
      file,
      options.filename ?? (file instanceof File ? file.name : "file"),
    );
    xhr.send(body);
  });
}

async function uploadWithFetch(
  url: string,
  file: Blob,
  options: { filename?: string; signal?: AbortSignal },
): Promise<UploadResult> {
  try {
    const body = new FormData();

    body.append(
      "file",
      file,
      options.filename ?? (file instanceof File ? file.name : "file"),
    );
    const res = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      body,
      signal: options.signal,
    });
    const json = await res.json().catch(() => null);
    const message =
      (
        json &&
        typeof json === "object" &&
        "error" in json &&
        typeof (json as { error: unknown }).error === "string"
      )
        ? String((json as { error: string }).error)
        : "";

    return res.ok
      ? { ok: true, status: res.status, json }
      : { ok: false, status: res.status, message: message || "Upload failed" };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: error instanceof Error ? error.message : "Network error",
    };
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Insert pictures at the cursor, each followed by an empty paragraph. */
export function insertImages(
  editor: Editor | null,
  items: Array<{ src: string; alt: string }>,
) {
  if (!editor || !items.length) return;

  editor
    .chain()
    .focus()
    .insertContent(
      items.flatMap((item) => [
        { type: "image", attrs: { src: item.src, alt: item.alt } },
        { type: "paragraph" },
      ]),
    )
    .run();
}

/** A picture just pasted, shown at once from the browser's provisional URL. */
export function provisionalImage(file: File): { src: string; alt: string } {
  return { src: URL.createObjectURL(file), alt: altForFile(file.name) };
}
