import { apiFetch } from "./api";

export function supportsPasskeys() {
  return location.hostname === "localhost" && typeof PublicKeyCredential !== "undefined"
    && typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function"
    && typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function"
    && typeof PublicKeyCredential.prototype.toJSON === "function";
}

export function localBrowserUrl(path: string) {
  return "http://localhost:" + (location.port === "23819" ? "23819" : "23817") + path;
}

type Options<T> = { ceremony: string; publicKey: T };

export async function enroll(name: string) {
  const options = await apiFetch<Options<PublicKeyCredentialCreationOptionsJSON>>(
    "/api/auth/passkeys/register/begin", { method: "POST" },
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
    "/api/auth/passkeys/login/begin", { method: "POST", body: JSON.stringify({ email }) },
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
