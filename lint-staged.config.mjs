// Staged TypeScript goes through ESLint and Prettier, Rust through rustfmt, the rest through Prettier.
const config = {
  "*.{ts,tsx,mjs}": ["eslint --fix", "prettier --write"],
  "*.{md,json,css,yml,yaml,html}": "prettier --write",
  "*.rs": (files) => `rustfmt --edition 2024 ${files.map((f) => `"${f}"`).join(" ")}`,
};

export default config;
