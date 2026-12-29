import { apiFetch, invokeTauri } from "./api";

export function supportsPasskeys() {
  return (
    location.hostname === "localhost" &&
    typeof PublicKeyCredential !== "undefined" &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function" &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function" &&
    typeof PublicKeyCredential.prototype.toJSON === "function"
  );
}

export function localBrowserUrl(path: string) {
  return "http://localhost:" + (location.port === "23819" ? "23819" : "23817") + path;
}

type Options<T> = { ceremony: string; publicKey: T };

export async function enroll(name: string) {
  const options = await apiFetch<Options<PublicKeyCredentialCreationOptionsJSON>>(
    "/api/auth/passkeys/register/begin",
    { method: "POST" },
  );
  const key = await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options.publicKey),
  });
  if (!(key instanceof PublicKeyCredential)) throw new Error("Cancelled");
  await apiFetch("/api/auth/passkeys/register/finish", {
    method: "POST",
    body: JSON.stringify({ name, ceremony: options.ceremony, credential: key.toJSON() }),
  });
}

export async function signInWithPasskey(email: string) {
  const options = await apiFetch<Options<PublicKeyCredentialRequestOptionsJSON>>(
    "/api/auth/passkeys/login/begin",
    { method: "POST", body: JSON.stringify({ email }) },
  );
  const key = await navigator.credentials.get({
    publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options.publicKey),
  });
  if (!(key instanceof PublicKeyCredential)) throw new Error("Cancelled");
  await apiFetch("/api/auth/passkeys/login/finish", {
    method: "POST",
    body: JSON.stringify({ ceremony: options.ceremony, credential: key.toJSON() }),
  });
}

const bridge = "/api/auth/passkeys/handoff/";
export async function browserPasskey(
  kind: "register" | "login",
  value: string,
  showCode: (code: string) => void,
) {
  const native = "__TAURI_INTERNALS__" in window;
  const popup = native ? null : window.open("about:blank", "_blank");
  if (!native && !popup) throw new Error("Browser window blocked");
  if (popup) popup.opener = null;
  try {
    const start = await apiFetch<{
      browserToken: string;
      pickupToken: string;
      ceremony: string;
      expiresAt: string;
    }>(bridge + "create", {
      method: "POST",
      body: JSON.stringify({ kind, email: kind === "login" ? value : undefined }),
    });
    // Keep the last six characters in the initiating window for explicit pairing.
    const partial = start.browserToken.slice(0, -6);
    showCode(start.browserToken.slice(-6));
    if (native) await invokeTauri("open_passkey_browser", { token: partial });
    else if (popup) popup.location.replace(localBrowserUrl("/passkey-browser#" + partial));
    const deadline = Date.parse(start.expiresAt);
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const answer = await apiFetch<{ pending: boolean; credential: unknown }>(bridge + "pickup", {
        method: "POST",
        body: JSON.stringify({ token: start.pickupToken }),
      });
      if (answer.pending) {
        if (popup?.closed) throw new Error("Window closed");
        continue;
      }
      if (!answer.credential) throw new DOMException("Cancelled", "NotAllowedError");
      await apiFetch("/api/auth/passkeys/" + kind + "/finish", {
        method: "POST",
        body: JSON.stringify({
          ceremony: start.ceremony,
          credential: answer.credential,
          name: kind === "register" ? value : undefined,
        }),
      });
      return;
    }
    throw new Error("Handoff expired");
  } finally {
    showCode("");
    if (popup && !popup.closed) popup.close();
  }
}

export async function respondToHandoff(token: string) {
  const data = await apiFetch<{
    kind: "login" | "register";
    answerToken: string;
    publicKey: PublicKeyCredentialCreationOptionsJSON | PublicKeyCredentialRequestOptionsJSON;
  }>(bridge + "consume", { method: "POST", body: JSON.stringify({ token }) });
  let credential: unknown = null;
  try {
    const key =
      data.kind === "register"
        ? await navigator.credentials.create({
            publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
              data.publicKey as PublicKeyCredentialCreationOptionsJSON,
            ),
          })
        : await navigator.credentials.get({
            publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(
              data.publicKey as PublicKeyCredentialRequestOptionsJSON,
            ),
          });
    if (!(key instanceof PublicKeyCredential)) throw new Error("Cancelled");
    credential = key.toJSON();
  } finally {
    await apiFetch(bridge + "answer", {
      method: "POST",
      body: JSON.stringify({ token: data.answerToken, credential }),
    });
  }
}
