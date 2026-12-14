import "./i18n";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";

async function start(): Promise<void> {
  if (!("__TAURI_INTERNALS__" in window)) {
    const { installFakeBackend } = await import("./dev/fake-backend");
    installFakeBackend();
  }
  const root = document.getElementById("root");
  if (!root) throw new Error("missing #root");
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
