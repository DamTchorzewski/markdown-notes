import type { TFunction } from "i18next";

import { isVaultError } from "./ipc";

/** A message for the user, translated from the error kind the Rust side sends. */
export function describeError(t: TFunction, error: unknown): string {
  if (isVaultError(error)) return t(`errors.${error.kind}`, { detail: error.message });
  return t("errors.unknown", { detail: String(error) });
}
