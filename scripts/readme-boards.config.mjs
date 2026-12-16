// The README showcase (see scripts/readme-showcase.mjs): Notewright palette, warm charcoal with a coral accent.
export default {
  name: "Notewright",
  tagline: "Markdown notes on your disk, with links, a board and a map",
  chips: "Local-first · Windows · macOS · Linux · open source",
  url: "Notewright",
  logo: "docs/images/logo.svg",
  out: "docs/images/boards",
  palette: {
    bg: "#0f0c0b", glow1: "rgba(232,115,90,.22)", glow2: "rgba(194,85,63,.20)", grid: "rgba(230,200,190,.06)",
    text: "#f3ebe7", muted: "#a8988f", border: "#2f2724", chip: "rgba(28,23,21,.8)", accent: "#e8735a",
    frame: "#3a302c", ring: "rgba(232,115,90,.14)", surface: "#1c1816", chrome: "#171311", urlbg: "#241e1b",
    phoneBar: "#1c1816",
  },
  boards: [
    { name: "hero", kind: "hero", desktop: ".scratch/readme-shots/desk-note.png", width: 1300 },
    { name: "board", kind: "feature", index: "01 / 05", title: "Board", subtitle: "Every heading with a task list becomes a column; the note stays Markdown", desktop: ".scratch/readme-shots/desk-board.png" },
    { name: "map", kind: "feature", index: "02 / 05", title: "Map of links", subtitle: "Every note and wiki link, filtered by folder and tag", desktop: ".scratch/readme-shots/desk-map.png" },
    { name: "split", kind: "feature", index: "03 / 05", title: "Source and preview", subtitle: "Live preview, split or plain source, with an outline and backlinks", desktop: ".scratch/readme-shots/desk-split.png" },
    { name: "palette", kind: "feature", index: "04 / 05", title: "Search or run a command", subtitle: "Ctrl+K finds a note by name; > runs any command", desktop: ".scratch/readme-shots/desk-palette.png" },
    { name: "sync", kind: "feature", index: "05 / 05", title: "Encrypted Git sync", subtitle: "Your own repository; every file and name is encrypted before it leaves", desktop: ".scratch/readme-shots/desk-sync.png" },
  ],
};
