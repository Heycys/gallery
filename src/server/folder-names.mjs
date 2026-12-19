import fsp from "node:fs/promises";
import path from "node:path";
import { dimName } from "./folder-entries.mjs";
import { previewOf } from "../shared/format-rows.mjs";

// 快速打开 (A8 of the workbench plan, docs/folders.md "Quick open"): a folder's files found by their names and paths alone, the
// workbench's search panel's 文件 (GET /__gallery/workspace/names). Nothing of a file is read, no index waited for: the names
// the registry holds now (every file with a record, one opened by its path too), and, for a folder whose 全部文件 the reader turned
// on, the names of a bounded walk of the disk (MOST_NAMES entries at most, breadth first, so the shallow files first; a version
// store's and a dependency's folders never entered, a link never followed; `incomplete` says the walk stopped short), kept for
// WALK_TTL and read again in the background once it is older (or told changed: touch()). A name of a secret by its kind (.env, a
// private key: SECRET_NAME) is in no list (the plan's Q4: they can be opened by their path, they are in no index). Pure but for
// the walk: ranking takes lists of { path, name }.

/** The entries a walk of a folder reads at most (folders and files together): the plan's 5000 a root. */
export const MOST_NAMES = 5000;
/** How long a walk's names are kept before they are read again in the background (ms). */
export const WALK_TTL = 15_000;
/** The names a query lists at most. */
export const MOST_FOUND = 50;

// Files that hold a secret by their name: an environment file, a private key, a credentials file of a tool.
const SECRET_NAME = /^(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|.*\.(pem|key|p12|pfx|jks|keystore))$/i;
/** Whether a file named `name` is one nothing lists (the plan's Q4). */
export const secretName = (name) => SECRET_NAME.test(String(name));

/** The words of a query (lower case, blanks split them), at most four. */
export const wordsOf = (query) => String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 4);

const WORD_EDGE = /[^\p{L}\p{N}]/u;
// Whether position `at` of `text` begins a word: the start, after a mark that is no letter or digit, or a capital after a lower case letter.
const atEdge = (original, at) => at === 0 || WORD_EDGE.test(original[at - 1]) || (/\p{Ll}/u.test(original[at - 1]) && /\p{Lu}/u.test(original[at]));

/** How far apart the letters of `word` sit in `text` when taken in order (the least span past the word's length), or -1 when they do not. */
function scattered(text, word) {
  let at = -1;
  let first = -1;
  for (const letter of word) {
    at = text.indexOf(letter, at + 1);
    if (at < 0) return -1;
    if (first < 0) first = at;
  }
  return at - first + 1 - [...word].length;
}

/**
 * How well `word` (lower case) is found in a file: the name (`name`, its lower case `lowName`) first, then the path (`lowPath`): an
 * exact name or stem 1000, a name that begins with it 800, a word of it begun in the name 650, in the middle of the name 500, in a
 * folder's name 350 (begun) or 300, its letters in order in the name 200 less their span (two letters or more, close together: a span
 * of the word's length at most, three at least), in the path 100 less half of it (three letters or more, a span of twice its length
 * at most, so that a short word does not find every long path); -1 for none.
 */
export function wordScore(word, name, lowName, lowPath) {
  const dot = lowName.lastIndexOf(".");
  const stem = dot > 0 ? lowName.slice(0, dot) : lowName;
  if (lowName === word || stem === word) return 1000;
  if (lowName.startsWith(word)) return 800;
  const inName = lowName.indexOf(word);
  if (inName >= 0) return atEdge(name, inName) ? 650 : 500;
  const inPath = lowPath.indexOf(word);
  if (inPath >= 0) return inPath === 0 || lowPath[inPath - 1] === "/" ? 350 : 300;
  const length = [...word].length;
  if (length >= 2) {
    const span = scattered(lowName, word);
    if (span >= 0 && span <= Math.max(3, length)) return Math.max(150, 200 - span);
  }
  if (length >= 3) {
    const far = scattered(lowPath, word);
    if (far >= 0 && far <= length * 2) return Math.max(40, 100 - Math.floor(far / 2));
  }
  return -1;
}

/**
 * How well a file (`file`: { path, name }) answers `words` (wordsOf): the mean of each word's score (every word must be found), less a
 * little for a long name and a deep path so that the shorter, the shallower ranks first; -1 when a word is not found.
 */
export function fileScore(file, words) {
  if (!words.length) return -1;
  const lowName = file.name.toLowerCase();
  const lowPath = file.path.toLowerCase();
  let total = 0;
  for (const word of words) {
    const score = wordScore(word, file.name, lowName, lowPath);
    if (score < 0) return -1;
    total += score;
  }
  const depth = file.path.split("/").length - 1;
  return total / words.length - Math.min(30, file.name.length * 0.3) - Math.min(20, depth * 2);
}

/**
 * The files of `files` ([{ path, name, ... }]) that answer `query`, best first (the score, then the shorter name, then the path),
 * at most `limit`: [{ ...file, score }].
 */
export function rankNames(files, query, { limit = MOST_FOUND } = {}) {
  const words = wordsOf(query);
  if (!words.length) return [];
  const found = [];
  for (const file of files) {
    const score = fileScore(file, words);
    if (score >= 0) found.push({ ...file, score });
  }
  found.sort((a, b) => b.score - a.score || a.name.length - b.name.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return found.slice(0, Math.max(1, limit));
}

/**
 * The files of `root` as a bounded walk reads them: { files: [{ path, name }], incomplete }, breadth first from the root, `most`
 * entries (folders and files) read at most (`incomplete` once more were left). A version store's folder and a dependency's or a
 * build's (folder-entries.mjs dimName) is not entered, a link (a symbolic link, a junction) not followed and not listed, a secret
 * file (secretName) not listed; a folder the system keeps from its user is passed. Nothing of a file is read.
 */
export async function walkNames(root, { most = MOST_NAMES } = {}) {
  const files = [];
  const queue = [""];
  let seen = 0;
  let incomplete = false;
  walking: for (let next = 0; next < queue.length; next++) {
    const dir = queue[next];
    let opened;
    try {
      opened = await fsp.opendir(dir ? path.join(root, ...dir.split("/")) : root, { bufferSize: 256 });
    } catch {
      continue;
    }
    try {
      for await (const entry of opened) {
        if (seen >= most) { incomplete = true; break walking; }
        seen += 1;
        if (entry.isSymbolicLink()) continue;
        const at = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (!dimName(entry.name)) queue.push(at);
        } else if (!secretName(entry.name)) files.push({ path: at, name: entry.name });
      }
    } catch {
      // A folder that went, or one the system keeps: what it gave stays, the walk goes on.
    }
  }
  return { files, incomplete };
}

/**
 * A folder's names: `registered()` the files its registry holds now ([{ path, name, id }]; `ready()`, whether the registry is open:
 * not yet, the answer is `pending`; `complete()`, whether the folder's first full read is done, C1: not yet, `pending` too, the
 * registry's files so far found), `walk` how the disk is read (walkNames), `previewed(file)` whether a file of the walk is one
 * `previews` lists (by default a picture's, a PDF's, a sound's, a video's name: src/shared/format-rows.mjs previewOf). Returns
 * { find(query, { all, previews, limit }), touch(), warm(), close(), walks (how many walks were made) }.
 * find: the files answering `query` (rankNames over the registered files and, with `all`, the walk's, a file of both once, as
 * the registry's; with `previews` and no `all`, the walk's previewed files alone: a folder's 文档 has no 全部文件, and its pictures,
 * PDFs, sounds and videos are no record's, the plan's D2): { results: [{ path, name, score, id? }], pending (the registry not open
 * yet, or not read whole yet: ask again), cut (the walk stopped at its limit: the files past it are not listed) }. The first walk is waited for, a later one served from what the last read while
 * a new one is made once it is old (`ttl`) or touch()ed.
 */
export function createFolderNames({ root, registered, ready = () => true, complete = () => true, walk = walkNames, ttl = WALK_TTL, most = MOST_NAMES, now = Date.now, previewed = (file) => Boolean(previewOf(file.name)) }) {
  let walked = null; // { at, files, incomplete }
  let walking = null;
  let stale = false;
  let closed = false;
  let walks = 0;

  const read = () => {
    if (walking) return walking;
    stale = false;
    walks += 1;
    walking = Promise.resolve(walk(root, { most })).then((result) => {
      walked = { at: now(), files: result.files, incomplete: result.incomplete };
      return walked;
    }, () => {
      walked = { at: now(), files: walked?.files ?? [], incomplete: true };
      return walked;
    }).finally(() => { walking = null; });
    return walking;
  };
  const current = async () => {
    if (closed) return { files: [], incomplete: false };
    if (!walked) return read();
    if (stale || now() - walked.at > ttl) void read();
    return walked;
  };

  return {
    async find(query, { all = false, previews = false, limit = MOST_FOUND } = {}) {
      const words = wordsOf(query);
      const known = ready();
      const mine = known ? registered() : [];
      let cut = false;
      let files = mine;
      if (all || previews) {
        const seen = await current();
        cut = seen.incomplete;
        const have = new Set(mine.map((file) => file.path));
        files = mine.concat(seen.files.filter((file) => !have.has(file.path) && (all || previewed(file))));
      }
      return { results: words.length ? rankNames(files, query, { limit }) : [], pending: !known || !complete(), cut };
    },
    /** The disk's files are told changed (a file came, went or moved): the next find reads the walk again. */
    touch() { stale = true; },
    /** Start the walk for `all` before it is asked for (the panel was opened): not waited for. */
    warm() { if (!closed && (!walked || stale || now() - walked.at > ttl)) void read(); },
    async close() { closed = true; await walking?.catch(() => {}); },
    get walks() { return walks; },
  };
}
