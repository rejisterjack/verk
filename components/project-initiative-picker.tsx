"use client";
import { useState } from "react";
type Option = { id: string; label: string };
export function ProjectInitiativePicker({
  options,
  primary,
  linked = [],
}: {
  options: Option[];
  primary?: string | null;
  linked?: string[];
}) {
  const [ids, setIds] = useState(() => [
    ...new Set([...(primary ? [primary] : []), ...linked]),
  ]);
  const [query, setQuery] = useState("");
  const shown = options.filter((o) =>
    o.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  if (!options.length && !ids.length) return null;
  return (
    <fieldset className="min-w-0 space-y-2 text-xs">
      <legend className="font-medium text-muted">
        Initiatives ({ids.length})
      </legend>
      <input type="hidden" name="initiativeId" value={ids[0] ?? ""} />
      {ids.map((id) => (
        <input type="hidden" key={id} name="initiativeIds" value={id} />
      ))}
      {options.length > 8 && (
        <input
          aria-label="Filter initiatives"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          placeholder="Find an initiative"
          className="w-full rounded-md border border-separator bg-background px-2 py-1"
        />
      )}
      <div className="max-h-44 overflow-y-auto rounded-md border border-separator p-1">
        {shown.map((o) => (
          <div className="flex items-center gap-2 px-1 py-1.5" key={o.id}>
            <label className="flex min-w-0 flex-1 items-center gap-2">
              <input
                type="checkbox"
                checked={ids.includes(o.id)}
                onChange={(e) =>
                  setIds(
                    e.currentTarget.checked
                      ? [...ids, o.id]
                      : ids.filter((id) => id !== o.id),
                  )
                }
              />
              <span className="break-words">{o.label}</span>
            </label>
            {ids[0] === o.id ? (
              <span className="text-muted">Primary</span>
            ) : (
              ids.includes(o.id) && (
                <button
                  type="button"
                  aria-label={"Make " + o.label + " primary"}
                  className="text-accent hover:underline"
                  onClick={() =>
                    setIds([o.id, ...ids.filter((id) => id !== o.id)])
                  }
                >
                  Make primary
                </button>
              )
            )}
          </div>
        ))}
        {!shown.length && (
          <p className="p-2 text-muted">No matching initiatives</p>
        )}
      </div>
    </fieldset>
  );
}
