"use client";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
type Progress = {
  team: string;
  updates: { body: string; createdAt: string; status: string }[];
};
export default function CustomerProgress() {
  const [result, setResult] = useState<Progress | null>();
  useEffect(() => {
    let latest: AbortController | undefined;
    function load() {
      latest?.abort();
      const controller = new AbortController();
      latest = controller;
      setResult(undefined);
      const token = window.location.hash.slice(1);
      apiFetch<Progress>("/api/customer-progress", {
        method: "POST",
        json: { token },
        cache: "no-store",
        signal: controller.signal,
        credentials: "omit",
      })
        .then((data) => {
          if (!controller.signal.aborted) setResult(data);
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult(null);
        });
    }
    load();
    window.addEventListener("hashchange", load);
    return () => {
      latest?.abort();
      window.removeEventListener("hashchange", load);
    };
  }, []);
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-5 py-12 text-foreground">
      <h1 className="text-xl font-semibold">{result?.team} Request updates</h1>
      <div aria-live="polite">
        {result === null
          ? "This link is unavailable. Request a new link from your contact."
          : !result
            ? "Loading updates…"
            : !result.updates.length
              ? "There are no published updates yet."
              : result.updates.map((u, i) => (
                  <article
                    key={u.createdAt + i}
                    className="border-t border-separator py-5"
                  >
                    <div className="flex justify-between text-sm">
                      <span className="capitalize">
                        {u.status.toLowerCase().replaceAll("_", " ")}
                      </span>
                      <time dateTime={u.createdAt} className="text-muted">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </time>
                    </div>
                    <p className="mt-3 whitespace-pre-wrap break-words">
                      {u.body}
                    </p>
                  </article>
                ))}
      </div>
    </main>
  );
}
