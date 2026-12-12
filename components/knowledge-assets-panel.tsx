"use client";

import { useCallback, useEffect, useState } from "react";

type Asset = {
  id: string;
  name: string;
  contentType: string;
  size: number;
  createdAt: string;
};

/** Upload, list, reference, and delete a page's private assets. */
export function KnowledgeAssetsPanel({
  workspaceId,
  pageId,
  canEdit,
}: {
  workspaceId: string;
  pageId: string;
  canEdit: boolean;
}) {
  const base = `/api/workspaces/${workspaceId}/knowledge/pages/${pageId}/assets`;
  const [assets, setAssets] = useState<Asset[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const res = await fetch(base);
    const json = (await res.json().catch(() => ({}))) as { assets?: Asset[] };

    setAssets(json.assets ?? []);
  }, [base]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function upload(file: File) {
    setBusy(true);
    setMessage("");
    try {
      const form = new FormData();

      form.set("file", file);
      const res = await fetch(base, { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!res.ok) throw new Error(json.error ?? "Upload failed");
      await reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  function markdownRef(asset: Asset) {
    return `![${asset.name}](${base}/${asset.id}/content?name=${encodeURIComponent(asset.name)})`;
  }

  return (
    <section className="space-y-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
      <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
        Files
      </h2>
      {assets.length === 0 ? (
        <p className="text-[12px] text-muted">No files attached.</p>
      ) : (
        <ul className="space-y-1.5 text-[12px]">
          {assets.map((asset) => (
            <li
              key={asset.id}
              className="flex items-center justify-between gap-2 rounded-md border border-separator bg-surface/50 px-2.5 py-1.5"
            >
              <span className="truncate text-foreground" title={asset.name}>
                {asset.name}
                <span className="ml-2 text-muted">
                  {(asset.size / 1024).toFixed(0)} KB
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <button
                  className="font-medium text-accent hover:underline"
                  type="button"
                  onClick={() =>
                    void navigator.clipboard.writeText(markdownRef(asset))
                  }
                >
                  Copy Markdown
                </button>
                {canEdit ? (
                  <button
                    aria-label={`Delete ${asset.name}`}
                    className="font-medium text-danger hover:underline"
                    type="button"
                    onClick={async () => {
                      await fetch(`${base}/${asset.id}/content`, {
                        method: "DELETE",
                      });
                      await reload();
                    }}
                  >
                    Delete
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <label className="inline-flex h-8 cursor-pointer items-center rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground hover:bg-default">
          {busy ? "Uploading…" : "Attach file"}
          <input
            aria-label="Attach file"
            className="hidden"
            type="file"
            onChange={(event) => {
              const file = event.target.files?.[0];

              if (file) void upload(file);
              event.target.value = "";
            }}
          />
        </label>
      ) : null}
      {message ? (
        <p className="text-[12px] text-danger" role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}
