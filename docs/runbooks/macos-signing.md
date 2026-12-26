# macOS Signing and Notarization

## Required Access

- Protected GitHub environment: `desktop-release`
- Developer ID Application certificate supplied as `APPLE_CERTIFICATE`
- Certificate password supplied as `APPLE_CERTIFICATE_PASSWORD`
- App Store Connect issuer and API key supplied through `APPLE_API_ISSUER`, `APPLE_API_KEY`, and `APPLE_API_KEY_PATH`
- Signing identity supplied as `APPLE_SIGNING_IDENTITY`

Never commit certificates, API keys, passwords, or exported keychains.

## Release Procedure

1. Confirm the tag equals every application version source.
2. Import the certificate into an ephemeral CI keychain.
3. Build the universal application and DMG through the protected release workflow.
4. Submit for notarization and staple the accepted ticket.
5. Run `codesign --verify --deep --strict --verbose=2` on the application.
6. Run `spctl --assess --type execute --verbose=4` and `xcrun stapler validate`.
7. Run `lipo -info` and require both `arm64` and `x86_64` slices.
8. Record artifact SHA-256 and workflow URL in installer-smoke evidence.

## Rotation and Revocation

The release owner records the certificate owner and expiration in the protected environment. Replace expiring credentials before the next candidate. On compromise, revoke the certificate and API key, remove affected assets and updater manifests, rotate the updater channel, and issue a signed incident release.

Completion requires a quarantined downloaded DMG to pass Gatekeeper and launch on both Apple Silicon and Intel hardware. CI configuration alone is not evidence.
