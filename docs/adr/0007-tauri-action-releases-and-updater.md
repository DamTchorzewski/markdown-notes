# Release with tauri-action on tags and update with tauri-plugin-updater

Status: accepted
Date: 2026-12-14

## Context

A desktop app needs installers for three systems and a way to update itself. The standards build releases from a
`v*` tag (`reops/standards/open-source.md`) and keep CI on Linux.

## Decision

- `release.yml` on `v*` tags: runs CI, then a matrix of `tauri-apps/tauri-action` builds on `windows-latest` (.msi,
  NSIS .exe), `macos-latest` (universal .dmg) and `ubuntu-22.04` (.AppImage, .deb); the action uploads them to a
  draft GitHub Release with `latest.json`; a final job writes the notes with git-cliff and publishes the release.
  The Windows and macOS runners are the departure from "Linux only" (`workflows.md` allows it with a reason): an
  installer is built on its own OS.
- `tauri-plugin-updater` checks `https://github.com/DamTchorzewski/markdown-notes/releases/latest/download/latest.json`
  on start (can be turned off in settings) and installs only packages signed with the updater key.
- The updater key pair is the owner's: the public key goes into `tauri.conf.json`, the private key and its password
  into the Actions secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. OS code signing
  (a Windows certificate, an Apple Developer ID with notarisation) is optional for `0.x` and listed in
  `docs/repository.md`.

## Consequences

- A release costs macOS and Windows minutes (counted several times and twice); it runs only on tags.
- Unsigned `0.x` installers show SmartScreen and Gatekeeper warnings; the README says how to open them.
- The update check is the app's only network call and is documented in `docs/privacy.md`.

## Alternatives considered

- **Building on Linux with cross-compilation**: not supported for .dmg and fragile for .msi.
- **cargo-dist / own scripts**: more work for the same result; tauri-action is maintained by the Tauri team.
