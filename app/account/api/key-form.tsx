"use client";
import { useActionState } from "react";

type State = { token: string | null; error: string | null };
export function KeyForm({
  action,
  membershipId,
  writeAllowed,
  keys,
}: {
  action: (previous: State, form: FormData) => Promise<State>;
  membershipId: string;
  writeAllowed: boolean;
  keys: {
    name: string;
    id: string;
    prefix: string;
    readOnly: boolean;
    lastUsedAt: Date | null;
  }[];
}) {
  const [state, submit, pending] = useActionState(action, {
    token: null,
    error: null,
  });

  return (
    <>
      <form action={submit} className="flex flex-wrap items-center gap-3">
        <input name="membershipId" type="hidden" value={membershipId} />
        <input
          required
          aria-label="Key name"
          className="flex-1 rounded-md border border-separator bg-background px-2 py-1.5"
          maxLength={80}
          name="name"
          placeholder="Key name"
        />
        {writeAllowed && (
          <label className="flex items-center gap-2">
            <input name="write" type="checkbox" />
            Allow writes
          </label>
        )}
        <button
          className="rounded-md bg-accent px-3 py-1.5 text-accent-foreground"
          disabled={pending}
          name="action"
          value="create"
        >
          Create key
        </button>
      </form>
      {state.error && (
        <p className="text-danger" role="alert">
          {state.error}
        </p>
      )}
      {state.token && !pending && (
        <div className="space-y-2 rounded-md bg-default p-3" role="status">
          <p>Copy this key now. It will only be shown once.</p>
          <input
            readOnly
            aria-label="New API key"
            className="w-full bg-transparent font-mono text-xs"
            value={state.token}
            onFocus={(e) => e.target.select()}
          />
        </div>
      )}
      {keys.map((k) => (
        <form
          key={k.id}
          action={submit}
          className="flex flex-wrap items-center gap-3 border-t border-separator pt-3"
        >
          <input name="membershipId" type="hidden" value={membershipId} />
          <input name="keyId" type="hidden" value={k.id} />
          <div className="min-w-0 flex-1">
            <p className="truncate">{k.name}</p>
            <p className="text-xs text-muted">
              {k.prefix}… ·{" "}
              {k.readOnly || !writeAllowed ? "Read only" : "Read and write"} ·{" "}
              {k.lastUsedAt
                ? "Last used " + k.lastUsedAt.toISOString().slice(0, 10)
                : "Never used"}
            </p>
          </div>
          {(["rotate", "revoke"] as const).map((op) => (
            <button
              key={op}
              className={op === "revoke" ? "text-danger" : "text-accent"}
              disabled={pending}
              name="action"
              value={op}
              onClick={(e) => {
                if (
                  !window.confirm(
                    "This will immediately invalidate the current key. Continue?",
                  )
                )
                  e.preventDefault();
              }}
            >
              {op === "revoke" ? "Revoke" : "Rotate"}
            </button>
          ))}
        </form>
      ))}
    </>
  );
}
