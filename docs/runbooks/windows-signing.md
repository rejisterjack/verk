# Windows Authenticode Signing

## Required Access

Use an organization-controlled cloud or hardware-backed Authenticode identity. The preferred CI integration is Azure Artifact Signing with GitHub OIDC and the protected `desktop-release` environment. Do not commit or export private signing keys.

## Release Procedure

1. Confirm the tag equals every application version source.
2. Authenticate to the signing provider with short-lived OIDC credentials.
3. Sign the application executable, NSIS installer, and MSI using SHA-256 and an RFC 3161 timestamp.
4. Require `Get-AuthenticodeSignature` to report `Valid` for every executable artifact.
5. Run `signtool verify /pa /all /v` and verify the expected signer subject and timestamp.
6. Record artifact SHA-256, signer identity, timestamp authority, and workflow URL in installer-smoke evidence.

## Rotation and Revocation

The signing owner records provider account, profile, expected subject, and renewal date in the protected environment. On compromise, revoke the identity, disable the federated credential, remove affected release assets and updater manifests, and publish a signed incident release.

Authenticode validity does not prove SmartScreen reputation. Completion also requires clean Windows 11 install and launch evidence under standard policy.
