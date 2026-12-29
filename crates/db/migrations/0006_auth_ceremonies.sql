-- Only version 1 records contain verified WebAuthn registration material.
-- Preserve old records for account management without accepting them for login.
ALTER TABLE Passkey ADD COLUMN webauthnVersion INTEGER NOT NULL DEFAULT 0;
CREATE TABLE WebauthnUser (
    userId TEXT PRIMARY KEY NOT NULL REFERENCES User(id) ON DELETE CASCADE,
    handle TEXT NOT NULL UNIQUE
);
CREATE TABLE AuthCeremony (
    digest TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('register','login','oidc','github','google','saml')),
    userId TEXT REFERENCES User(id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    expiresAt INTEGER NOT NULL
);
CREATE INDEX AuthCeremony_expiry ON AuthCeremony(expiresAt);
DELETE FROM VerificationToken WHERE identifier GLOB 'passkey_*' OR identifier GLOB 'sso_state:*';
DELETE FROM SamlSeen WHERE key GLOB 'req:*' OR key GLOB 'ticket:*';
