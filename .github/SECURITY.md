# Security policy

## Supported versions

| Version | Supported         |
| ------- | ----------------- |
| 1.x     | yes               |
| < 1.0   | no (pre-releases) |

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately through GitHub:
**Security → Report a vulnerability** on this repository (Private vulnerability reporting).

Include the version, the operating system, the steps to reproduce and what an attacker could do. You will get an
answer within 7 days, and a fix or a plan within 30 days for a confirmed issue. You are credited in the release notes
unless you ask otherwise.

What is in scope: a note, attachment or imported ZIP that makes the app read or write outside the vault or run script
in the window; the encryption of notes (`age`, the handling of passphrases and decrypted text); the updater (a package
installed without a valid signature); the Tauri capabilities granted to the web view.
