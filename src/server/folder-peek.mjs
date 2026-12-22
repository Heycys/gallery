import fs from "node:fs/promises";
import path from "node:path";
import { parse } from "parse5";
import { withoutDraftNote } from "../formats/gallery-html/index.mjs";
import { bareName, fileKindOf } from "../shared/format-rows.mjs";
import { folderKey } from "../shared/folders.mjs";
import { recordPlace } from "../shared/record-place.mjs";
import { partsRefusal } from "../shared/resource-rules.mjs";
import { EMBED_FILE_MOST } from "./folder-embeds.mjs";
import { secretName } from "./folder-names.mjs";

// 0.5.2 双链 (docs/folders.md "Links, peeks and backlinks", "Peeks"): what a peek (the card a pointer resting on a page block, a
// wikilink or a link to a file of the folder brings up) shows of its target, made by the folder's runtime with its `deps`
// (./folder-runtime.mjs linkDeps) and answered through its route:
//   GET /__gallery/folder/peek?from=&href=|wiki=[&target=]       the target's words, picture or facts, read only
// The link read as a click reads it (deps.resolve: GET folder/resolve's answer, its 404, 409 and 400 sent as they are), then:
//   a Markdown document   its words as an embed shows them (./folder-embeds.mjs snippet: the note's view made safe, read again as a
//                         browser reads it and built anew by hand; the page walks it once more, editor/page/folder-embeds.mjs
//                         embedFragment): the block or the heading's section the link leads to, else the note from its start, at
//                         most PEEK_HTML_MOST characters of HTML, its embeds none opened;
//   a Gallery document    its words alone, no HTML of it at all (galleryWords: [{ t, text }], the page puts them in by textContent):
//                         the block or the heading's section, else its first PEEK_BLOCKS_MOST blocks;
//   a picture             its address through the folder's media route (resolve's `picture`: a file of this folder alone);
//   any other file        its name, format, size and time (a PDF, a CSV, a page of the web…: no byte of it read).
// Read only, never written, nothing of it kept but its answer: a document past EMBED_FILE_MOST (512 KB), a cloud drive's
// placeholder (more than 1 KB, no block on the disk: nativeOfDoc's rule) and a path with a hidden or a secret's part are said by
// their facts alone, none of their bytes read. Another registered folder's document is shown by that folder's runtime (one of
// deps.running(): its own peek's contentOf, with its own settings), never one opened for it: a folder not open its facts alone.
// What is shown of a document is kept by its id, its file's size and time and the part asked, the last PEEK_KEPT of them.

/** The most characters of a Markdown peek's HTML (its elements closed after). */
export const PEEK_HTML_MOST = 6000;
/** The most blocks a Gallery document's peek gives from its start (or of a section, or a block that holds blocks). */
export const PEEK_BLOCKS_MOST = 12;
/** The most characters of a Gallery document's peek in all, and of one of its blocks. */
export const PEEK_WORDS_MOST = 6000;
export const PEEK_BLOCK_WORDS = 500;
/** The most rows of a table a Gallery document's peek gives. */
const TABLE_ROWS = 6;
/** The most answers kept (by document, size, time and part). */
export const PEEK_KEPT = 200;

// What a file that is no document is, for its card's icon: by its format's row or its preview's (shared/format-rows.mjs).
const TYPES = { image: "picture", pdf: "pdf", audio: "media", video: "media", csv: "data", jsonl: "data", xlsx: "data", json: "data", yaml: "data", text: "text", latex: "text", code: "text", "web-html": "web" };
/** A file's type for its peek's icon: picture, pdf, media, data, text, web or other, by its format (a row's id) or null. */
export const peekType = (format) => TYPES[format] ?? "other";

/** The peek's route of a folder, made with its runtime's `deps`. */
export function createPeek(deps) {
  const kept = new Map(); // key -> Promise of { html, cut } | { blocks, cut } | { why }

  // What is shown of document `docId`'s part `block`, read once for its file as it is (`key`), the last PEEK_KEPT kept.
  function keptOf(key, make) {
    let got = kept.get(key);
    if (got) {
      kept.delete(key);
      kept.set(key, got);
      return got;
    }
    got = Promise.resolve().then(make);
    kept.set(key, got);
    // A failure, or a file that did not read (held by another program now), asked again next time.
    got.then((made) => { if (made?.why === "unreadable" && kept.get(key) === got) kept.delete(key); }, () => { if (kept.get(key) === got) kept.delete(key); });
    while (kept.size > PEEK_KEPT) kept.delete(kept.keys().next().value);
    return got;
  }

  /**
   * What a peek shows of document `docId` of this folder: { kind: "doc" | "file", title, icon, format, size, mtime, and its words:
   * html and cut (Markdown), blocks and cut (Gallery), or why none ("large", "placeholder", "hidden", "unreadable") }, `missing:
   * "block"` where `block` names none of it; null for no document of that id. `block` as the folder's resolve says it.
   */
  async function contentOf(docId, { block = null } = {}) {
    const store = deps.store;
    const record = store?.recordOf(docId);
    const facts = record ? deps.factsOf(docId) : null;
    if (!facts) return null;
    const format = deps.referableFormat(docId, record.format);
    // A hidden part or a secret's in its path (one opened by its path has a record): its name alone, no size, no time, no title.
    const hidden = refusedPath(record.path);
    // Its file by its real path still in the folder (a folder of its path swapped for a link out: none of it, its size neither).
    const file = hidden ? null : store.fileOf(docId);
    const real = file ? await inFolder(file) : null;
    const stat = real ? await fs.stat(real).catch(() => null) : null;
    const sure = stat?.isFile() ? { size: stat.size, mtime: stat.mtimeMs } : {};
    if (!format) return { kind: "file", title: facts.name, icon: facts.icon ?? null, format: facts.format, type: peekType(facts.format), ...sure, ...(hidden ? { why: "hidden" } : {}) };
    const why = hidden ? "hidden" : !stat?.isFile() ? "unreadable" : stat.size > 1024 && stat.blocks === 0 ? "placeholder" : stat.size > EMBED_FILE_MOST ? "large" : null;
    // Its head as a page block says it (describe: a Gallery document's header, its file read) only of a file read at all: of one
    // hidden, out of the folder or a cloud drive's placeholder (a read would fetch it) its file's name (the review's).
    const shown = why && why !== "large" ? null : await deps.describe(docId).catch(() => null);
    const head = { kind: "doc", title: shown?.title || bareName(facts.name), icon: shown?.icon ?? null, format, ...sure };
    if (why) return { ...head, why };
    const vault = Boolean(deps.dialect()?.obsidian);
    const key = [docId, stat.size, stat.mtimeMs, block ?? "", vault ? 1 : 0, head.title].join("\0");
    const words = await keptOf(key, () => (format === "markdown" ? markdownWords(docId, block, vault, head.title) : galleryWordsOf(docId, block)));
    return { ...head, ...words };
  }

  // A Markdown document's: as an embed shows it (snippet), in a vault as Obsidian's reading view shows it, its links leading
  // nowhere marked.
  async function markdownWords(docId, block, vault, name) {
    const made = await deps.embeds.snippet(docId, { block, most: PEEK_HTML_MOST, reading: vault, links: vault, name });
    if (made.problem) return { why: made.problem };
    return { html: made.html, cut: made.cut, ...(made.missing ? { missing: made.missing } : {}) };
  }
  // A Gallery document's: its words (galleryWords), its file read as any reader reads it (textOf, at most EMBED_FILE_MOST).
  async function galleryWordsOf(docId, block) {
    const read = await deps.textOf(docId, { limit: EMBED_FILE_MOST }).catch(() => null);
    if (!read || read.problem) return { why: read?.problem === "large" ? "large" : "unreadable" };
    return galleryWords(read.text, { block });
  }

  // A file of the folder that is no document (resolve's "other"): its facts, its picture's address; none of its bytes read.
  async function fileFacts(led) {
    const relative = String(led.path ?? "");
    const name = path.posix.basename(relative);
    const dir = path.posix.dirname(relative) === "." ? "" : path.posix.dirname(relative);
    const kind = fileKindOf(name);
    const format = kind.kind === "unknown" ? null : kind.row.id;
    const type = peekType(format);
    const out = { ok: true, kind: "file", name, title: name, path: relative, dir, parent: dir || null, format, type };
    if (refusedPath(relative, type === "picture" ? "picture" : "link")) return { ...out, why: "hidden" };
    const real = await inFolder(path.join(deps.root, ...relative.split("/")));
    const stat = real ? await fs.stat(real).catch(() => null) : null;
    if (!stat?.isFile()) return { ...out, why: "unreadable" };
    return { ...out, size: stat.size, mtime: stat.mtimeMs, ...(type === "picture" && led.picture ? { src: led.picture } : {}) };
  }
  // A file at absolute `target` by its real path still in the folder: that real path, or null (a link out of it).
  async function inFolder(target) {
    const real = await fs.realpath(target).catch(() => null);
    const root = real ? await fs.realpath(deps.root).catch(() => deps.root) : null;
    if (!real) return null;
    const [inner, outer] = [folderKey(real), folderKey(root)];
    return inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep) ? real : null;
  }

  // GET peek?from=&href=|wiki=[&target=]: the link read as a click reads it (resolve), then what it leads to as above.
  async function peek(query, { signal } = {}) {
    const { from } = query;
    const href = query.href ?? null;
    const wiki = query.wiki ?? null;
    const target = query.target ?? null;
    if ((href === null) === (wiki === null) || (target !== null && target.length > 64)) return [400, { ok: false, reason: "link" }];
    const [status, led] = await deps.resolve(from, { href, wiki, target });
    if (status !== 200 || !led?.ok) return [status, led];
    if (led.kind === "other") return [200, await fileFacts(led)];
    if (led.kind !== "doc" || !led.doc) return [200, led]; // a page of the web, a folder: as resolve says them
    // The page went away meanwhile (the pointer left): nothing of it read.
    if (signal?.aborted) return [200, { ok: false, reason: "gone" }];
    const doc = led.doc;
    const across = led.folder && led.folder !== deps.id ? led.folder : null;
    const owner = across ? deps.running().find((each) => each.project === across) ?? null : null;
    const module = across ? owner?.runtime?.linkModules?.()?.peek ?? null : api;
    // Its folder's path, another folder's after that folder's name ("@"'s list's `parent`; a folder not open its path alone).
    const parent = [owner?.name, doc.dir].filter(Boolean).join(" / ") || null;
    const head = {
      ok: true, slug: doc.id, ...(across ? { folder: across } : {}), name: doc.name, path: doc.path, dir: doc.dir ?? "", parent,
      block: led.block ?? null, ...(led.anchor ? { anchor: led.anchor } : {}),
    };
    const shown = module?.contentOf ? await module.contentOf(doc.id, { block: led.block ?? null }) : undefined;
    if (shown === null) return [404, { ok: false, reason: "missing" }];
    // Another folder's whose runtime is not open: its facts as resolve gave them.
    if (shown === undefined) {
      const kind = doc.format === "markdown" || doc.format === "gallery-html" ? "doc" : "file";
      return [200, { ...head, kind, title: kind === "doc" ? bareName(doc.name) : doc.name, icon: doc.icon ?? null, format: doc.format, ...(kind === "file" ? { type: peekType(doc.format) } : {}), why: "closed" }];
    }
    return [200, { ...head, ...shown }];
  }

  const api = { routes: { peek }, contentOf, close() { kept.clear(); } };
  return api;
}

// Whether a path of the folder (posix, from its root) is one a peek reads nothing of: a hidden part or a secret's (`purpose` a
// picture's: a secret's alone, as a page's picture may be in an Obsidian vault's .attachments), a name of a secret.
const refusedPath = (relative, purpose = "link") => {
  const parts = String(relative ?? "").split("/");
  return Boolean(partsRefusal(parts, purpose)) || secretName(parts.at(-1) ?? "");
};

// ---------- a Gallery document's words ----------

const HEADING = /^h([1-6])$/;
// Elements none of whose words a peek shows: what runs, loads or takes input, what the page hides (a card's dialog, a disclosure
// shut, a sheet's tabs), the title (the peek's head says it) and Gallery's own marks.
const UNSHOWN = new Set(["script", "style", "template", "noscript", "svg", "math", "iframe", "frame", "object", "embed", "canvas", "audio", "video", "img", "picture", "source", "track", "input", "button", "select", "textarea", "option", "dialog", "head", "link", "meta", "base", "map", "area"]);
const UNSHOWN_CLASSES = [" doc-header ", " doc-icon ", " doc-code-title ", " doc-sheet-tabs ", " doc-md-footnotes ", " doc-link-mention-icon "];
// Elements that stand as blocks (a paragraph's words do not run on into them).
const BLOCKS = new Set(["p", "div", "section", "article", "aside", "header", "footer", "nav", "main", "figure", "figcaption", "blockquote", "pre", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "details", "summary", "hr", "address", "fieldset", "form", "h1", "h2", "h3", "h4", "h5", "h6", "dialog", "menu", "hgroup"]);
const LINE = "\u2028"; // a line break kept through the white space folded (a <br>)

const attr = (node, name) => node.attrs?.find((each) => each.name === name)?.value ?? null;
const classOf = (node) => ` ${attr(node, "class") ?? ""} `;
const unshown = (node) => UNSHOWN.has(node.tagName) || attr(node, "hidden") !== null || attr(node, "data-doc-dev") !== null || attr(node, "data-md-kind") === "footnote" || UNSHOWN_CLASSES.some((name) => classOf(node).includes(name));
const isBlock = (node) => Boolean(node.tagName) && BLOCKS.has(node.tagName);
const hasBlocks = (node) => (node.childNodes ?? []).some((child) => isBlock(child) && !unshown(child));
// The white space of words folded as a page shows them (a <br>'s line kept).
const squash = (text) => text.replace(/[ \t\n\r\f]+/g, " ").replace(new RegExp(` ?${LINE} ?`, "g"), "\n").trim();
const firstOf = (node, tag) => {
  for (const child of node?.childNodes ?? []) {
    if (child.tagName === tag) return child;
    const found = child.tagName ? firstOf(child, tag) : null;
    if (found) return found;
  }
  return null;
};
const byId = (root, id) => {
  const stack = [...(root?.childNodes ?? [])];
  while (stack.length) {
    const node = stack.shift();
    if (!node.tagName) continue;
    if (attr(node, "data-block-id") === id) return node;
    stack.unshift(...(node.childNodes ?? []));
  }
  return null;
};

// The words of `node` as a line (its blocks' words one after another, `between` them), none of what is not shown.
function wordsOf(node, between = " ") {
  let out = "";
  const walk = (at) => {
    if (at.nodeName === "#text") return void (out += at.value);
    if (!at.tagName || unshown(at)) return;
    if (at.tagName === "br") return void (out += LINE);
    const block = isBlock(at);
    if (block) out += between === "\n" ? LINE : between;
    for (const child of at.childNodes ?? []) walk(child);
    if (block) out += between === "\n" ? LINE : between;
  };
  for (const child of node.childNodes ?? []) walk(child);
  return squash(out).replace(/\n{2,}/g, "\n");
}

/**
 * What a peek shows of Gallery document `text` (its file's), its words alone: { blocks: [{ t, text, depth?, ordered?, checked? }],
 * cut } (`cut`: more of it than shown), `missing: "block"` where `block` names no block of it (its start shown). `t` is "h1",
 * "h2", "h3" (an h4 to h6 too), "p", "li", "quote" or "code" (its lines as written); an item of a list nested `depth` levels,
 * `ordered` in a numbered list, `checked` a to-do's (true or false); a table's caption and its first rows (each a "p", its cells
 * between " · "). `block` as the folder's resolve says it (a block's data-block-id, a record's place <block>/<record>, "top"):
 * a heading's section (it and what follows it up to a heading of its level or above), another block whole, else the document
 * from its start; at most `most` blocks and `chars` characters, a block's words at most PEEK_BLOCK_WORDS. Pure.
 */
export function galleryWords(text, { block = null, most = PEEK_BLOCKS_MOST, chars = PEEK_WORDS_MOST } = {}) {
  const document = parse(withoutDraftNote(text));
  const main = firstOf(document, "main") ?? firstOf(document, "body");
  const blocks = [];
  const state = { size: 0, cut: false };
  const push = (t, words, extra = {}) => {
    if (state.cut) return false;
    let value = t === "code" ? String(words).replace(/^\n+|\s+$/g, "") : words;
    if (!value) return true;
    if (blocks.length >= most || state.size >= chars) return !(state.cut = true);
    const room = Math.min(PEEK_BLOCK_WORDS, chars - state.size);
    if (value.length > room) value = `${[...value].slice(0, room).join("")}…`;
    blocks.push({ t, text: value, ...extra });
    state.size += value.length;
    return true;
  };

  // A list's items, each its own words (its nested lists' none) then its nested lists' items one level in.
  const list = (node, depth) => {
    const ordered = node.tagName === "ol";
    const todo = classOf(node).includes(" doc-todo ");
    for (const item of node.childNodes ?? []) {
      if (state.cut) return;
      if (item.tagName !== "li" || unshown(item)) continue;
      listItem(item, depth, ordered, todo);
    }
  };
  const listItem = (item, depth, ordered, todo) => {
    const nested = (item.childNodes ?? []).filter((child) => child.tagName === "ul" || child.tagName === "ol");
    const own = { ...item, childNodes: (item.childNodes ?? []).filter((child) => !nested.includes(child)) };
    const box = (item.childNodes ?? []).find((child) => child.tagName === "input" && (attr(child, "type") ?? "").toLowerCase() === "checkbox");
    const said = attr(item, "data-checked");
    const checked = box ? attr(box, "checked") !== null : todo ? said !== null && said !== "false" : null;
    push("li", wordsOf(own), { ...(depth ? { depth } : {}), ...(ordered ? { ordered: true } : {}), ...(checked !== null ? { checked } : {}) });
    for (const each of nested) list(each, depth + 1);
  };
  const table = (node) => {
    const caption = (node.childNodes ?? []).find((child) => child.tagName === "caption");
    if (caption) push("p", wordsOf(caption));
    const rows = [];
    const collect = (at) => {
      for (const child of at.childNodes ?? []) {
        if (child.tagName === "tr") rows.push(child);
        else if (child.tagName === "thead" || child.tagName === "tbody" || child.tagName === "tfoot") collect(child);
      }
    };
    collect(node);
    for (const row of rows.slice(0, TABLE_ROWS)) {
      const cells = (row.childNodes ?? []).filter((cell) => cell.tagName === "td" || cell.tagName === "th").map((cell) => wordsOf(cell)).filter(Boolean);
      if (cells.length && !push("p", cells.join(" · "))) return;
    }
    if (rows.length > TABLE_ROWS) state.cut = true;
  };

  // One block (an element that stands as one).
  const one = (node, depth = 0) => {
    const tag = node.tagName;
    // (A block a link names may be one the page hides: a card's dialog its words; what runs or takes input none.)
    if (unshown(node) && tag !== "dialog") return;
    const level = HEADING.exec(tag)?.[1];
    if (level) return void push(`h${Math.min(Number(level), 3)}`, wordsOf(node));
    if (tag === "ul" || tag === "ol") return list(node, depth);
    if (tag === "li") return listItem(node, depth, node.parentNode?.tagName === "ol", classOf(node.parentNode ?? {}).includes(" doc-todo "));
    if (tag === "pre") return void push("code", rawWords(node));
    if (tag === "blockquote") return void push("quote", wordsOf(node, "\n"));
    if (tag === "table") return table(node);
    if (tag === "hr") return;
    if (tag === "details") {
      const summary = (node.childNodes ?? []).find((child) => child.tagName === "summary");
      if (summary) push("p", wordsOf(summary));
      if (attr(node, "open") !== null) flow((node.childNodes ?? []).filter((child) => child !== summary));
      return;
    }
    if (classOf(node).includes(" doc-bookmark ")) {
      const title = byClass(node, " doc-bookmark-title ");
      return void push("p", title ? wordsOf(title) : wordsOf(node));
    }
    if (tag === "dialog" || hasBlocks(node)) return flow(node.childNodes ?? []);
    push("p", wordsOf(node));
  };
  // Blocks one after another, the words between them (a document's own text, outside any element) a paragraph each run.
  const flow = (nodes) => {
    let loose = { nodeName: "#loose", childNodes: [] };
    const flush = () => {
      if (loose.childNodes.length) push("p", wordsOf(loose));
      loose = { nodeName: "#loose", childNodes: [] };
    };
    for (const node of nodes) {
      if (state.cut) return;
      if (node.nodeName === "#text" || (node.tagName && !isBlock(node) && !unshown(node))) {
        loose.childNodes.push(node);
        continue;
      }
      if (!node.tagName || unshown(node)) continue;
      flush();
      one(node);
    }
    flush();
  };

  let missing = false;
  const found = block && block !== "top" ? byId(main, block) ?? byId(main, recordPlace(block)?.block ?? "") : null;
  if (block && block !== "top" && !found) missing = true;
  if (!found) flow(main?.childNodes ?? []);
  else if (HEADING.test(found.tagName)) {
    // A heading's section: it and what follows it where it is, up to a heading of its level or above.
    const level = Number(HEADING.exec(found.tagName)[1]);
    const siblings = found.parentNode?.childNodes ?? [found];
    const after = siblings.slice(siblings.indexOf(found) + 1);
    const end = after.findIndex((node) => Number(HEADING.exec(node.tagName ?? "")?.[1] ?? 7) <= level);
    one(found);
    flow(end < 0 ? after : after.slice(0, end));
  } else one(found);
  return { blocks, cut: state.cut, ...(missing ? { missing: "block" } : {}) };
}

// A <pre>'s text as written (its lines, its spaces), none of what is not shown.
function rawWords(node) {
  let out = "";
  const walk = (at) => {
    if (at.nodeName === "#text") return void (out += at.value);
    if (!at.tagName || unshown(at)) return;
    if (at.tagName === "br") return void (out += "\n");
    for (const child of at.childNodes ?? []) walk(child);
  };
  walk(node);
  return out;
}

// The first element of `node` of class `name` (" name "), or null.
function byClass(node, name) {
  for (const child of node.childNodes ?? []) {
    if (!child.tagName) continue;
    if (classOf(child).includes(name)) return child;
    const found = byClass(child, name);
    if (found) return found;
  }
  return null;
}
