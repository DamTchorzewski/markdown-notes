# Testing

How the tests are organised and run. The scripts are in the README; CI runs them on every pull request
([ci.yml](../.github/workflows/ci.yml)).

| Suite            | Tool                                | Where                                | Proves                                                                                                              |
| ---------------- | ----------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Rust unit        | `cargo test`                        | next to the code in `crates/*/src`   | parsing, paths, the index, on temporary vaults                                                                      |
| Rust integration | `cargo test`                        | `crates/vault-core/tests/` (from M1) | whole operations on a vault in a temporary folder                                                                   |
| UI unit          | Vitest (jsdom)                      | `src/**/*.test.ts(x)`                | i18n, stores, helpers; the locales have the same keys                                                               |
| End to end       | Playwright + `@axe-core/playwright` | `tests/e2e/`                         | the UI flows against the fake backend; WCAG 2.2 AA in light and dark; no console errors; no request to another host |

- The e2e tests run the production build of the UI (`pnpm build && pnpm preview`, port 4193) with
  `src/dev/fake-backend.ts` answering the commands; they never touch a real vault.
- The real binary is smoke-tested by hand before each release on Windows, macOS and Linux (open a vault, edit, search,
  rename, encrypt).
- A bug fix comes with the test that would have caught it.
