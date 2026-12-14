# Privacy

Markdown Notes is local-first: your notes, attachments, the index and the settings stay on your machine. This page
lists every network call the app makes and what it sends. There is **no telemetry, analytics or crash reporting**, and
none is planned to be on by default.

| Call | When | Sends |
| ---- | ---- | ----- |
| none | -    | -     |

The update check of the release milestone (M7, [ADR 0007](adr/0007-tauri-action-releases-and-updater.md)) will be
added here in the same pull request: an HTTP GET of `latest.json` from the GitHub releases of this repository, with
no identifier, and a switch in the settings to turn it off.
