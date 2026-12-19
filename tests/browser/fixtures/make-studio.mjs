import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { baseOf, checkConversion, convertDocument, driveOf } from "../../../src/migrations/convert.mjs";

// The browser scenarios' fixtures in the new layout (unified folders;
// tests/browser/harness.mjs "the folder studio"): each old fixture of this folder (<slug>/doc.html, doc.json, assets/) made a
// Gallery document of one .html by the migration's own converter (src/migrations/convert.mjs convertDocument), written to
// studio/<slug>/<slug>.html with its assets/ beside it (its relative references the same: the folder is the same), its Native
// ID one of its own worked out of its slug (the same at every run: a scenario reads it), its description and look those of its
// doc.json. Run again (node tests/browser/fixtures/make-studio.mjs) after an old fixture changes; the files it writes are
// committed. The old fixtures stay: the unit tests (checks, natural, references…) read them.

const here = path.dirname(fileURLToPath(import.meta.url));
const studio = path.join(here, "studio");

// A UUID (version 4's shape) worked out of `slug`: the fixture's Native ID.
export function fixtureNativeId(slug) {
  const hex = createHash("sha256").update(`gallery-browser-fixture:${slug}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const fixtures = [];
for (const entry of await fs.readdir(here, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name === "studio") continue;
  if (await fs.stat(path.join(here, entry.name, "doc.html")).catch(() => null)) fixtures.push(entry.name);
}
await fs.rm(studio, { recursive: true, force: true });
for (const slug of fixtures) {
  const from = path.join(here, slug);
  const source = await fs.readFile(path.join(from, "doc.html"), "utf8");
  const meta = JSON.parse(await fs.readFile(path.join(from, "doc.json"), "utf8").catch(() => "{}"));
  const facts = {
    nativeId: fixtureNativeId(slug),
    description: meta.description,
    look: meta.look,
    from: `${slug}/doc.html`,
    to: `${slug}/${slug}.html`,
    base: baseOf(here),
    drive: driveOf(here),
    moved: () => null,
    targetOf: () => null,
    addressOf: () => null,
  };
  const made = convertDocument(source, facts);
  if (made.problem) throw new Error(`${slug}: not converted (${made.problem})`);
  const problems = checkConversion(source, made.text, facts);
  if (problems.length) throw new Error(`${slug}: the conversion's check: ${problems.join("; ")}`);
  await fs.mkdir(path.join(studio, slug), { recursive: true });
  await fs.writeFile(path.join(studio, slug, `${slug}.html`), made.text);
  const assets = path.join(from, "assets");
  if (await fs.stat(assets).catch(() => null)) await fs.cp(assets, path.join(studio, slug, "assets"), { recursive: true });
  console.log(`studio/${slug}/${slug}.html (${made.links.relinked} references written again)`);
}
