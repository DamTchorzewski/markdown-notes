// Helpers for the vault's relative `/` paths (the same rules as crates/vault-core/src/vault.rs).

export function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function join(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

/** The note's title: its file name without `.md` (or `.md.age` for an encrypted note). */
export function noteTitle(path: string): string {
  return nameOf(path).replace(/\.md(\.age)?$/i, "");
}

/** True for a note encrypted with `age` (`*.md.age`). */
export const isEncryptedNote = (path: string) => /\.md\.age$/i.test(path);

/** True when `path` is `ancestor` or inside it. */
export function isWithin(path: string, ancestor: string): boolean {
  return ancestor === "" || path === ancestor || path.startsWith(`${ancestor}/`);
}

/** Where `path` ends up after `from` was renamed or moved to `to` (unchanged when it was not inside `from`). */
export function rebase(path: string, from: string, to: string): string {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
}
