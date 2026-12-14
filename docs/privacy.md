# Privacy

Markdown Notes is local-first: your notes, attachments, the index and the settings stay on your machine. This page
lists every network call the app makes and what it sends. There is **no telemetry, analytics or crash reporting**, and
none is planned to be on by default.

| Call         | When                                                                                           | Sends                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| update check | at start, when _Settings → Check for new versions at start_ is on; or from the command palette | an HTTP GET of `latest.json` from this repository's GitHub releases; no identifier, no data of yours |
| update       | only when you click _Install and restart_                                                      | an HTTP GET of the installer named in `latest.json`; its signature is checked before it is installed |

The check is done by the Rust side (`tauri-plugin-updater`, [ADR 0007](adr/0007-tauri-action-releases-and-updater.md));
GitHub sees your IP address and the app's user agent, as for any download. The web view itself has no network access
(the content security policy allows no remote origin).

Notes locked with a password ([ADR 0008](adr/0008-vault-key-and-auto-lock.md)) are decrypted only in memory; their
text is never written to the search index, the version history or any other file.
