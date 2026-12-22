#!/usr/bin/env node
// Usage: node desktop/scripts/file-types.mjs            says whether desktop/main/file-types.json is what the rows make (exit 1 if not)
//        node desktop/scripts/file-types.mjs --write    writes it
//        node desktop/scripts/file-types.mjs --mac      prints the mac.fileAssociations block of electron-builder.yml
//
// The list of the files the system offers Gallery for (docs/desktop.md "Opening files from the system"): one place says it, the rows
// of the format registry (src/shared/format-rows.mjs: `open.associate`, a boolean on every row), and this script makes of them the
// three copies the desktop project cannot import them for:
//   desktop/main/file-types.json   what the main process reads (设置 › 文件关联's list of formats) and the installer's helper reads
//                                  (the ProgIDs it adds to the system's registry, each with its document icon): one
//                                  { ext, progId, icon, names: { zh, en } } an extension
//   electron-builder.yml           mac.fileAssociations, by type, the macOS Info.plist's CFBundleDocumentTypes (rank Alternate: a
//                                  candidate of the system's 打开方式, never its default; CFBundleTypeIconFile the type's document icon)
//   the installer's ProgIDs        one per extension, `HeycysGallery.` and the extension without its dot: the name is never changed
//                                  (what the person's own choice of Gallery as the default is remembered by, the system's, not
//                                  ours); the name keeps the account's name in the one written form the public tree allows
// tests/unit/desktop-assoc.mjs holds the three to the rows (and the file to what this makes), so that a format added or taken out
// of the list is one field changed, this script run with --write, and a test that says which copy was left behind.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMATS, PREVIEWS } from "../../src/shared/format-rows.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const TYPES_FILE = path.join(here, "..", "main", "file-types.json");

/** What the system's lists call each kind of file, in the two languages of the installer and of the app (an extension of the list with no name here stops the script). */
export const TYPE_NAMES = Object.freeze({
  ".md": { zh: "Markdown 文档", en: "Markdown document" },
  ".markdown": { zh: "Markdown 文档", en: "Markdown document" },
  ".html": { zh: "HTML 文档", en: "HTML document" },
  ".htm": { zh: "HTML 文档", en: "HTML document" },
  ".csv": { zh: "CSV 表格", en: "CSV table" },
  ".tsv": { zh: "TSV 表格", en: "TSV table" },
  ".jsonl": { zh: "JSON Lines 数据", en: "JSON Lines data" },
  ".ndjson": { zh: "JSON Lines 数据", en: "JSON Lines data" },
  ".json": { zh: "JSON 文件", en: "JSON file" },
  ".yaml": { zh: "YAML 文件", en: "YAML file" },
  ".yml": { zh: "YAML 文件", en: "YAML file" },
  ".txt": { zh: "文本文档", en: "Text document" },
  ".log": { zh: "日志文件", en: "Log file" },
});

/**
 * The document icon of each kind of file (desktop/build/doc-icons/<name>.ico and .icns, made by desktop/scripts/make-doc-icons.mjs):
 * one design, the format told by its drawing and short name; the extensions of one format share it.
 */
export const TYPE_ICONS = Object.freeze({
  ".md": "markdown", ".markdown": "markdown", ".html": "html", ".htm": "html", ".csv": "csv", ".tsv": "tsv", ".jsonl": "jsonl",
  ".ndjson": "jsonl", ".json": "json", ".yaml": "yaml", ".yml": "yaml", ".txt": "txt", ".log": "log",
});

/** The program identifier of the files of extension `extension` (".md"): `HeycysGallery.md`. */
export const progIdOf = (extension) => `HeycysGallery.${extension.replace(/^\./, "")}`;

/** The extensions the rows offer Gallery for, each once, in the rows' order (a plain page's and a Gallery document's .html are one). */
export const associatedExtensions = (rows = [...FORMATS, ...PREVIEWS]) => [...new Set(rows.filter((row) => row.open?.associate === true).flatMap((row) => row.match.extensions ?? []))];

/** The list: [{ ext, progId, icon, names: { zh, en } }], one for each extension the rows offer. */
export function fileTypes(rows) {
  return associatedExtensions(rows).map((ext) => {
    const names = TYPE_NAMES[ext];
    if (!names) throw new Error(`${ext} is offered to the system (open.associate) but has no name in TYPE_NAMES (desktop/scripts/file-types.mjs): add it, in Chinese and in English`);
    const icon = TYPE_ICONS[ext];
    if (!icon) throw new Error(`${ext} is offered to the system (open.associate) but has no document icon in TYPE_ICONS (desktop/scripts/file-types.mjs): add one (desktop/scripts/make-doc-icons.mjs draws it)`);
    return { ext, progId: progIdOf(ext), icon, names: { zh: names.zh, en: names.en } };
  });
}

/** The text of desktop/main/file-types.json: an entry a line. */
export const renderTypes = (types = fileTypes()) => `[\n${types.map((type) => `  ${JSON.stringify(type)}`).join(",\n")}\n]\n`;

/**
 * The list as electron-builder's mac.fileAssociations says it: the extensions of one name together, the English name, an editor that
 * is only an alternate, and the type's document icon (build/doc-icons/<name>.icns: electron-builder copies it into the app's
 * Resources and names it in CFBundleTypeIconFile).
 */
export function macAssociations(types = fileTypes()) {
  const byName = new Map();
  for (const type of types) {
    if (!byName.has(type.names.en)) byName.set(type.names.en, { ext: [], icon: type.icon });
    byName.get(type.names.en).ext.push(type.ext.replace(/^\./, ""));
  }
  return [...byName].map(([name, { ext, icon }]) => ({ ext, name, role: "Editor", rank: "Alternate", icon: `doc-icons/${icon}` }));
}

/** The block as it stands in electron-builder.yml, under `mac:`. */
export const renderMac = (associations = macAssociations()) => [
  "  fileAssociations:",
  ...associations.flatMap((each) => [`    - ext: [${each.ext.join(", ")}]`, `      name: ${each.name}`, `      role: ${each.role}`, `      rank: ${each.rank}`, `      icon: ${each.icon}`]),
].join("\n") + "\n";

/** The file as it is on the disk, its line ends read as one kind (a checkout may have changed them). */
export const readTypes = (file = TYPES_FILE) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--mac")) process.stdout.write(renderMac());
  else if (process.argv.includes("--write")) {
    fs.writeFileSync(TYPES_FILE, renderTypes());
    console.log(`${TYPES_FILE}  ${fileTypes().length} extensions`);
  } else if (readTypes() === renderTypes()) console.log(`${TYPES_FILE} is what the rows make (${fileTypes().length} extensions)`);
  else {
    console.error(`${TYPES_FILE} is not what the rows make: run node desktop/scripts/file-types.mjs --write`);
    process.exitCode = 1;
  }
}
