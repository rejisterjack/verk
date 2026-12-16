"use client";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useState, useTransition } from "react";

import {
  beginTwoFactorAction,
  confirmTwoFactorAction,
  disableTwoFactorAction,
  regenerateRecoveryCodesAction,
} from "@/lib/actions/two-factor";

const compactInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none";

/**
 * Two-factor sign-in for password accounts. Setup is two steps (scan or type the secret, then
 * prove it with a code); recovery codes are shown exactly once.
 */
export function TwoFactorSettings({
  enabled,
  recoveryLeft,
  hasPassword,
}: {
  enabled: boolean;
  recoveryLeft: number;
  hasPassword: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [on, setOn] = useState(enabled);
  const [left, setLeft] = useState(recoveryLeft);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(
    null,
  );
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!hasPassword && !on) {
    return (
      <p className="text-[12px] text-muted">
        You sign in through GitHub, Google, SSO or SAML, so your identity
        provider handles two-factor authentication. Set it up there.
      </p>
    );
  }

  function begin() {
    setError(null);
    startTransition(async () => {
      const result = await beginTwoFactorAction();

      if ("error" in result) setError(result.error ?? "Could not start");
      else setSetup({ secret: result.secret, uri: result.uri });
    });
  }

  function confirm() {
    setError(null);
    startTransition(async () => {
      const result = await confirmTwoFactorAction(code);

      if ("error" in result) {
        setError(result.error ?? "That code is not right");

        return;
      }
      setOn(true);
      setLeft(result.recoveryCodes.length);
      setCodes(result.recoveryCodes);
      setSetup(null);
      setCode("");
    });
  }

  function disable() {
    setError(null);
    startTransition(async () => {
      const result = await disableTwoFactorAction(password, code);

      if ("error" in result) {
        setError(result.error ?? "Could not turn off");

        return;
      }
      setOn(false);
      setCodes(null);
      setPassword("");
      setCode("");
    });
  }

  function regenerate() {
    setError(null);
    startTransition(async () => {
      const result = await regenerateRecoveryCodesAction();

      if ("error" in result)
        setError(result.error ?? "Could not make new codes");
      else {
        setCodes(result.recoveryCodes);
        setLeft(result.recoveryCodes.length);
      }
    });
  }

  return (
    <div className="space-y-3 text-[13px]">
      <p className="text-[12px] text-muted">
        {on
          ? "Sign-in asks for a code from your authenticator app after your password."
          : "Add a second step to password sign-in with an authenticator app (Google Authenticator, 1Password, Authy)."}
      </p>

      {codes ? (
        <div className="rounded-lg border border-separator p-3">
          <p className="font-medium">Save these recovery codes now</p>
          <p className="text-[12px] text-muted">
            Each works once if you lose your phone. They will not be shown
            again.
          </p>
          <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-[13px]">
            {codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <Button
            className="mt-3 text-[12px]"
            size="sm"
            variant="outline"
            onPress={() => setCodes(null)}
          >
            I saved them
          </Button>
        </div>
      ) : null}

      {!on && !setup ? (
        <Button
          className="text-[12px]"
          isDisabled={pending}
          size="sm"
          variant="outline"
          onPress={begin}
        >
          Set up two-factor sign-in
        </Button>
      ) : null}

      {setup ? (
        <div className="space-y-2 rounded-lg border border-separator p-3">
          <p>
            In your authenticator app choose “Enter a setup key” and type this
            secret (or open the link on your phone):
          </p>
          <p
            className="break-all font-mono text-[13px]"
            data-clarity-mask="true"
          >
            {setup.secret}
          </p>
          <a
            className="text-[12px] text-accent hover:underline"
            data-clarity-mask="true"
            href={setup.uri}
          >
            Open in authenticator app
          </a>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <TextField
              autoComplete="one-time-code"
              className="w-40"
              value={code}
              onChange={setCode}
            >
              <Label className="sr-only">6-digit code</Label>
              <Input
                className={compactInput}
                inputMode="numeric"
                maxLength={7}
                placeholder="6-digit code"
              />
            </TextField>
            <Button
              className="text-[12px]"
              isDisabled={pending || code.replace(/\s/g, "").length < 6}
              size="sm"
              variant="outline"
              onPress={confirm}
            >
              Turn on
            </Button>
          </div>
        </div>
      ) : null}

      {on && !codes ? (
        <div className="space-y-3">
          <p className="text-[12px] text-muted">
            {left} recovery code{left === 1 ? "" : "s"} left.
          </p>
          <Button
            className="text-[12px]"
            isDisabled={pending}
            size="sm"
            variant="outline"
            onPress={regenerate}
          >
            Make new recovery codes
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            {hasPassword ? (
              <TextField
                autoComplete="current-password"
                className="w-full sm:w-56"
                value={password}
                onChange={setPassword}
              >
                <Label className="sr-only">Password</Label>
                <Input
                  className={compactInput}
                  placeholder="Password to turn off"
                  type="password"
                />
              </TextField>
            ) : (
              <TextField className="w-40" value={code} onChange={setCode}>
                <Label className="sr-only">Code</Label>
                <Input
                  className={compactInput}
                  placeholder="Code to turn off"
                />
              </TextField>
            )}
            <Button
              className="text-[12px] text-danger"
              isDisabled={pending || (hasPassword ? !password : !code)}
              size="sm"
              variant="outline"
              onPress={disable}
            >
              Turn off
            </Button>
          </div>
        </div>
      ) : null}

      {error ? <p className="text-danger">{error}</p> : null}
    </div>
  );
}
