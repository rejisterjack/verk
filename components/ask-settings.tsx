"use client";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { rotateAskLinkAction, setAskLinkAction } from "@/lib/actions/asks";

const compactInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none";

export function AskSettings({
  teamSlug,
  origin,
  link,
}: {
  teamSlug: string;
  origin: string;
  link: { enabled: boolean; heading: string; prefix: string } | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [token, setToken] = useState<string | null>(null);
  const [heading, setHeading] = useState(link?.heading ?? "");
  const [error, setError] = useState<string | null>(null);

  function rotate() {
    if (
      link &&
      !window.confirm("Make a new link? The old one stops working immediately.")
    ) {
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await rotateAskLinkAction(teamSlug);

      if ("error" in result)
        setError(result.error ?? "Could not create the link");
      else {
        setToken(result.token);
        router.refresh();
      }
    });
  }

  function save(enabled: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await setAskLinkAction(teamSlug, enabled, heading);

      if ("error" in result) setError(result.error ?? "Could not save");
      else router.refresh();
    });
  }

  return (
    <div className="space-y-4 rounded-xl border border-separator bg-overlay p-5 text-sm shadow-sm">
      <div className="space-y-1">
        <h2 className="font-semibold text-foreground">Public link</h2>
        {link ? (
          <p className="text-[13px] text-muted">
            A link starting with{" "}
            <code className="font-mono text-foreground">{link.prefix}…</code> is{" "}
            {link.enabled ? "on" : "off"}.
          </p>
        ) : (
          <p className="text-[13px] text-muted">No public link yet.</p>
        )}
      </div>
      {token ? (
        <div className="rounded-lg border border-separator bg-surface/60 p-3">
          <p className="font-medium text-foreground">Your public link</p>
          <p
            className="mt-1 break-all font-mono text-[13px] text-foreground"
            data-clarity-mask="true"
          >
            {origin}/ask/{token}
          </p>
          <p className="mt-1 text-[12px] text-muted">
            Copy it now. For safety it is stored hashed and cannot be shown
            again; make a new one if you lose it.
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          className="h-8 px-3 text-[13px]"
          isDisabled={pending}
          size="sm"
          variant="outline"
          onPress={rotate}
        >
          {link ? "Make a new link" : "Create a link"}
        </Button>
        {link ? (
          <Button
            className="h-8 px-3 text-[13px]"
            isDisabled={pending}
            size="sm"
            variant="outline"
            onPress={() => save(!link.enabled)}
          >
            {link.enabled ? "Turn off" : "Turn on"}
          </Button>
        ) : null}
      </div>
      {link ? (
        <div className="flex items-end gap-2">
          <TextField className="flex-1" value={heading} onChange={setHeading}>
            <Label className="text-[12px] text-muted">
              Heading on the form
            </Label>
            <Input
              className={compactInput}
              maxLength={120}
              placeholder="For example: Report a problem"
            />
          </TextField>
          <Button
            className="h-8 px-3 text-[13px]"
            isDisabled={pending}
            size="sm"
            variant="outline"
            onPress={() => save(link.enabled)}
          >
            Save
          </Button>
        </div>
      ) : null}
      {error ? <p className="text-danger">{error}</p> : null}
    </div>
  );
}
