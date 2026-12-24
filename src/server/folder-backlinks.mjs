import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FOLDER_READ_LIMIT } from "../shared/folders.mjs";
import { UNSAID, lookAt } from "../shared/there.mjs";
import { wikiParts } from "../shared/wikilinks.mjs";
import { baseName, linkTarget, linktextOf, wikiFile, wikiTarget } from "./folder-links.mjs";

// 0.5.2 双链 (docs/folders.md "Links, peeks and backlinks", "The backlinks' index"): which documents of a folder link to a file of it
// (「N 个引用」), made by the folder's runtime with its `deps` (./folder-runtime.mjs linkDeps) and answered through its route:
//   GET /__gallery/folder/backlinks?doc=<doc id> | ?path=<relative path>   the workbench's and a page's (one of the two)
// `routes.backlinks(query, { params, signal })` answers [status, body]: { ok, count, items: [{ slug, folder, name, dir, format,
// mtime }] (50 at most, the newest first), more (how many past them), pending (the index still read), partial (a file it could not
// read, one of more links than are kept, a folder not read whole or that did not answer), reading? (a folder still being read) }. The runtime answers it at once, the folder's first full read done or not, having refused
// another site's request and a query of neither or both, a `doc` of no file id's shape, a `path` not relative (400 `query`).
//
// The index, never made as the runtime starts nor in its first full read: the first ask starts it once the first read is done
// (deps.ready); a touch before only remembers the document. Each source (a Gallery document or a Markdown file the folder lists: no
// format its settings hide, none in an `assets/` folder, none in the trash) is read once, eight at a time, giving the server its
// turn every 40 ms, and only the keys its links name are kept (linkKeysOf: by its regular expressions alone, no parse), never a
// word of what is around them:
//   p:<path in the folder>   a link, a picture, a page block's href, read from where the source is (NFC; any case on Windows and macOS)
//   a:<absolute path>        one that leaves the folder (a `file:` address too): what another folder's runtime asks of it
//   n:<name>                 a wikilink or an embed, and in a vault a Markdown link (Obsidian finds those by name too): the name
//                            its target ends in, `.md` left off, any other ending kept, in lower case; `n:<name>\t<as written>`
//                            where the link wrote more than the name (a folder, `.md`), checked at an ask as a click finds it
//   i:<Native ID>            a page block's data-doc-target
// Each source's keys (500 at most, one more where it has more: `partial`, whatever is asked for) and the time of its file when read are kept (a source of no link its time alone); a key names its
// sources (one id, or a list). 2,000,000 keys at most: past them a source is not taken (`partial`). Kept in cache/links/<folder
// id>.json 30 s after a change (one write at a time; written as the runtime closes): at the next start a source whose file's time
// is the registry's (its evidence) is not read again. A file past FOLDER_READ_LIMIT is not read, nor a cloud drive's placeholder
// (its size past 1 KB and no block on the disk: what it held before kept): both `partial`, looked at again at each whole pass.
// What the runtime tells it (docChanged, docsChanged): `touch(docId)` a document written, come, gone, renamed or moved (read again
// 300 ms after the last touch: a source moved has every relative key worked out again from its new place); `touchAll()` every
// document looked at again (a whole read, the formats shown changed: a source of a format hidden now dropped), those whose time
// changed read again. A target renamed or moved reads nothing: an ask takes its keys as they are now (its path, its name, its
// Native ID). The folder's dialect is the runtime's as it opened (it says no change of it); the cache keeps the dialect and the root
// it was made with, and is made again when either differs.
// An ask (`linksTo`): the sources of the target's keys, a name's checked (wikiTarget, wikiFile: where a click leads), one's own
// file left out. Another folder open now (deps.running()) is asked by its absolute path and its Native ID (its `a:` and `i:` keys),
// 1.5 s at most each (`partial` past it).

const VERSION = 2; // (2: a source of more than DOC_KEYS_MOST links keeps one more, which says so)
const READ_SLICE = 40;
const READ_AT_ONCE = 8;
const CHECKS_AT_ONCE = 64; // the sources of a name checked side by side in an ask
const TOUCH_AFTER = 300;
const SAVE_AFTER = 30_000;
const KEYS_MOST = 2_000_000;
const DOC_KEYS_MOST = 500;
const ITEMS_MOST = 50;
const ACROSS_WAIT = 1500;

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const FILE_ADDRESS = /^file:/i;
const MARKDOWN = /\.(?:md|markdown)$/i;
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const turn = () => new Promise((resolve) => setImmediate(resolve)); // the server's turn between two slices

// ---------- the keys (pure) ----------

const folded = (text, platform) => {
  const nfc = String(text).normalize("NFC");
  return platform === "win32" || platform === "darwin" ? nfc.toLowerCase() : nfc;
};
/** The key of a path of the folder (posix, from the root), as the file system compares names. */
export const pathKey = (relative, platform = process.platform) => `p:${folded(String(relative).split(/[\\/]+/).filter(Boolean).join("/"), platform)}`;
/** The key of an absolute path (a link out of the folder). */
export const absKey = (absolute, platform = process.platform) => `a:${folded(path.resolve(String(absolute)).replaceAll("\\", "/"), platform)}`;
/** The key of a Native ID (a page block's data-doc-target). */
export const nativeKey = (nativeId) => `i:${String(nativeId).trim().toLowerCase()}`;
/** The name a wikilink's target (or a file's path) is found by: its last part, NFC, lower case, `.md` (`.markdown`) left off. */
export const stemOf = (written) => baseName(String(written).replaceAll("\\", "/").replace(/\/+$/, "")).normalize("NFC").toLowerCase().replace(MARKDOWN, "");
// A name's entry: `n:<name>` where what is written is the name alone (any case), else `n:<name>\t<as written>`; null for none.
function nameEntry(written) {
  if (typeof written !== "string") return null;
  const said = written.replaceAll("\\", "/").normalize("NFC").trim();
  const stem = said ? stemOf(said) : "";
  if (!stem || stem.includes("\t")) return null;
  return !said.includes("/") && said.toLowerCase().replace(MARKDOWN, "") === stem ? `n:${stem}` : `n:${stem}\t${said}`;
}

const ENTITY = /&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi;
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const entitiesRead = (value) => (value.includes("&") ? value.replace(ENTITY, (whole, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()];
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}) : value);
const unescaped = (written) => entitiesRead(written.replace(/\\([!-/:-@[-`{-~])/g, "$1"));

// The words of a Markdown file where a link may be: fenced code's lines, code spans and HTML comments (but Gallery's own, gallery:…)
// left out, each as a space.
function markdownProse(text) {
  let prose = text;
  if (prose.includes("```") || prose.includes("~~~")) {
    const lines = prose.split("\n");
    let fence = null;
    for (let at = 0; at < lines.length; at++) {
      const line = lines[at];
      if (fence) {
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(line);
        if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
        lines[at] = "";
        continue;
      }
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
        fence = open[1];
        lines[at] = "";
      }
    }
    prose = lines.join("\n");
  }
  if (prose.includes("`")) prose = withoutCodeSpans(prose);
  return withoutHtmlCode(prose);
}
// Code spans (a run of backticks to the next run of as many) left out: each run's next of its length found in one pass from the end.
function withoutCodeSpans(text) {
  const runs = [...text.matchAll(/`+/g)];
  const next = new Array(runs.length).fill(-1);
  const last = new Map();
  for (let at = runs.length - 1; at >= 0; at--) {
    const length = runs[at][0].length;
    next[at] = last.get(length) ?? -1;
    last.set(length, at);
  }
  const parts = [];
  let from = 0;
  for (let at = 0; at < runs.length; at++) {
    const close = next[at];
    if (close < 0) continue;
    parts.push(text.slice(from, runs[at].index), " ");
    from = runs[close].index + runs[close][0].length;
    at = close;
  }
  parts.push(text.slice(from));
  return parts.join("");
}
// Scripts, styles and HTML comments (but gallery:…) left out.
const withoutHtmlCode = (text) => (text.includes("<") ? text
  .replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, " ")
  .replace(/<style\b[\s\S]*?(?:<\/style\s*>|$)/gi, " ")
  .replace(/<!--(?!\s*gallery:)[\s\S]*?(?:-->|$)/g, " ") : text);

const INLINE = /\]\(\s*(?:<([^<>\n]*)>|((?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))+))/g;
const DEFINITION = /^ {0,3}\[(?:[^\]\\\n]|\\.){1,999}\]:[ \t]*\r?\n?[ \t]*(?:<([^<>\n]*)>|(\S+))/gm;
const WIKILINK = /(?<!\\)!?\[\[([^[\]\r\n]+?)\]\]/g;
const TAG = /<(a|img|iframe|embed|object|source|video|audio)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const ATTRIBUTE = /(?:^|\s)(href|src|data|data-doc-target)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const OWN_ATTRIBUTE = { a: "href", img: "src", iframe: "src", embed: "src", object: "data", source: "src", video: "src", audio: "src" };

/**
 * The links of a document's text, by regular expressions alone (no parse): { hrefs: [{ value, name }], wiki: [insides],
 * targets: [Native IDs] }. `format` "markdown": its inline links and pictures (`](…)`), its references' definitions, with
 * `wikilinks` its wikilinks and embeds (front matter's too), and the HTML tags in it; code and comments left out
 * (markdownProse). Else (a Gallery document): the `href` of `a`, the `src` of `img`, `iframe`, `embed`, `source`, `video` and
 * `audio`, the `data` of `object`, and a page block's data-doc-target; scripts, styles and comments left out (never `<link>`).
 * `name`: a link a vault reads by name when its path is not there (a Markdown link or picture, an `a`).
 */
export function linksOf(text, format, { wikilinks = false } = {}) {
  const source = String(text ?? "");
  const hrefs = [];
  const wiki = [];
  const targets = [];
  const markdown = format === "markdown";
  const prose = markdown ? markdownProse(source) : withoutHtmlCode(source);
  if (markdown) {
    if (prose.includes("](")) for (const match of prose.matchAll(INLINE)) hrefs.push({ value: match[1] ?? unescaped(match[2]), name: true });
    if (prose.includes("]:")) for (const match of prose.matchAll(DEFINITION)) hrefs.push({ value: match[1] ?? unescaped(match[2]), name: true });
    if (wikilinks && prose.includes("[[")) for (const match of prose.matchAll(WIKILINK)) wiki.push(match[1]);
  }
  if (prose.includes("<")) {
    for (const tag of prose.matchAll(TAG)) {
      const name = tag[1].toLowerCase();
      for (const attribute of tag[2].matchAll(ATTRIBUTE)) {
        const key = attribute[1].toLowerCase();
        const value = entitiesRead(attribute[2] ?? attribute[3] ?? attribute[4] ?? "");
        if (key === "data-doc-target") targets.push(value);
        else if (key === OWN_ATTRIBUTE[name]) hrefs.push({ value, name: name === "a" || markdown });
      }
    }
  }
  return { hrefs, wiki, targets };
}

// The keys of a link's address `href` of the source at `from` (posix, from the root `root`): its path in the folder (p:), or out of
// it (a:); none for a web address, another scheme, an anchor alone.
function hrefKeys(href, { from, root, inner, platform }) {
  const value = String(href).trim();
  if (!value || value.startsWith("#") || value.startsWith("//")) return null;
  const scheme = SCHEME.exec(value)?.[1].toLowerCase();
  const placed = (absolute) => {
    const relative = root ? path.relative(root, absolute) : "";
    return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? pathKey(relative.split(path.sep).join("/"), platform) : absKey(absolute, platform);
  };
  if (FILE_ADDRESS.test(value)) {
    try {
      return placed(fileURLToPath(value.split("#")[0].split("?")[0]));
    } catch {
      return null;
    }
  }
  if (scheme) return null;
  const target = linkTarget(from, value, { inner });
  if (target.kind === "path") return target.path ? pathKey(target.path, platform) : null;
  if (target.kind !== "outside" || !root) return null;
  let written = value.split("#")[0].split("?")[0];
  try {
    written = decodeURIComponent(written);
  } catch {}
  written = written.replaceAll("\\", "/");
  const rooted = written.startsWith("/");
  const base = rooted ? (inner ? path.resolve(root, ...inner.split("/").map(() => "..")) : root) : path.join(root, ...parentOf(from).split("/").filter(Boolean));
  return placed(path.resolve(base, ...written.split("/").filter(Boolean)));
}

/**
 * The keys document text `text` (of `format`: "markdown" or "gallery-html") names, at `from` (its path from the root `root`, posix)
 * of a folder of `dialect` (wikilinks; `obsidian`: a vault, whose Markdown links are found by name too) and `inner` (a folder of a
 * vault added alone: folder-links.mjs vaultInner), names compared as `platform`'s file system compares them: [entry] (each once,
 * DOC_KEYS_MOST at most; above the module's comment). Pure.
 */
export function linkKeysOf(text, format, { from = "", root = "", dialect = {}, inner = "", platform = process.platform, most = DOC_KEYS_MOST } = {}) {
  const vault = dialect?.obsidian === true || dialect?.wikilinks === true;
  const found = linksOf(text, format, { wikilinks: format === "markdown" && dialect?.wikilinks === true });
  const out = new Set();
  const add = (entry) => {
    if (entry && out.size < most && !entry.includes("\n")) out.add(entry);
  };
  for (const { value, name } of found.hrefs) {
    add(hrefKeys(value, { from, root, inner, platform }));
    if (vault && name) add(nameEntry(linktextOf(value)));
  }
  for (const inside of found.wiki) add(nameEntry(wikiParts(inside.replaceAll("\\|", "|")).target));
  for (const target of found.targets) if (target.trim()) add(nativeKey(target));
  return [...out];
}

/** Whether `stat` (fs.stat's, bigint or not) is a cloud drive's placeholder: past 1 KB, no block on the disk. */
export const placeholderStat = (stat) => Number(stat.size) > 1024 && Number(stat.blocks) === 0;

// ---------- the index of a folder ----------

/**
 * The backlinks of a folder, made with its runtime's `deps` (./folder-runtime.mjs linkDeps): { routes: { backlinks }, touch(docId),
 * touchAll(), linksTo(target), itemOf(slug, mtime), build(), idle(), progress(), reads, tune(options), close() }.
 */
export function createBacklinks(deps) {
  const knobs = { readLimit: FOLDER_READ_LIMIT, keysMost: KEYS_MOST, touchAfter: TOUCH_AFTER, saveAfter: SAVE_AFTER, acrossWait: ACROSS_WAIT, placeholder: placeholderStat };
  const stamps = new Map(); // doc id -> its file's time (ms) when read: every source read, with links or not
  const held = new Map(); // doc id -> its entries joined by "\n" (only those with links)
  const sources = new Map(); // key -> a doc id, or a list of them
  const touched = new Set();
  const unread = new Set(); // too large to read
  const remote = new Set(); // a cloud drive's placeholder
  const skipped = new Set(); // not taken: past keysMost
  const cut = new Set(); // of more links than are kept (DOC_KEYS_MOST)
  let total = 0; // the entries held
  let started = false;
  let built = false; // a whole pass done
  let whole = true; // a whole pass to make (the first; touchAll)
  let loaded = false;
  let running = null;
  let touchTimer = null;
  let saveTimer = null;
  let saving = null;
  let dirty = false;
  let closed = false;
  let reads = 0;
  let listed = null; // store.list() as of `listedAt` (wikiTarget's: its maps made once a list)
  let listedAt = null;

  const store = () => deps.store;
  const platform = () => store()?.platform ?? process.platform;
  const fileOfCache = () => path.join(deps.cache("links"), `${store().folderId}.json`);
  const dialectNow = () => deps.dialect() ?? {};
  const vaultNow = () => dialectNow().obsidian === true || dialectNow().wikilinks === true;
  const signature = () => `${dialectNow().wikilinks === true ? "w" : "-"}${dialectNow().obsidian === true ? "o" : "-"}|${deps.inner() ?? ""}`;

  // ---------- what is held ----------
  const keyOfEntry = (entry) => {
    const tab = entry.indexOf("\t");
    return tab < 0 ? entry : entry.slice(0, tab);
  };
  const put = (key, docId) => {
    const at = sources.get(key);
    if (at === undefined) sources.set(key, docId);
    else if (typeof at === "string") {
      if (at !== docId) sources.set(key, [at, docId]);
    } else if (!at.includes(docId)) at.push(docId);
  };
  const take = (key, docId) => {
    const at = sources.get(key);
    if (at === docId) sources.delete(key);
    else if (Array.isArray(at)) {
      const index = at.indexOf(docId);
      if (index >= 0) at.splice(index, 1);
      if (at.length === 1) sources.set(key, at[0]);
      else if (!at.length) sources.delete(key);
    }
  };
  const entriesOf = (docId) => {
    const joined = held.get(docId);
    return joined ? joined.split("\n") : [];
  };
  function drop(docId) {
    const entries = entriesOf(docId);
    for (const key of new Set(entries.map(keyOfEntry))) take(key, docId);
    total -= entries.length;
    cut.delete(docId);
    held.delete(docId);
    if (stamps.delete(docId) || entries.length) dirty = true;
  }
  function hold(docId, mtime, entries) {
    const before = held.get(docId);
    if (before !== undefined || stamps.has(docId)) {
      if (stamps.get(docId) === mtime && (before ?? "") === entries.join("\n")) return true;
      drop(docId);
    }
    if (total + entries.length > knobs.keysMost) {
      skipped.add(docId);
      return false;
    }
    skipped.delete(docId);
    stamps.set(docId, mtime);
    if (entries.length) {
      held.set(docId, entries.join("\n"));
      for (const key of new Set(entries.map(keyOfEntry))) put(key, docId);
      total += entries.length;
      if (entries.length > DOC_KEYS_MOST) cut.add(docId);
    }
    dirty = true;
    return true;
  }
  const forget = (docId) => {
    unread.delete(docId);
    remote.delete(docId);
    skipped.delete(docId);
  };

  // ---------- the cache ----------
  async function load() {
    if (loaded) return;
    loaded = true;
    let stored = null;
    try {
      stored = JSON.parse(await fs.readFile(fileOfCache(), "utf8"));
    } catch {
      return;
    }
    if (stored?.version !== VERSION || stored.root !== path.resolve(deps.root) || stored.dialect !== signature() || !stored.docs || typeof stored.docs !== "object") return;
    let slice = Date.now();
    for (const [docId, kept] of Object.entries(stored.docs)) {
      if (closed) return;
      if (!Array.isArray(kept) || typeof kept[0] !== "number") continue;
      const entries = kept.slice(1).filter((entry) => typeof entry === "string" && entry && !entry.includes("\n"));
      if (total + entries.length > knobs.keysMost) break;
      stamps.set(docId, kept[0]);
      if (entries.length) {
        held.set(docId, entries.join("\n"));
        for (const key of new Set(entries.map(keyOfEntry))) put(key, docId);
        total += entries.length;
        if (entries.length > DOC_KEYS_MOST) cut.add(docId);
      }
      if (Date.now() - slice > READ_SLICE) {
        await turn();
        slice = Date.now();
      }
    }
    dirty = false;
  }
  // The index written (one write at a time), built in slices: a folder of 160,000 sources is some megabytes of JSON.
  async function flush() {
    if (!dirty || !store()) return;
    if (saving) return saving;
    dirty = false;
    saving = (async () => {
      const parts = [`{"version":${VERSION},"root":${JSON.stringify(path.resolve(deps.root))},"dialect":${JSON.stringify(signature())},"docs":{`];
      let first = true;
      let slice = Date.now();
      for (const [docId, mtime] of stamps) {
        const joined = held.get(docId);
        parts.push(`${first ? "" : ","}${JSON.stringify(docId)}:${JSON.stringify(joined ? [mtime, ...joined.split("\n")] : [mtime])}`);
        first = false;
        if (Date.now() - slice > READ_SLICE && !closed) {
          await turn();
          slice = Date.now();
        }
      }
      parts.push("}}");
      await store().write(fileOfCache(), parts.join("")).catch((error) => {
        dirty = true;
        deps.logger?.warn?.(`[gallery] ${deps.root}: the backlinks not kept: ${error.message}`);
      });
    })().finally(() => {
      saving = null;
    });
    return saving;
  }
  const saveLater = () => {
    if (closed || saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (closed) return;
      if (running || touched.size) saveLater();
      else void flush();
    }, knobs.saveAfter);
    saveTimer.unref?.();
  };

  // ---------- reading ----------
  // The folder's present records ({ id, path, format, evidence }): the registry's own where the store gives it (their evidence),
  // else the store's list.
  function present() {
    const now = store();
    const registry = now.registry;
    if (typeof registry?.records !== "function") return now.list().map((doc) => ({ ...doc, evidence: null }));
    return registry.records(now.folderId).filter((record) => record.state === "present" && !record.trashed && !record.explicit)
      .map((record) => ({ id: record.fileId, path: record.relativePath, format: record.format ?? "markdown", evidence: record.evidence ?? null }));
  }
  // The format a document of the folder is read as when it is a source ("gallery-html", "markdown"), or null.
  function sourceFormat(doc) {
    if (deps.attachmentsOf(doc.path)) return null;
    const format = deps.referableFormat(doc.id, doc.format);
    return format && deps.shows(doc.id) ? format : null;
  }
  async function readOne(doc, format) {
    const file = path.join(deps.root, ...doc.path.split("/"));
    const stat = await lookAt(file, { follow: true, bigint: true });
    if (closed) return;
    if (stat === UNSAID) { // not to be said now (../shared/there.mjs): what it held before kept, looked at again
      unread.add(doc.id);
      return;
    }
    if (!stat?.isFile()) {
      forget(doc.id);
      drop(doc.id);
      return;
    }
    const mtime = Number(stat.mtimeNs) / 1e6;
    if (Number(stat.size) > knobs.readLimit) {
      drop(doc.id);
      remote.delete(doc.id);
      unread.add(doc.id);
      return;
    }
    if (knobs.placeholder(stat, doc)) {
      unread.delete(doc.id);
      remote.add(doc.id); // what it held before kept
      return;
    }
    const bytes = await fs.readFile(file).catch(() => null);
    if (closed) return;
    if (!bytes) {
      unread.add(doc.id);
      return;
    }
    reads++;
    forget(doc.id);
    const entries = linkKeysOf(bytes.toString("utf8"), format, { from: doc.path, root: deps.root, dialect: dialectNow(), inner: deps.inner() ?? "", platform: platform(), most: DOC_KEYS_MOST + 1 });
    hold(doc.id, mtime, entries);
  }
  // One pass: a whole one (every record looked at, those whose time is not the one read read again) or the documents touched.
  async function pass() {
    await Promise.resolve(deps.ready).catch(() => {});
    if (closed || !store()) return;
    await load();
    const asked = new Set(touched);
    touched.clear();
    const full = whole;
    whole = false;
    const toRead = [];
    if (full) {
      const docs = present();
      const there = new Set();
      let slice = Date.now();
      for (const doc of docs) {
        if (closed) return;
        const format = sourceFormat(doc);
        if (!format) continue;
        there.add(doc.id);
        const kept = stamps.get(doc.id);
        if (asked.has(doc.id) || kept === undefined || doc.evidence?.mtimeMs !== kept || unread.has(doc.id) || remote.has(doc.id) || skipped.has(doc.id)) toRead.push([doc, format]);
        if (Date.now() - slice > READ_SLICE) {
          await turn();
          slice = Date.now();
        }
      }
      for (const docId of [...stamps.keys(), ...held.keys(), ...unread, ...remote, ...skipped]) {
        if (!there.has(docId)) {
          forget(docId);
          drop(docId);
        }
      }
    } else {
      for (const docId of asked) {
        const record = store().recordOf(docId);
        const doc = record && !record.gone && !record.trashed && !store().isExplicit?.(docId) ? { id: docId, path: record.path, format: record.format } : null;
        const format = doc ? sourceFormat(doc) : null;
        if (format) toRead.push([doc, format]);
        else {
          forget(docId);
          drop(docId);
        }
      }
    }
    let slice = Date.now();
    for (let at = 0; at < toRead.length; at += READ_AT_ONCE) {
      if (closed) return;
      await Promise.all(toRead.slice(at, at + READ_AT_ONCE).map(([doc, format]) => readOne(doc, format).catch((error) => {
        unread.add(doc.id);
        deps.logger?.warn?.(`[gallery] ${doc.path}: links not read: ${error.message}`);
      })));
      if (Date.now() - slice > READ_SLICE) {
        await turn();
        slice = Date.now();
      }
    }
    if (full) built = true;
    if (dirty) saveLater();
  }
  // Passes one after another while there is something to read.
  function work() {
    if (closed) return Promise.resolve();
    started = true;
    running ??= (async () => {
      try {
        do await pass(); while (!closed && (whole || touched.size));
      } catch (error) {
        deps.logger?.warn?.(`[gallery] ${deps.root}: the backlinks: ${error.message}`);
      } finally {
        running = null;
      }
    })();
    return running;
  }
  const later = () => {
    if (!started || closed) return;
    clearTimeout(touchTimer);
    touchTimer = setTimeout(() => {
      touchTimer = null;
      void work();
    }, knobs.touchAfter);
    touchTimer.unref?.();
  };
  const busy = () => !built || Boolean(running) || Boolean(touchTimer) || touched.size > 0 || whole;

  // ---------- asking ----------
  const docsNow = () => {
    const records = store().structure?.() ?? null;
    const at = records === null ? null : `${records}.${store().light?.version ?? 0}`;
    if (!listed || at === null || at !== listedAt) {
      listed = store().list({ light: true });
      listedAt = at;
    }
    return listed;
  };
  // A file's being there and the files of a name, looked up once an ask (a hub's 1,600 sources of a picture's name: as many
  // folders' stats at most, and one names' lookup).
  const lookups = () => {
    const files = new Map();
    const names = new Map();
    return {
      isFile: (relative) => {
        if (!files.has(relative)) files.set(relative, lookAt(path.join(deps.root, ...relative.split("/")), { follow: true }).then((stat) => stat === UNSAID || Boolean(stat?.isFile())));
        return files.get(relative);
      },
      named: deps.filesNamed ? (name) => {
        if (!names.has(name)) names.set(name, Promise.resolve(deps.filesNamed(name)));
        return names.get(name);
      } : null,
    };
  };
  // Whether the source at `from` reaches the target `target` ({ id?, path }) by what it wrote of its name (written: a wikilink's
  // target, a vault's Markdown link's linktext): a click's rule (folder-links.mjs wikiTarget, then wikiFile).
  async function reaches(from, written, target, looked = lookups()) {
    const inner = deps.inner() ?? "";
    const found = wikiTarget(docsNow(), from, written, { inner });
    if (found.doc) return target.id ? found.doc.id === target.id : Boolean(found.doc.light) && found.doc.path === target.path;
    if (found.ambiguous || found.missing === undefined) return false;
    const file = await wikiFile(from, written, { ...looked, inner }).catch(() => null);
    return Boolean(file?.path) && pathKey(file.path, platform()) === pathKey(target.path, platform());
  }
  const idsOf = (key) => {
    const at = sources.get(key);
    return at === undefined ? [] : typeof at === "string" ? [at] : [...at];
  };
  /**
   * The sources of the folder that link to `target`: one of its own ({ fileId } or { path }, from the root) by every key, or another
   * folder's file ({ absPath, nativeId }) by its `a:` and `i:` keys. Starts the index (deps.ready first): { sources: [{ slug, mtime }],
   * pending, partial, reading? } (pending: still read; partial: a file not read, keys past their limit, a folder of it not read, and
   * `reading` while that is on its way: the runtime's `unread`).
   */
  async function linksTo(target = {}) {
    if (deps.loose || deps.single || closed || !store()) return { sources: [], pending: false, partial: false };
    if (!started || (!built && !running)) void work();
    const found = new Set();
    const of = (key) => {
      for (const docId of idsOf(key)) found.add(docId);
    };
    let own = null;
    if (target.absPath) {
      of(absKey(target.absPath, platform()));
      if (target.nativeId) of(nativeKey(target.nativeId));
    } else {
      own = target.fileId ? store().recordOf(target.fileId) : null;
      const at = own ? own.path : typeof target.path === "string" ? target.path : null;
      if (!at) return { sources: [], pending: busy(), ...notWhole() };
      of(pathKey(at, platform()));
      if (target.nativeId) of(nativeKey(target.nativeId));
      if (vaultNow()) {
        const stem = stemOf(at);
        const aimed = { id: own ? target.fileId : null, path: at };
        const looked = lookups();
        const check = async (docId) => {
          const from = store().recordOf(docId)?.path;
          if (!from) return;
          for (const entry of entriesOf(docId)) {
            const written = entry === `n:${stem}` ? stem : entry.startsWith(`n:${stem}\t`) ? entry.slice(stem.length + 3) : null;
            if (written !== null && (await reaches(from, written, aimed, looked))) {
              found.add(docId);
              return;
            }
          }
        };
        // CHECKS_AT_ONCE sources at a time: a file's checks (a stat of each source's folder) side by side, not one after another.
        const named = idsOf(`n:${stem}`).filter((docId) => !found.has(docId));
        for (let next = 0; next < named.length; next += CHECKS_AT_ONCE) await Promise.all(named.slice(next, next + CHECKS_AT_ONCE).map(check));
      }
    }
    if (target.fileId) found.delete(target.fileId);
    const sourcesFound = [...found].map((slug) => ({ slug, mtime: stamps.get(slug) ?? 0 }));
    return { sources: sourcesFound, pending: busy(), ...notWhole() };
  }
  const notWhole = () => {
    const folder = deps.unread?.() ?? null;
    return { partial: Boolean(folder) || unread.size + remote.size + skipped.size + cut.size > 0 || Boolean(store()?.light?.others), ...(folder === "reading" ? { reading: true } : {}) };
  };
  /** Source `slug` as a row of the list ({ slug, folder, name, dir, format, mtime }), or null: no such source now. */
  function itemOf(slug, mtime = stamps.get(slug) ?? 0) {
    const record = store()?.recordOf(slug);
    if (!record || record.gone || record.trashed) return null;
    if (!sourceFormat({ id: slug, path: record.path, format: record.format })) return null;
    const facts = deps.factsOf(slug);
    if (!facts) return null;
    return { slug, folder: deps.id, name: facts.name, dir: facts.dir, format: facts.format, mtime: Math.round(mtime) };
  }

  // GET /__gallery/folder/backlinks?doc=<doc id> | ?path=<relative path> (the runtime has checked the query's shape).
  async function backlinksRoute(query) {
    if (deps.loose || deps.single) return [200, { ok: true, count: 0, items: [], more: 0, pending: false, partial: false }];
    const now = store();
    if (!now) return [200, { ok: true, count: 0, items: [], more: 0, pending: true, partial: false }];
    let target;
    if (query.doc) {
      const record = now.recordOf(query.doc);
      if (!record || record.gone || record.trashed) return [404, { ok: false, reason: "missing" }];
      target = { fileId: query.doc, path: record.path, format: record.format };
    } else {
      const relative = String(query.path);
      const docId = now.idOf(path.join(deps.root, ...relative.split("/")));
      const record = docId ? now.recordOf(docId) : null;
      if (record && !record.gone) target = { fileId: docId, path: record.path, format: record.format };
      else {
        const stat = await fs.stat(path.join(deps.root, ...relative.split("/"))).catch(() => null);
        if (!stat?.isFile()) return [404, { ok: false, reason: "missing" }];
        target = { path: relative };
      }
    }
    const file = path.join(deps.root, ...target.path.split("/"));
    const gallery = target.fileId && deps.isGallery(target.fileId);
    const nativeId = gallery ? await deps.nativeOfDoc(target.fileId, file).catch(() => null) : null;
    const answers = [{ project: deps.id, module: api, answer: await linksTo({ ...target, nativeId }) }];
    // The folders open now (none opened for it), each by its `a:` and `i:` keys, ACROSS_WAIT ms at most.
    const others = (deps.running?.() ?? []).filter((each) => each.project !== deps.id);
    let late = false;
    await Promise.all(others.map(async ({ project, runtime }) => {
      const module = runtime?.linkModules?.()?.backlinks;
      if (typeof module?.linksTo !== "function") return;
      let timer = null;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), knobs.acrossWait);
        timer.unref?.();
      });
      const answer = await Promise.race([Promise.resolve().then(() => module.linksTo({ absPath: file, nativeId })).catch(() => null), timeout]);
      clearTimeout(timer);
      if (!answer) late = true;
      else answers.push({ project, module, answer });
    }));
    const all = [];
    const seen = new Set();
    for (const { project, module, answer } of answers) {
      for (const { slug, mtime } of answer.sources ?? []) {
        if (seen.has(`${project} ${slug}`)) continue;
        seen.add(`${project} ${slug}`);
        all.push({ module, slug, mtime });
      }
    }
    all.sort((a, b) => b.mtime - a.mtime || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    // Each row checked as it is listed (a source the index still holds that is gone, hidden or in the trash now: not counted).
    let count = all.length;
    const items = [];
    for (const each of all) {
      if (items.length >= ITEMS_MOST) break;
      const item = each.module.itemOf?.(each.slug, each.mtime) ?? null;
      if (item) items.push(item);
      else {
        count--;
        if (each.module === api) api.touch(each.slug);
      }
    }
    const pending = answers.some(({ answer }) => answer.pending);
    const partial = late || answers.some(({ answer }) => answer.partial);
    const reading = answers.some(({ answer }) => answer.reading);
    return [200, { ok: true, count, items, more: count - items.length, pending, partial, ...(reading ? { reading } : {}) }];
  }

  const api = {
    routes: { backlinks: backlinksRoute },
    /** Document `docId` written, come, gone, renamed or moved: read again (300 ms after the last touch) once the index is made. */
    touch(docId) {
      if (typeof docId !== "string" || closed) return;
      touched.add(docId);
      later();
    },
    /** Every document looked at again: those whose file's time changed read again, a source no more one dropped. */
    touchAll() {
      if (closed) return;
      whole = true;
      later();
    },
    linksTo,
    itemOf,
    /** The index made (its first whole pass, and what was touched meanwhile): the tests' and the probe's. */
    build: () => work(),
    /** Resolves once nothing is left to read (touches waited for). */
    async idle() {
      for (;;) {
        if (touchTimer) {
          clearTimeout(touchTimer);
          touchTimer = null;
          await work();
        } else if (running) await running;
        else if (started && (whole || touched.size)) await work();
        else return;
      }
    },
    /** { sources, keys, entries, unread, remote, skipped, cut, built, pending }: the tests' and the probe's. */
    progress: () => ({ sources: stamps.size, keys: sources.size, entries: total, unread: unread.size, remote: remote.size, skipped: skipped.size, cut: cut.size, built, pending: busy() }),
    /** The documents' files read so far (the tests'). */
    get reads() { return reads; },
    /** The cache written now (the tests'). */
    flush: () => {
      clearTimeout(saveTimer);
      saveTimer = null;
      return flush();
    },
    /** The tests' knobs: { readLimit, keysMost, touchAfter, saveAfter, acrossWait, placeholder }. */
    tune(options) {
      Object.assign(knobs, options);
    },
    async close() {
      closed = true;
      clearTimeout(touchTimer);
      clearTimeout(saveTimer);
      await running?.catch?.(() => {});
      await saving;
      if (dirty && store()) await flush();
    },
  };
  return api;
}
