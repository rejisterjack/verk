"use client";

import { useEffect, useState } from "react";

/**
 * "Save this page as a template": the current title and body become a
 * workspace template other members can start new pages from. Content is
 * canonical Markdown — a page created from the template is an ordinary draft.
 */
export function KnowledgeSaveTemplate({
  workspaceId,
  title,
  body,
  labels,
}: {
  workspaceId: string;
  title: string;
  body: string;
  labels: {
    heading: string;
    saveAsTemplate: string;
    name: string;
    placeholder: string;
    saved: string;
    failed: string;
  };
}) {
  const [name, setName] = useState(title);
  // The editor publishes its live draft (`verk-knowledge-draft`); until it
  // does, the body the page was rendered with is the best known content.
  const [draft, setDraft] = useState({ title, body });

  useEffect(() => {
    const onDraft = (event: Event) =>
      setDraft((event as CustomEvent<{ title: string; body: string }>).detail);

    window.addEventListener("verk-knowledge-draft", onDraft);

    return () => window.removeEventListener("verk-knowledge-draft", onDraft);
  }, []);

  const [status, setStatus] = useState<"" | "saving" | "saved" | "failed">("");

  async function save() {
    if (!name.trim() || !draft.body.trim() || status === "saving") return;
    setStatus("saving");

    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/page-templates`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), markdown: draft.body }),
      });

      setStatus(res.ok ? "saved" : "failed");
      if (res.ok) setName("");
    } catch {
      setStatus("failed");
    }
    setTimeout(() => setStatus(""), 4000);
  }

  return (
    <section className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
      <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
        {labels.heading}
      </h2>
      <form
        className="mt-2 space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <input
          aria-label={labels.name}
          className="h-8 w-full rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
          maxLength={80}
          placeholder={labels.placeholder}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button
          className="h-7 rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground hover:bg-default disabled:opacity-50"
          disabled={!name.trim() || !draft.body.trim() || status === "saving"}
          type="submit"
        >
          {labels.saveAsTemplate}
        </button>
        {status === "saved" ? (
          <p
            aria-live="polite"
            className="text-[12px] text-success"
            role="status"
          >
            {labels.saved}
          </p>
        ) : null}
        {status === "failed" ? (
          <p
            aria-live="polite"
            className="text-[12px] text-danger"
            role="alert"
          >
            {labels.failed}
          </p>
        ) : null}
      </form>
    </section>
  );
}
