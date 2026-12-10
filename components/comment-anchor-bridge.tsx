"use client";

import { useEffect } from "react";

/**
 * Inline-anchor bridge: the editor's "Quote selection" button dispatches a
 * `verk-comment-anchor` event with the selected text and its surrounding
 * context; this fills the comment form's hidden anchor input, previews the
 * quote above the textarea, and focuses the editor's comment box.
 */
export function CommentAnchorBridge() {
  useEffect(() => {
    const onAnchor = (event: Event) => {
      const detail = (event as CustomEvent<{ quote: string }>).detail;

      if (!detail?.quote) return;
      const input = document.getElementById(
        "comment-anchor",
      ) as HTMLInputElement | null;
      const preview = document.getElementById("comment-anchor-preview");
      const box = document.getElementById(
        "comment-body",
      ) as HTMLTextAreaElement | null;

      if (input) input.value = JSON.stringify(detail);
      if (preview) {
        preview.textContent = `On: “${detail.quote}”`;
        preview.classList.remove("hidden");
      }
      box?.focus();
    };

    window.addEventListener("verk-comment-anchor", onAnchor);

    return () => window.removeEventListener("verk-comment-anchor", onAnchor);
  }, []);

  return null;
}
