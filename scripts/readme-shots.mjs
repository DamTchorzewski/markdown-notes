// Raw screenshots for the README showcase from the web build and its in-memory demo vault (src/dev/fake-backend.ts),
// filled through the UI with a few made-up notes: 1440x900 at scale 2, dark theme.
// Run `pnpm build && pnpm preview` first, then `pnpm readme:shots` and `pnpm readme:showcase`.
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const base = process.env.SITE_URL ?? "http://localhost:4193";
const out = process.argv[2] ?? ".scratch/readme-shots";
mkdirSync(out, { recursive: true });

const NOTES = {
  Welcome:
    "# Welcome\n\nThis vault is plain Markdown on your disk. Start with the [[Plan]], the [[Trip to Lisbon]] or the [[Reading list]].\n\n#demo\n",
  Plan: "---\ntags: [work]\n---\n# Plan\n\n## Goals\n\n- [ ] Draft the Lisbon budget\n- [ ] Pick the next book\n- [ ] Back up the vault to Git\n\n## Doing\n\n- [ ] Write the weekly review\n- [ ] Tidy the tags\n\n## Done\n\n- [x] Open the demo vault\n- [x] Make the packing list\n\nLinked: [[Trip to Lisbon]], [[Reading list]], [[Weekly review]], [[Packing list]].\n",
  "Trip to Lisbon":
    "---\ntags: [travel]\n---\n# Trip to Lisbon\n\nFour days in May, flights booked. See the [[Packing list]] and the budget in the [[Plan]].\n\n## Days\n\n1. **Alfama** and the castle, tram 28 early in the morning\n2. **Belém**: the tower, the monastery and a pastel de nata\n3. Day trip to **Sintra**\n4. LX Factory and the river at sunset\n\n## To book\n\n- [x] Flights\n- [ ] Sintra train tickets\n- [ ] Fado evening\n\n> Ask about the miradouros at the hotel.\n\n#travel #2026\n",
  "Packing list":
    "# Packing list\n\nFor the [[Trip to Lisbon]].\n\n- [x] Passport\n- [x] Walking shoes\n- [ ] Power adapter\n- [ ] Light jacket\n\n#travel\n",
  "Reading list":
    "---\ntags: [books]\n---\n# Reading list\n\n| Book | Status |\n| --- | --- |\n| The Pragmatic Programmer | done |\n| Designing Data-Intensive Applications | reading |\n| Thinking in Systems | next |\n\nNotes go into the [[Weekly review]].\n",
  "Weekly review":
    "# Weekly review\n\n## What went well\n\n- Finished the [[Plan]] goals for the week\n- Two chapters from the [[Reading list]]\n\n## Next week\n\n- Book the Sintra tickets for the [[Trip to Lisbon]]\n\n#review\n",
};

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
  reducedMotion: "reduce",
  locale: "en-GB",
});
const page = await context.newPage();
const tree = () => page.getByRole("navigation", { name: "Notes and folders" });
const open = (name) => tree().getByRole("button", { name, exact: true }).click();

async function write(name, text) {
  const editor = page.getByRole("textbox", { name: `Text of ${name}` });
  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(text);
  await page.getByRole("status").filter({ hasText: "Saved" }).waitFor();
}

async function shoot(name) {
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(name);
}

await page.goto(base);
await page.getByRole("button", { name: "Open a folder as a vault" }).click();
await tree().waitFor();

// The made-up vault: the two demo notes rewritten, four new ones beside them.
for (const [name, text] of Object.entries(NOTES)) {
  if (name === "Welcome" || name === "Plan") {
    await open(name);
  } else {
    await open("Welcome");
    await page.keyboard.press("Control+n");
    await page.getByRole("heading", { level: 1, name: "Untitled" }).waitFor();
    await tree().getByRole("button", { name: "Rename Untitled" }).click();
    const input = page.getByRole("textbox", { name: "New name for Untitled" });
    await input.fill(name);
    await input.press("Enter");
    await page.getByRole("heading", { level: 1, name }).waitFor();
  }
  await write(name, text);
}

await open("Trip to Lisbon");
await page.getByRole("button", { name: "Live preview", exact: true }).click();
await shoot("desk-note");
await page.getByRole("button", { name: "Split", exact: true }).click();
await shoot("desk-split");
await open("Plan");
await page.getByRole("button", { name: "Board", exact: true }).click();
await shoot("desk-board");
await page.getByRole("button", { name: "Map", exact: true }).first().click();
await shoot("desk-map");
await page.keyboard.press("Escape");
await open("Weekly review");
await page.getByRole("button", { name: "Live preview", exact: true }).click();
await page.keyboard.press("Control+k");
await page.keyboard.press("Backspace");
await page.keyboard.type("lis");
await shoot("desk-palette");
await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Sync off" }).click();
await page.getByLabel("Repository address").fill("git@github.com:me/notes-sync.git");
await shoot("desk-sync");
await browser.close();
