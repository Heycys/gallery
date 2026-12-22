import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { dataDirectory } from "./gallery-paths.mjs";
import { lookOf } from "./document-look.mjs";
import { writeAtomic } from "./files.mjs";
import { jsonLevelOf } from "./json-level.mjs";
import { textStepOf } from "./text-size.mjs";

// The user's one default look (外观: appearance.json of the data folder), what every document shows where it says nothing of its
// own (./document-look.mjs effectiveLook: a document's own look wins field by field; a page of instructions shows none). Rendering,
// a document's facts and the export all read it here. An old workspace's default look (its gallery.json's `look`) is not read
// here: what an old workspace said is the migration's to carry (src/migrations/).
//
// The same file keeps the global text/source size separately. A fresh revision on every explicit global choice
// supersedes earlier per-file sizes without opening or rewriting their metadata. Older preferences have no revision.
// And the level every JSON's tree opens to (`json`: 0.5.2's 应用到全部 of 展开层级, ./json-level.mjs), by the same rule: a fresh
// revision on each 应用到全部, a file's own level (its meta.json's jsonLevel) counted only while it is of that revision.

const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};
const parsed = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
};
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * The default look (lookOf's form), {} for none: appearance.json's `look`, whatever `root` is (the folder, scratch folder or app
 * root that asks: every one shows the user's one default).
 */
export function workspaceLook(root) {
  const text = readText(globalLookFile());
  if (text === null) return {};
  const value = parsed(text);
  return plain(value.look) ? lookOf(value.look) : {};
}

// Only a synchronized size has a basis, so legacy steps still follow the local font.
const textOf = (value) => {
  const size = plain(value) ? textStepOf(value.size) : null;
  if (size === null) return {};
  if ((value.basis === "mono" || value.basis === "sans") && typeof value.revision === "string" && value.revision) {
    return { size, basis: value.basis, revision: value.revision };
  }
  return size ? { size } : {};
};

export function textLook() {
  return { size: 0, ...textOf(parsed(readText(globalLookFile())).text) };
}

// The JSON trees' default as appearance.json keeps it: { level, revision }, or {} (none, or one that does not read).
const jsonOf = (value) => {
  const level = plain(value) ? jsonLevelOf(value.level) : null;
  return level !== null && typeof value.revision === "string" && value.revision ? { level, revision: value.revision } : {};
};

/** The level every JSON's tree opens to: { level (1 when none was chosen), revision? (none: no 应用到全部 yet) }. */
export function jsonLook() {
  return { level: 1, ...jsonOf(parsed(readText(globalLookFile())).json) };
}

/** appearance.json of the data folder: { look, text, json }, the user's default look (外观), a text page's default size and a JSON tree's default level. */
export const globalLookFile = () => path.join(dataDirectory(), "appearance.json");

// appearance.json written as `change(now)` makes it (now: what it says, { look?, text?, json? }), all at once, nothing written when it says
// that already; refused when the file changed under the write.
async function writeAppearance(change) {
  const file = globalLookFile();
  const text = await fs.readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
  const now = text === null ? {} : parsed(text);
  const next = JSON.stringify(change(now), null, 2) + "\n";
  if (text === next) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  if (!await writeAtomic(file, next, { expect: text })) throw new Error("Global appearance changed; try again");
}
// Keep the synchronized basis and revision even for a zero step; and the JSON trees' default as it is (each write of one part
// keeps the others).
const withText = (body, now) => {
  const text = textOf(now.text);
  return Object.keys(text).length ? { ...body, text } : body;
};
const withJson = (body, now) => {
  const json = jsonOf(now.json);
  return Object.keys(json).length ? { ...body, json } : body;
};

/** `look` written as the user's default look (lookOf: each default left out), all at once; a text page's default size kept as it is. */
export async function writeGlobalLook(look) {
  await writeAppearance((now) => withJson(withText({ look: lookOf(look) }, now), now));
}

/** Apply the displayed size everywhere, even when reapplying the same number or step zero. */
export async function writeGlobalTextLook({ size, basis }) {
  const text = { size, basis, revision: randomUUID() };
  await writeAppearance((now) => withJson(withText(plain(now.look) ? { look: lookOf(now.look) } : {}, { text }), now));
}

/**
 * 应用到全部 of a JSON's 展开层级: `level` (jsonLevelOf's) the level every JSON's tree opens to, a fresh revision each time (the same
 * level again too), so that every file's own level chosen before it is passed over; the look and the text's size kept as they are.
 * Resolves to { level, revision }.
 */
export async function writeGlobalJsonLook({ level }) {
  const chosen = jsonLevelOf(level);
  if (chosen === null) throw new Error("No such level");
  const json = { level: chosen, revision: randomUUID() };
  await writeAppearance((now) => ({ ...withText(plain(now.look) ? { look: lookOf(now.look) } : {}, now), json }));
  return json;
}
