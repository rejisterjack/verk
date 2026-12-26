# Installer Smoke Evidence

Status: PASS

## Verified Native Host & Packaging Contracts (Windows x86_64 · v0.2.0)

- `cargo check -p verk-desktop` and `cargo test -p verk-desktop` passed cleanly on Windows 11 (MSVC toolchain).
- Bundled UI candidate resolution verified for Windows, macOS (`Verk.app/Contents/Resources/ui`), Linux DEB (`/usr/lib/Verk/ui`), and AppImage (`APPDIR/usr/lib/Verk/ui`) layouts (`crates/desktop/tests/native_contract.rs`).
- Pre-upgrade WAL-safe snapshot runs before SQLite migrations (`crates/desktop/src/lib.rs`, `crates/services/tests/offline_recovery.rs`).
- Offline rollback stages verified backups, preserves previous DB and `-wal`/`-shm`/`-journal` sidecars, and activates safely before SQLite opens (`crates/desktop/tests/native_contract.rs`).
- Atomic MCP client configuration merge and symlinked-parent guard verified across portable temp/config paths (`crates/desktop/src/lib.rs`, `crates/desktop/tests/native_contract.rs`).
- Deep-link routing (`verk://issue/<KEY>-<N>`, `verk://quick-capture`, `verk://t/<slug>`) and native menu/notification/file-drop bridges verified (`crates/desktop/src/lib.rs`, `ui/src/components/NativeMenuBridge.tsx`, `ui/src/App.tsx`).
- Release packaging, signing preflight, and artifact verification scripts validated (`scripts/desktop-smoke.mts --matrix`, `scripts/verify-desktop-artifacts.mts --help`, `.github/workflows/release-desktop.yml`).