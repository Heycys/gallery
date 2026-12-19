import fs from "node:fs";
import path from "node:path";
import { parse as parseHtml } from "parse5";
import { keptName } from "../../editor/media-store.mjs";
import { escapeAttribute } from "../../shared/escape.mjs";
import { PICTURE_EXT, extOf, setPathOf } from "../../shared/import-types.mjs";
import { absoluteAddress, diskPictures, noteOf, pictureCopy } from "../disk-pictures.mjs";
import { decodeText, titleFromName } from "../import.mjs";
import { lossWords } from "./losses.mjs";
import { markdownGallery } from "./markdown-gallery.mjs";

// 导入 of one Markdown file (T5's L4b; docs/folders.md "Importing"), in the conversion
// worker (../worker.mjs): the file made a Gallery document on the Markdown page's own view (./markdown-gallery.mjs, as 转换为 ›
// Gallery 文档 makes one: no dialect, a file of no folder), then what the conversion leaves where it is made for the import,
// which puts the document in another place: each picture the document shows by a path of the disk (found beside the file, in its
// folder or one in it: ../disk-pictures.mjs, a file of the disk's; or among the files chosen with it, by its path in the folder they
// came in, or by its name for files chosen alone: setPictures) kept as the document's own, named by its bytes as every upload is
// (media-store.mjs keptName), its address assets/<name> (the folder import copies the file there when it writes the document:
// folder-import.mjs picturesFor; a picture of the disk is copied into the import's scratch folder as it is read, and that copy is
// the one written).
// A picture not found, or no picture, is an empty picture block where its figure was (the placeholder a reader of the page fills in
// later: `<figure class="doc-image"></figure>`, the old reading's one rule too), one in a paragraph's words left out, and is said
// (`picture-missing`, its `reason`); one an HTML block kept as written shows stays as written there; a picture of the web or a
// data: address stays as it is (the old import downloaded them: a Markdown page does not either). A link to a file beside the file
// stays as written too (the conversion's, whose document stays beside it) and is said, as the picture not found is: each by the first
// line of the Markdown that names it. Resolves to the page the import writes: { title, text (the document), files: [{ from, name }],
// notes, used, lang, nodes, raws, inert, children }.

const IMAGE_EXT = new Set(PICTURE_EXT);
// A picture not brought in: the empty picture block the editor writes (components/media/write.mjs emptyFigure), a placeholder to fill in.
const EMPTY_PICTURE = '<figure class="doc-image"></figure>';
const CHINESE = /[㐀-鿿]/;
const WEB = /^(?:https?:|data:|\/\/|#)/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const MAX_TITLE = 300;

const decoded = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const cleanTitle = (title) => String(title ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);

// The address of each <img> in HTML, given to `change` (its src as written) and replaced by what it returns (the same: left as
// it is): the document's own picture elements (a pasted <img>) and the sources of the read-only HTML blocks it keeps.
const IMG_SRC = /(<img\b[^>]*?\ssrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
function withPictureAddresses(html, change) {
  return html.replace(IMG_SRC, (all, before, double, single, bare) => {
    const value = double ?? single ?? bare;
    const next = change(value);
    return next === value ? all : `${before}"${escapeAttribute(next)}"`;
  });
}

// The pictures among the files chosen with the Markdown file (`others`: [{ file, name }], uploads; `own`: the Markdown file's name in
// that set). Files of a folder (a name with a path: setPathOf) are found by their paths from the Markdown file's folder in it (a
// leading "/" from that folder, as beside a file of the disk; "../" no further up than the folder they came in: `outside`, the folder
// dropped or chosen itself where every file is in one, as a folder's are): two of one name in two folders are two pictures. Files chosen alone (no name with a path) are found by the last part of the address, as
// they come with no folders. Each answers { file, name (its file's name), key (its path in the set) }, or { refused: "missing" }.
function setPictures(others, own) {
  const keyed = others.map((each) => ({ file: each.file, key: setPathOf(each.name) }));
  const ownKey = setPathOf(own);
  const loose = !ownKey.includes("/") && keyed.every((each) => !each.key.includes("/"));
  const byKey = new Map(keyed.map((each) => [each.key, each]));
  const byName = new Map(keyed.map((each) => [each.key.slice(each.key.lastIndexOf("/") + 1), each]));
  const base = ownKey.includes("/") ? ownKey.slice(0, ownKey.lastIndexOf("/")).split("/") : [];
  // How far up an address may go: to the folder dropped or chosen (every file under one: its name their paths' first part), else to
  // the set's top.
  const floor = !loose && ownKey.includes("/") && keyed.every((each) => each.key.includes("/")) ? 1 : 0;
  const missing = { refused: "missing" };
  const outside = { refused: "outside" };
  return (address) => {
    const clean = decoded(String(address).trim().split("#")[0].split("?")[0]).replace(/\\/g, "/");
    const parts = [...base];
    for (const part of clean.split("/")) {
      if (part === "..") {
        if (!loose && parts.length <= floor) return outside; // out of the folder they came in
        parts.pop();
      } else if (part && part !== ".") parts.push(part);
    }
    const name = parts.at(-1);
    if (!name || !IMAGE_EXT.has(extOf(name))) return missing;
    const hit = loose ? byName.get(name) : byKey.get(parts.join("/"));
    return hit ? { file: hit.file, name, key: hit.key } : missing;
  };
}

/**
 * A file of the disk's pictures (`disk`: diskPictures') and, for one the disk does not give (not there, out of its folder), the
 * pictures dropped or chosen with it (`given`: setPictures' of those uploads, by their names: the desktop app's 导入 hands the
 * file by its path and uploads the pictures dropped with it, which may be anywhere, a Typora file's /Users/… or ../pics/ ones).
 */
export function withGiven(disk, given) {
  if (!given) return disk;
  return (address) => {
    const found = disk(address);
    if (!found.refused || !["missing", "outside"].includes(found.refused)) return found;
    const other = given(address);
    return other.refused ? found : other;
  };
}

/**
 * The document `text` with each picture it shows by a path of the disk kept as the page's own (see above): `find(address)` (the
 * address as the document writes it) gives { file, name, key? } or { refused } (../disk-pictures.mjs diskPictures, setPictures). Each
 * picture read once (pictureCopy: its hash and first bytes; `scratch` given, a copy there, the file the document is written with).
 * One not brought in: its figure an empty picture block (one in a paragraph's words left out), one of an HTML block kept as written
 * left there as written; each said (`notes`: picture-missing, its `reason`). Resolves to { text, files: [{ from, name }], used: [the
 * keys (or names) of the files used], notes }.
 */
async function keepPictures(text, find, lineOf, scratch = null) {
  const kept = new Map(); // an address as written -> its new one, or null (left as it is)
  const files = new Map(); // a name kept -> the file
  const used = new Set();
  const notes = [];
  const missing = new Set();
  const note = (src, words, kind = "picture-missing", reason = null) => {
    if (missing.has(`${kind} ${src}`)) return;
    missing.add(`${kind} ${src}`);
    const line = lineOf(src);
    notes.push({ ...(line ? { line } : {}), kind, name: src, text: words, ...(reason ? { reason } : {}) });
  };
  const kepts = new Set(); // the addresses only an HTML block kept as written shows (left there as written, said so)
  const inline = new Set(); // the addresses only a paragraph's words show (left out, said so)
  const refuse = (value, reason) => note(value, noteOf(value, reason, { kept: kepts.has(value), dropped: inline.has(value) }), "picture-missing", reason);
  const read = new Map(); // a file found -> its name kept, or null (not a picture)
  const settle = async (src) => {
    const value = String(src).trim();
    if (!value || WEB.test(value) || kept.has(value)) return;
    kept.set(value, null);
    if (SCHEME.test(value) || absoluteAddress(value)) { // a full path of a computer's, or a scheme no page loads: never read
      refuse(value, absoluteAddress(value) ? "absolute" : "missing");
      return;
    }
    const found = find(value);
    if (!found || found.refused) {
      refuse(value, found?.refused ?? "missing");
      return;
    }
    if (!read.has(found.file)) {
      try {
        const copy = await pictureCopy(found.file, { scratch, same: found.id ?? null });
        const name = keptName("image", copy.hash, copy.head, found.name);
        files.set(name, copy.file);
        read.set(found.file, name);
      } catch {
        read.set(found.file, null);
      }
    }
    const name = read.get(found.file);
    if (!name) {
      refuse(value, "type");
      return;
    }
    used.add(found.key ?? found.name);
    kept.set(value, `assets/${name}`);
  };
  const change = (src) => {
    const value = String(src).trim();
    return (value && kept.get(value)) || src;
  };
  // Not brought in (settled, and nothing kept for it; a web or data: address is never settled).
  const left = (src) => {
    const value = String(src).trim();
    return Boolean(value) && kept.has(value) && kept.get(value) === null;
  };

  const tree = parseHtml(text, { sourceCodeLocationInfo: true });
  // A picture of its own: the picture of a figure.doc-image (the block a Markdown image alone in its paragraph is made).
  const ownFigure = (img) => img.parentNode?.tagName === "figure" && img.parentNode.attrs?.some((each) => each.name === "class" && /(?:^|\s)doc-image(?:\s|$)/.test(each.value));
  // Inside a block kept as written (its source in data-md-src: what it shows is that source's, left as it is).
  const inKept = (node) => {
    for (let at = node.parentNode; at; at = at.parentNode) if (at.attrs?.some((each) => each.name === "data-md-src")) return true;
    return false;
  };
  // Each <img src> of the document and of the HTML blocks it keeps as written, with the edit its new address makes (none: as it is).
  const visit = (node, each) => {
    for (const child of node.childNodes ?? []) {
      if (child.tagName) {
        const where = child.sourceCodeLocation?.attrs ?? {};
        for (const attribute of child.attrs ?? []) {
          const range = where[attribute.name];
          if (range) each(child, attribute, range);
        }
      }
      visit(child, each);
    }
  };
  // First what it names (and its links said), each picture read; then the addresses written anew.
  const named = [];
  const shownAlone = new Set(); // the addresses a figure of the document shows (an empty picture block in its place when not brought in)
  visit(tree, (child, attribute) => {
    if (child.tagName === "a" && attribute.name === "href") {
      const address = attribute.value.trim();
      if (address && !address.startsWith("#") && !WEB.test(address) && !SCHEME.test(address)) note(address, `指向 ${address} 的链接照原样留着：它指向原文件旁边的文件，在这里不一定打得开`, "link");
    } else if (child.tagName === "img" && attribute.name === "src") {
      named.push(attribute.value);
      (inKept(child) ? kepts : ownFigure(child) ? shownAlone : inline).add(String(attribute.value).trim());
    }
    else if (attribute.name === "data-md-src" && child.attrs.some((each) => each.name === "data-md-kind" && each.value === "image")) {
      // A picture the page keeps as its Markdown (an address it shows no picture of: a full path of a computer's, D:/x.png): never
      // read, said as one not brought in.
      const address = /\]\(\s*<?([^\s>)]+)/.exec(attribute.value)?.[1];
      if (address && absoluteAddress(address)) note(address, noteOf(address, "absolute", { kept: true }), "picture-missing", "absolute");
    }
    else if (attribute.name === "data-md-src" && /<img\b/i.test(attribute.value)) withPictureAddresses(attribute.value, (value) => { named.push(value); kepts.add(String(value).trim()); return value; });
  });
  for (const value of shownAlone) {
    kepts.delete(value);
    inline.delete(value);
  }
  for (const value of inline) kepts.delete(value);
  for (const src of named) await settle(src);
  const edits = [];
  const emptied = new Set(); // the figures made empty picture blocks
  visit(tree, (child, attribute, range) => {
    if (child.tagName === "img" && attribute.name === "src" && left(attribute.value) && !inKept(child)) {
      // Not brought in: its figure (a picture of its own) the empty picture block, one in a paragraph's words left out.
      const figure = child.parentNode;
      const own = ownFigure(child);
      const where = own ? figure.sourceCodeLocation : child.sourceCodeLocation;
      if (!where || emptied.has(figure)) return;
      if (own) emptied.add(figure);
      // One in a paragraph's words: a space on each side of it one space then.
      const end = !own && / /.test(text[where.startOffset - 1] ?? "") && / /.test(text[where.endOffset] ?? "") ? where.endOffset + 1 : where.endOffset;
      edits.push({ start: where.startOffset, end, text: own ? EMPTY_PICTURE : "" });
    } else if (child.tagName === "img" && attribute.name === "src" && !left(attribute.value)) {
      const next = change(attribute.value);
      if (next !== attribute.value) edits.push({ start: range.startOffset, end: range.endOffset, text: `src="${escapeAttribute(next)}"` });
    } else if (attribute.name === "data-md-src" && /<img\b/i.test(attribute.value)) {
      // A read-only block's source, byte for byte, but for the address of a picture it shows: the document is written
      // where the picture is copied to, which is what that address says there (writing it back as Markdown writes it so).
      const next = withPictureAddresses(attribute.value, change);
      if (next !== attribute.value) edits.push({ start: range.startOffset, end: range.endOffset, text: `data-md-src="${escapeAttribute(next)}"` });
    }
  });
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return { text: out, files: [...files].map(([name, from]) => ({ name, from })), used: [...used], notes };
}

/**
 * Markdown file `file` (on the disk; `name`: what it was called, as an upload is: its path in a folder uploaded) made the page the
 * import writes. `pictures`: the other files chosen with it ([{ file, name }], an upload's: where its pictures are, by their paths or
 * names: setPictures), none for a file of the disk (its pictures beside it, in its folder and the folders in it: diskPictures; and
 * `given`, the pictures dropped or chosen with it, uploads [{ file, name }], by their names for one the disk does not give: withGiven);
 * `scratch`: the import's folder, where a picture of the disk is copied as it is read; `lang`: the importing UI's page language
 * (zh-CN or en) for a document with Chinese in it, else the file language's.
 */
export async function markdownImport({ file, name = null, pictures = null, given = null, scratch = null, lang = null }) {
  const base = path.basename(String(name ?? file).replace(/\\/g, "/"));
  const md = decodeText(fs.readFileSync(file));
  // The title of a file of no title of its own is its name as the import names a page (Notion's id and any extension left off).
  const made = await markdownGallery(md, { name: `${titleFromName(base)}.md`, dialect: {}, ...(lang && CHINESE.test(md) ? { lang } : {}) });
  // The line of the Markdown that first names an address (the file's lines: a CRLF file's too).
  const lineOf = (address) => {
    const at = md.indexOf(address);
    return at < 0 ? null : md.slice(0, at).split("\n").length;
  };
  const find = pictures ? setPictures(pictures, name ?? base) : withGiven(diskPictures(file), given?.length ? setPictures(given, base) : null);
  const kept = await keepPictures(made.text, find, lineOf, pictures ? null : scratch);
  const title = cleanTitle(made.title) || titleFromName(base);
  return {
    title, ownTitle: title,
    text: kept.text,
    files: kept.files, used: kept.used,
    notes: [...lossWords(made.counts).map((words) => ({ kind: "loss", text: words.message })), ...kept.notes.sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity))],
    lang: null, nodes: [], raws: [], inert: 0, children: [],
  };
}
