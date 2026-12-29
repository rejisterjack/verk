import {locale as regionalLocale} from "../lib/localization";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { apiFetch, userMessage } from "../lib/api";
import { browserPasskey, enroll, localBrowserUrl, supportsPasskeys } from "../lib/passkeys";
import { Button } from "./UI";

type Key = { id: string; name: string; needsEnrollment: boolean; lastUsedAt: string | null };

export function AccountPasskeys({ userId }: { userId: string }) {
  const [pairing, setPairing] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keys = useQuery({
    queryKey: ["passkeys", userId],
    queryFn: () => apiFetch<{ passkeys: Key[] }>("/api/account/passkeys"),
  });

  async function change(key?: Key) {
    if (key && !window.confirm("Remove " + key.name + " from your account?")) return;
    setError("");
    setBusy(true);
    try {
      if (key) await apiFetch("/api/account/passkeys/" + encodeURIComponent(key.id), { method: "DELETE" });
      else {
        if (supportsPasskeys()) await enroll(name.trim());
        else await browserPasskey("register", name.trim(), setPairing);
        setName("");
      }
      await keys.refetch();
    } catch (e) {
      setError(
        userMessage(
          e,
          key
            ? "Could not remove this passkey."
            : "Passkey setup was cancelled or unavailable. Try again or use your password.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-lg border border-separator bg-background p-5 text-[13px]">
      <h2 className="text-[14px] font-semibold text-foreground">Passkeys</h2>
      <p className="text-muted">Sign in with your email and a fingerprint, face scan or security key.</p>
      {keys.isError && (
        <p role="alert">
          Could not load passkeys. <button onClick={() => keys.refetch()}>Retry</button>
        </p>
      )}
      {keys.data?.passkeys.map((key) => (
        <div className="flex items-center justify-between gap-3" key={key.id}>
          <div className="min-w-0 break-words">
            <p className="font-medium">{key.name || "Unnamed passkey"}</p>
            <p className="text-muted">
              {key.needsEnrollment
                ? "Retired format. Add a new passkey."
                : key.lastUsedAt
                  ? "Last used " + new Date(key.lastUsedAt).toLocaleDateString(regionalLocale)
                  : "Not used yet"}
            </p>
          </div>
          <Button
            aria-label={"Remove " + key.name}
            disabled={busy}
            onClick={() => change(key)}
            variant="secondary"
          >
            Remove
          </Button>
        </div>
      ))}
      {pairing && (
        <p role="status">
          Enter <strong className="font-mono">{pairing}</strong> in the browser on this device. The code
          expires in two minutes.
        </p>
      )}
      {(supportsPasskeys() || location.hostname !== "localhost") && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void change();
          }}
        >
          <input
            aria-label="Passkey name"
            className="h-8 min-w-0 flex-1 rounded-md border border-separator bg-field-background px-3"
            required
            maxLength={80}
            placeholder="Passkey name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button disabled={!name.trim() || busy} variant="primary" type="submit">
            {supportsPasskeys() ? "Add passkey" : "Add in browser"}
          </Button>
        </form>
      )}
      {!supportsPasskeys() && (
        <p className="text-muted">
          To add a passkey,{" "}
          <a className="text-accent underline" href={localBrowserUrl("/account")}>
            open Account settings in a supported browser
          </a>{" "}
          and sign in with your password.
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
