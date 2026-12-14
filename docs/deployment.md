# Deployment

Markdown Notes is a desktop app: nothing is hosted. A release is a set of installers on the GitHub Releases page,
built by [release.yml](../.github/workflows/release.yml) when a `v*` tag is pushed
([ADR 0007](adr/0007-tauri-action-releases-and-updater.md)). Installed apps find a new version through the signed
`latest.json` of the newest release.

## Variables

The app itself reads none. The Tauri CLI reads these when it builds signed installers; the names are in
[.env.example](../.env.example).

| Name                                 | Kind   | Where on GitHub   | Used for                                                     |
| ------------------------------------ | ------ | ----------------- | ------------------------------------------------------------ |
| `TAURI_SIGNING_PRIVATE_KEY`          | secret | repository secret | signs the update packages; required for a release            |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret | repository secret | the password of that key                                     |
| `plugins.updater.pubkey`             | public | `tauri.conf.json` | the public half of the key; the app refuses unsigned updates |

Optional OS code signing (Windows certificate, Apple Developer ID) and its secrets are listed in
[repository.md](repository.md#release-secrets-and-certificates-owner-before-the-first-v-tag).

## The updater key (once, by the owner)

1. On your own machine: `pnpm tauri signer generate -w ~/.tauri/markdown-notes.key` and choose a password. Keep the
   `.key` file and the password in your password manager; losing them means installed copies can no longer update.
2. GitHub → Settings → Secrets and variables → Actions: add `TAURI_SIGNING_PRIVATE_KEY` (the content of the `.key`
   file) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
3. Put the content of `markdown-notes.key.pub` into `src-tauri/tauri.conf.json` → `plugins.updater.pubkey` (it is
   public) and commit it on a working branch. Until then the app's update check finds nothing.

## Releasing

1. On `develop`: the commit `chore(release): vX.Y.Z` with the version in `package.json` and `CHANGELOG.md` from
   git-cliff (`pnpm dlx git-cliff --tag vX.Y.Z -o CHANGELOG.md`).
2. The release pull request `develop` → `main` (merge commit), after the owner's go-ahead.
3. On the merge commit of `main`: `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`.
4. `release.yml` runs the full CI, creates a draft release with the notes of this tag, builds the installers
   (Windows .msi and .exe, macOS universal .dmg, Linux .AppImage and .deb) with their update signatures and
   `latest.json`, adds `SHA256SUMS.txt` and publishes the release. A tag with a hyphen (`v1.1.0-rc.1`) makes a
   pre-release, which installed apps do not pick up.
5. Smoke-test the installers by hand on each system ([testing.md](testing.md)).

## Without code signing

Until the owner adds certificates, Windows SmartScreen says "Windows protected your PC" (_More info_ → _Run anyway_)
and macOS Gatekeeper refuses the first start (right-click the app → _Open_). The update signature above is separate
and always required.
