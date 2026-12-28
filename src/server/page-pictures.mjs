import fs from "node:fs/promises";
import path from "node:path";
import { stampOfStat } from "../render/media-ref.mjs";
import { nameKey, pictureName } from "../shared/media.mjs";
import { PATIENCE, createAssetNews, lookAt, newsName } from "./asset-news.mjs";

// The local pictures the open pages of a folder show (docs/folders.md "The pictures of an open page"): what each page asked about, by
// document, and what it is answered and told. A page names a picture as its file writes it, and which file that is only the server can say
// (./markdown-picture.mjs), so the page asks (POST /__gallery/folder/pictures: src/editor/page/pictures-live.mjs), one question for all it
// shows, and is answered of each what is there now: [stamp, when it last changed], null for none, 0 for one still being written.
//
// The question is also what makes the news sparing: a file written in the folder is told a document's pages only when one of the names
// they asked about is its name ("pictures <name>,<name>", the page asks about those again), so that a folder a thousand files are
// written in costs a page that shows none of them nothing, and one that shows some a line every TOLD_EVERY. The same names tell which folders are to be
// watched where the folder's own watcher hears nothing (./picture-watch.mjs). Nothing here asks by itself: no news, no look, no work.
//
//   ask(docId, { pictures, files })   the answer ({ pictures, files }, each in the order asked), and the names kept.
//                                     `pictures`: a Markdown page's, "<doc id>?src=<as written, encoded>[&wiki=1]" (the document's own, or
//                                     that of a note it shows opened), as its address says after the picture route; `files`: a Gallery
//                                     document's, its references.
//   written(absolute, { files })      a file made or written: its pages told, once it is whole and quiet (./asset-news.mjs). `files`: a
//                                     Gallery document's told too (those the folder's own news leaves out: ./folder-runtime.mjs filesWritten).
//   lost()                            something changed and nobody knows what (news with no name, a folder just made): what the pages asked
//                                     about is looked at again here, once it rests (LOST_AFTER), and what is another file now told as written.
//   moved(absolute)                   news of a path: where a picture asked about lies below it, or would, and it is another folder than it was
//                                     (one drawn beside and renamed into place: its files have no news of their own), as lost(). One whose files
//                                     alone changed is the same folder: nothing more than a look at it, however often it is told of.
//   came()                            a folder came, wherever: as lost() where a picture asked about is not there (one an embed finds by its name
//                                     alone, or from the vault's root, may be in any).
//   left(docId)                       no page of the document listens any more.
//   folders(docIds)                   the folders the pictures of these documents lie in, or would (absolute; the document asked last first).
//   files(docIds)                     those there, as they were answered last: Map(absolute -> stamp).

/** The most pictures one question may name, and the longest a reference of them may be. */
export const MOST_ASKED = 5000;
export const LONGEST = 4000;
/** The most a question's body may hold. */
export const ASKED_BODY = 2 * 1024 * 1024;
/** Lines of news of a document go out this often at most, everything meanwhile in one, the first of a while after SOON (ms). */
export const TOLD_EVERY = 100;
const SOON = 10;
/** News with no name comes many times over (a thousand files written at once): looked at once none came for so long, or LOST_MOST after the first (ms). */
export const LOST_AFTER = 300;
const LOST_MOST = 1500;
/**
 * What is told of each document, gathered: say(docId, name, value) puts `value` by `name` in the document's next line, `send(docId, Map)` sends one.
 * forget(docId): what waits of it is not said; close().
 */
export function gathered(send, { every = TOLD_EVERY, soon = SOON } = {}) {
  const lines = new Map(); // docId -> { said: Map, timer }
  const last = new Map(); // docId -> when its last line went
  const say = (docId, name, value = null) => {
    let line = lines.get(docId);
    if (!line) {
      line = { said: new Map(), timer: null };
      line.timer = setTimeout(() => {
        lines.delete(docId);
        last.set(docId, performance.now());
        send(docId, line.said);
      }, Math.max(soon, every - (performance.now() - (last.get(docId) ?? -Infinity))));
      line.timer.unref?.();
      lines.set(docId, line);
    }
    line.said.set(name, value);
  };
  say.forget = (docId) => {
    clearTimeout(lines.get(docId)?.timer);
    lines.delete(docId);
    last.delete(docId);
  };
  say.close = () => { for (const docId of [...lines.keys()]) say.forget(docId); };
  return say;
}
const SLICE = 8; // the server given its turn every so many ms of a question

/** What a key of a Markdown page's picture says: { doc, src, wiki }, or null for none. */
export function pictureOfKey(key) {
  if (typeof key !== "string" || key.length > LONGEST) return null;
  const at = key.indexOf("?");
  if (at <= 0) return null;
  const query = new URLSearchParams(key.slice(at + 1));
  const src = query.get("src");
  return src ? { doc: key.slice(0, at), src, wiki: query.get("wiki") === "1" } : null;
}

/**
 * `pictureOf(doc, src, wiki)`: a Markdown document's picture, { path } or null (the runtime's own, by the resolver). `fileOf(docId, ref)`:
 * the absolute path a Gallery document's reference names, there or not, null where it may name none. `placeOf(doc, src)`: the same of a
 * Markdown document's picture as it is written. `wayTo(docId, ref)`: either's path as it is written, no link of it followed (null for none):
 * the folders on it are those whose news is its own (moved). `tell(docId, line)`: a line to the pages of a document. `fileNews(docId, at, ref)`: the
 * folder's news of a Gallery document's file. `quiet`, `patience`: as createAssetNews takes them.
 */
export function createPagePictures({ pictureOf, placeOf = () => null, fileOf = () => null, wayTo = () => null, tell, fileNews = () => {}, quiet, patience = PATIENCE, lostAfter = LOST_AFTER, now = Date.now }) {
  const asked = new Map(); // docId -> { pictures: Map(key -> { doc, src, wiki, name, at, stamp }), files: Map(ref -> { name, stamp }), shown: Set of names, named: Map(name -> refs) }; `stamp`: answered last (null: none there)
  const say = gathered((docId, said) => tell(docId, `pictures ${[...said.keys()].map(newsName).join(",")}`));
  const news = createAssetNews({ tell: (docId, file) => say(docId, file.slice(0, file.indexOf("\n"))), ...(quiet === undefined ? {} : { quiet }), patience });

  // (A file waited for by the name the page is told and by where it is: two of one name are two files.)
  const written = (docId, at, name) => news(docId, at, `${name}\n${at}`);

  const entryOf = (docId) => {
    const entry = asked.get(docId) ?? { pictures: new Map(), files: new Map(), shown: new Set(), named: new Map() };
    asked.delete(docId); // (the one asked last at the end)
    asked.set(docId, entry);
    return entry;
  };
  // (A page that goes on for a day, its pictures changed again and again: the ones named first forgotten.)
  const keep = (map, key, value) => {
    map.delete(key);
    map.set(key, value);
    if (map.size > MOST_ASKED * 2) map.delete(map.keys().next().value);
  };
  // What is at `at` now, as a page is answered.
  async function answerOf(docId, at, name) {
    const stat = at ? await fs.stat(at).catch(() => null) : null;
    if (!stat?.isFile()) return null;
    const changed = stat.ctimeMs || stat.mtimeMs;
    if (now() - changed < patience && !(await lookAt(at))?.whole) {
      written(docId, at, name); // being written: told once it is whole
      return 0;
    }
    return [stampOfStat(stat), Math.round(changed)];
  }

  const breather = () => {
    let until = performance.now() + SLICE;
    return async () => {
      if (performance.now() < until) return;
      await new Promise((resolve) => setImmediate(resolve));
      until = performance.now() + SLICE;
    };
  };
  // The folders above the pictures asked about, by their names' keys (made when next needed, once others were asked about), and which folder
  // each was as its news came last ("<device> <inode>", null: none there).
  let above = null;
  const which = new Map();
  const isAbove = (folder) => {
    if (!above) {
      above = new Set();
      const add = (at) => {
        for (let dir = at ? path.dirname(at) : null; dir && !above.has(nameKey(dir)); dir = path.dirname(dir)) above.add(nameKey(dir));
      };
      for (const [docId, entry] of asked) {
        for (const { doc, src, at } of entry.pictures.values()) {
          add(wayTo(doc, src));
          add(at);
        }
        for (const ref of entry.files.keys()) add(wayTo(docId, ref));
      }
      for (const key of which.keys()) if (!above.has(key)) which.delete(key);
    }
    return above.has(nameKey(folder));
  };
  async function others(folders) {
    let other = false;
    for (const folder of folders) {
      const stat = await fs.stat(folder, { bigint: true }).catch(() => null);
      const now = stat?.isDirectory() ? `${stat.dev} ${stat.ino}` : null;
      if (now !== null && now !== which.get(nameKey(folder))) other = true;
      which.set(nameKey(folder), now);
    }
    return other;
  }
  let lostTimer = null;
  let lostSince = null;
  let lostAll = false;
  let lostFolders = new Set(); // (moved)
  let closed = false;
  const later = () => {
    lostSince ??= performance.now();
    clearTimeout(lostTimer);
    lostTimer = setTimeout(async () => {
      const [all, folders] = [lostAll, lostFolders];
      [lostSince, lostAll, lostFolders] = [null, false, new Set()];
      if ((await others(folders)) || all) await again();
    }, Math.max(0, Math.min(lostAfter, lostSince + LOST_MOST - performance.now())));
    lostTimer.unref?.();
  };
  // What was asked about, looked at again: each that is there and is not as it was answered last told as written.
  async function again() {
    const breath = breather();
    const stampAt = async (at) => {
      const stat = at ? await fs.stat(at).catch(() => null) : null;
      return stat?.isFile() ? stampOfStat(stat) : null;
    };
    for (const [docId, entry] of [...asked]) {
      for (const { doc, src, wiki, name, stamp } of [...entry.pictures.values()]) {
        await breath();
        if (closed || asked.get(docId) !== entry) break;
        const at = (await pictureOf(doc, src, wiki).catch(() => null))?.path;
        const now = await stampAt(at);
        if (now !== null && now !== stamp) written(docId, at, name);
      }
      for (const [ref, { stamp }] of [...entry.files]) {
        await breath();
        if (closed || asked.get(docId) !== entry) break;
        const at = fileOf(docId, ref);
        const now = await stampAt(at);
        if (now !== null && now !== stamp) fileNews(docId, at, ref);
      }
    }
  }

  return {
    async ask(docId, { pictures = [], files = [] } = {}) {
      const entry = entryOf(docId);
      above = null;
      const named = pictures.slice(0, MOST_ASKED).map((key) => ({ key, picture: pictureOfKey(key) }));
      const references = files.slice(0, MOST_ASKED).map((ref) => (typeof ref === "string" && ref && ref.length <= LONGEST ? ref : null));
      // Kept before anything is looked at: what is written meanwhile is told.
      for (const { key, picture } of named) if (picture) keep(entry.pictures, key, { ...picture, name: pictureName(picture.src) });
      for (const ref of references) if (ref) keep(entry.files, ref, { name: pictureName(ref), stamp: null });
      entry.shown = new Set([...entry.pictures.values()].map(({ name }) => name));
      entry.named = new Map();
      for (const [ref, { name }] of entry.files) entry.named.set(name, [...(entry.named.get(name) ?? []), ref]);
      const breath = breather();
      const answer = { pictures: [], files: [] };
      for (const { key, picture } of named) {
        await breath();
        const at = picture ? (await pictureOf(picture.doc, picture.src, picture.wiki).catch(() => null))?.path ?? null : null;
        const said = at ? await answerOf(docId, at, pictureName(picture.src)) : null;
        const known = entry.pictures.get(key);
        if (known) Object.assign(known, { at: at ?? undefined, stamp: said?.[0] ?? null });
        answer.pictures.push(said);
      }
      for (const ref of references) {
        await breath();
        const at = ref ? fileOf(docId, ref) : null;
        const found = at ? await fs.stat(at).catch(() => null) : null;
        const said = found?.isFile() ? [stampOfStat(found), Math.round(found.ctimeMs || found.mtimeMs)] : null;
        const known = entry.files.get(ref);
        if (known) known.stamp = said?.[0] ?? null;
        answer.files.push(said);
      }
      above = null; // (where they are is known now)
      return answer;
    },
    /** Whether a page asked about a picture of the name of file `file` (any path), so that its news matters to one. */
    names(file) {
      const name = nameKey(path.basename(file));
      return [...asked.values()].some((entry) => entry.shown.has(name) || entry.named.has(name));
    },
    written(absolute, { files = false } = {}) {
      const name = nameKey(path.basename(absolute));
      for (const [docId, entry] of asked) {
        if (entry.shown.has(name)) written(docId, absolute, name);
        // Of a Gallery document's references by that name, each its own file (one unchanged is told nothing new).
        if (files) for (const ref of entry.named.get(name) ?? []) {
          const at = fileOf(docId, ref);
          if (at) fileNews(docId, at, ref);
        }
      }
    },
    lost() {
      if (closed || !asked.size) return;
      lostAll = true;
      later();
    },
    moved(absolute) {
      if (closed || !asked.size || !isAbove(absolute)) return;
      lostFolders.add(absolute);
      later();
    },
    came() {
      if ([...asked.values()].some((entry) => [...entry.pictures.values()].some(({ stamp }) => !stamp))) this.lost();
    },
    left(docId) {
      asked.delete(docId);
      above = null;
      say.forget(docId);
      news.forget(docId);
    },
    folders(docIds) {
      const found = new Set();
      for (const docId of [...asked.keys()].reverse()) {
        if (!docIds.has(docId)) continue;
        const entry = asked.get(docId);
        const add = (at) => { if (at) found.add(path.dirname(at)); };
        for (const { doc, src, at } of [...entry.pictures.values()].reverse()) add(at ?? placeOf(doc, src));
        for (const ref of [...entry.files.keys()].reverse()) add(fileOf(docId, ref));
      }
      return [...found];
    },
    files(docIds) {
      const found = new Map();
      for (const docId of [...asked.keys()].reverse()) {
        if (!docIds.has(docId)) continue;
        const entry = asked.get(docId);
        for (const { at, stamp } of [...entry.pictures.values()].reverse()) if (at && stamp) found.set(at, stamp);
        for (const [ref, { stamp }] of entry.files) if (stamp) found.set(fileOf(docId, ref), stamp);
      }
      return found;
    },
    /** The documents whose pages asked. */
    get documents() { return [...asked.keys()]; },
    close() {
      closed = true;
      clearTimeout(lostTimer);
      say.close();
      asked.clear();
      news.close();
    },
  };
}

