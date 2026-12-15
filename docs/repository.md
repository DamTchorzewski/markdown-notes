# Repository settings

What is set by hand on GitHub for `DamTchorzewski/markdown-notes`: the About box, the topics, the settings of
`reops/standards/github-settings.md` plus `open-source.md`, and the release secrets. A setting cannot live in the
repository's files, so this is the owner's checklist; tick a line when it is done. Status as of 2026-12-14.

## About

Set on GitHub on 2026-12-15 (description and topics); the website is not set yet.

| Field       | Value                                                                                                                                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description | `Notewright: local-first Markdown notes for your own folder: live preview, wiki links and backlinks, graph view, Kanban boards, E2E-encrypted Git sync and optional local AI search. Tauri + Rust.`                   |
| Website     | the documentation (`https://github.com/DamTchorzewski/markdown-notes/tree/main/docs`) until a site exists                                                                                                             |
| Topics      | `markdown`, `notes`, `note-taking`, `pkm`, `knowledge-base`, `knowledge-graph`, `local-first`, `encryption`, `tauri`, `rust`, `react`, `typescript`, `codemirror`, `sqlite`, `desktop-app`, `obsidian`, `open-source` |
| Show        | Releases on, Packages and Deployments off                                                                                                                                                                             |

```bash
gh repo edit DamTchorzewski/markdown-notes \
  --description "Notewright: local-first Markdown notes for your own folder: live preview, wiki links and backlinks, graph view, Kanban boards, E2E-encrypted Git sync and optional local AI search. Tauri + Rust." \
  --homepage "https://github.com/DamTchorzewski/markdown-notes/tree/main/docs" \
  --add-topic markdown,notes,note-taking,pkm,knowledge-base,knowledge-graph,local-first,encryption,tauri,rust,react,typescript,codemirror,sqlite,desktop-app,obsidian,open-source
```

## Visibility

**Private** until the launch checklist of `open-source.md` is complete ([status.md](status.md)). Then: Settings →
General → Danger Zone → Change visibility → Public, and add the repository to the `DamTchorzewski` profile README.

## Checklist (owner)

- [ ] **1. Pull requests**: Settings → General → Pull Requests: _Allow merge commits_ (message: "Pull request title and
      description") and _Allow rebase merging_ on, _Allow squash merging_ off, _Automatically delete head branches_ off.
- [ ] **2. Rulesets** (solo profile), Settings → Rules → Rulesets → New branch ruleset, Enforcement _Active_:
  - `Protect history`: branches `main`, `develop`; _Restrict deletions_, _Block force pushes_; no bypass.
  - `Protect main`: branch `main`; _Require a pull request_ (0 approvals, conversations resolved, allowed merge
    methods: **Merge**), _Require status checks_: `CI / Format, lint, tests` (as it is named when called from Build)
    and `Format, lint, types, tests` (on the pull request); bypass: Repository admin, _pull requests only_.
  - `Protect develop`: branch `develop`; _Require a pull request_ (0 approvals, merge method **Rebase**), _Require
    status checks_ `Format, lint, types, tests` and `End-to-end (desktop, WCAG 2.2 AA)`, _Require branches to be up to
    date_; bypass: Repository admin, _always_.
- [ ] **3. Environments**: none needed (nothing is deployed).
- [ ] **4. Actions**: Settings → Actions → General: _Require approval for all outside collaborators_; _Workflow
      permissions_: _Read repository contents and packages permissions_.
- [ ] **5. Default branch** `main` (already the default).
- [ ] **6. Code security**: Dependabot alerts, Dependabot security updates, Secret scanning, Push protection; at the
      launch also **Private vulnerability reporting** and **CodeQL default setup** (JavaScript/TypeScript, Rust,
      GitHub Actions).
- [ ] **7. Pull request creation**: private → _Collaborators only_; public → _All users_, and fork pull requests from
      first-time contributors need approval to run workflows.
- [ ] **Features**: Issues on, **Discussions on** at the launch (Announcements, Q&A, Ideas, Show and tell), **Wiki
      off**, Projects off, Sponsorships off.
- [ ] **Labels**: `bug`, `enhancement`, `documentation`, `good first issue`, `help wanted`, `question`, `breaking`,
      `blocker` (`gh label create breaking --color B60205 --description "Breaks a format, setting or command"`,
      `gh label create blocker --color 000000 --description "Blocks the next release"`).
- [ ] **Social preview** at the launch: Settings → General → Social preview → `docs/images/social-preview.png`
      (1280 × 640).

## Release secrets and certificates (owner, before the first `v*` tag)

The release workflow is [release.yml](../.github/workflows/release.yml); the steps are in [deployment.md](deployment.md).

- [ ] **Updater key pair** (required for auto-update): run `pnpm tauri signer generate -w ~/.tauri/markdown-notes.key`
      on your machine, keep the private key and its password in your password manager, then:
  - Settings → Secrets and variables → Actions → New repository secret: `TAURI_SIGNING_PRIVATE_KEY` (the content of
    the `.key` file) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`;
  - put the public key (the `.key.pub` content) into
    `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`. Losing the private key means existing installs can no
    longer update.
- [ ] **Windows code signing** (optional for `0.x`, removes the SmartScreen warning): an OV/EV certificate or Azure
      Trusted Signing; secrets `WINDOWS_CERTIFICATE` (base64 .pfx) and `WINDOWS_CERTIFICATE_PASSWORD`.
- [ ] **macOS signing and notarisation** (optional for `0.x`, paid Apple Developer Program): secrets
      `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`
      (an app-specific password), `APPLE_TEAM_ID`.

## Required checks, by name

| Workflow    | Job name on a pull request          | Job name when called from Build                      |
| ----------- | ----------------------------------- | ---------------------------------------------------- |
| `ci.yml`    | `Format, lint, types, tests`        | `CI / Format, lint, types, tests`                    |
| `ci.yml`    | `End-to-end (desktop, WCAG 2.2 AA)` | `CI / End-to-end (desktop, WCAG 2.2 AA)` (main only) |
| `build.yml` | n/a                                 | `Build (Linux .deb)`                                 |

A documentation-only pull request starts no CI (`paths-ignore`); the admin merges it with the bypass.
