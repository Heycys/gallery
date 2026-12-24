import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { findIn, tidyQuery } from "../shared/search.mjs";
import { sqlite } from "./sqlite.mjs";

// The words of one local folder on the disk (0.5.4, docs/folders.md "Search"): the database <data>/cache/search/<folder id>.db the
// folder's search is answered from, opened by the search's worker alone (./search-worker.mjs). A cache: one that is broken or of another
// version is thrown away and made again from the files. Three tables, a document a row of each, its key its path in the folder:
//   doc   what is known of it without its words: its path, its file id beside it (none for one no id was given yet), its format, its
//         file's size and time as it was read, its title, whether it holds a page block, how many characters its words are, and why
//         they are not here (`why`: "name", its format or its file has none to read; "room", the folder is full)
//   body  its lines, one text, deflated
//   word  FTS5's index of that text, lower-cased: every three characters following one another, a list of the rows holding them
//         (trigram, case_sensitive 1, detail=none), and nothing else (content='')
// `word` only picks the rows that may hold what is asked: all the three-character groups of it. The lines of each are then read by
// shared/search.mjs findIn, so that what is found, how often and the words shown around it are findIn's, never SQLite's. Of one or
// two characters (common in Chinese) there is no group: the groups that begin with them are looked up in the index's own list
// (fts5vocab), and each text ends in two line breaks so that its last characters begin one too. What is asked and what is indexed are
// written the same way (`indexed`): a half of a character outside the BMP, a U+0000 and the two code points SQLite does not take are
// one stand-in, which findIn then tells apart.
// Characters are counted as JavaScript does (UTF-16 units); a trigram's are code points.
// The SQLite in Node 22 (22.13 to 22.15 at least) is made without FTS5: no `word` then (hasIndex), every row may hold what is asked, and
// findIn reads them all: the same answers, slower in a folder of many documents. Its version is another one, so that a Node with FTS5
// makes the index, and one without never opens what it cannot write.

/** The database's version: another one's is made again. (1 to 3 were a JSON of every line, cache/search/<folder id>.json.) */
export const BASE_VERSION = 4;
/** The version of one made without the index of words. */
export const PLAIN_VERSION = 1004;
/** Whether this Node's SQLite has FTS5. */
let indexes = null;
export const hasIndex = () => (indexes ??= (() => {
  const db = new (sqlite().DatabaseSync)(":memory:");
  try {
    return db.prepare("SELECT count(*) AS n FROM pragma_module_list WHERE name = 'fts5'").get().n > 0;
  } finally {
    db.close();
  }
})());
/** SQLite's page cache (KB): of the folder being read or asked, and of the others open. */
const CACHE = { busy: 65_536, idle: 1024 };
/** FTS5's own buffer before it writes a segment (bytes): a larger one, fewer segments to merge. */
const HASH_SIZE = 16_000_000;
/** The three-character groups asked for at most: a long phrase's, spread over it. */
const GROUPS_MOST = 32;
/** Pages given back to the disk at once (giveBack), once a quarter of the file is free. */
const GIVE_BACK = 2000;

const schema = (index) => `
  CREATE TABLE doc(row INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, id TEXT, format TEXT NOT NULL, size INTEGER NOT NULL, mtime REAL NOT NULL, title TEXT NOT NULL, chips INTEGER NOT NULL, chars INTEGER NOT NULL, why TEXT);
  CREATE TABLE body(row INTEGER PRIMARY KEY, wide INTEGER NOT NULL, text BLOB NOT NULL);
  ${index ? `CREATE VIRTUAL TABLE word USING fts5(text, content='', contentless_delete=1, detail=none, tokenize='trigram case_sensitive 1');
  CREATE VIRTUAL TABLE term USING fts5vocab(word, instance);
  INSERT INTO word(word, rank) VALUES('hashsize', ${HASH_SIZE});` : ""}
  PRAGMA user_version = ${index ? BASE_VERSION : PLAIN_VERSION};`;

// SQLite's result codes (the low byte of an error's errcode).
const FULL = 13;
const BROKEN = new Set([10, 11, 24, 26]); // a read that failed or came short, malformed, not a database
const codeOf = (error) => (Number.isInteger(error?.errcode) ? error.errcode & 0xff : null);
/** Whether `error` says the disk is full (or the database at the size it may have). */
export const isFull = (error) => codeOf(error) === FULL || error?.code === "ENOSPC";
/** Whether `error` says the database is not what was written: it is to be made again. */
export const isBroken = (error) => BROKEN.has(codeOf(error)) || error?.broken === true || /^Z_/.test(error?.code ?? "");
const broken = (what) => Object.assign(new Error(`the search's database is not whole: ${what}`), { broken: true });

/** The database at `file` taken away, with what SQLite keeps beside it. */
export function removeBase(file) {
  for (const beside of ["", "-wal", "-shm", "-journal"]) fs.rmSync(file + beside, { force: true, maxRetries: 3, retryDelay: 50 });
}

/** `text`, lower-cased already, as the index is given it and asked for it. */
const indexed = (text) => text.toWellFormed().replace(/[\0\ufffe\uffff]/g, "\ufffd");
/** The groups of three characters of `points` (an array of characters), each once, GROUPS_MOST at most. */
function groupsOf(points) {
  const all = new Set();
  for (let at = 0; at + 3 <= points.length; at++) all.add(points[at] + points[at + 1] + points[at + 2]);
  const groups = [...all];
  if (groups.length <= GROUPS_MOST) return groups;
  return Array.from({ length: GROUPS_MOST }, (_, at) => groups[Math.floor((at * (groups.length - 1)) / (GROUPS_MOST - 1))]);
}

function opened(file, { pagesMost, index }) {
  const db = new (sqlite().DatabaseSync)(file);
  try {
    db.exec("PRAGMA busy_timeout = 2000");
    const version = db.prepare("PRAGMA user_version").get().user_version;
    const made = db.prepare("SELECT count(*) AS n FROM sqlite_schema").get().n > 0;
    if (made && version !== (index ? BASE_VERSION : PLAIN_VERSION)) throw broken(`version ${version}`);
    if (!made) db.exec("PRAGMA page_size = 8192; PRAGMA auto_vacuum = INCREMENTAL");
    // (WAL where the disk has it: a process ended in the middle leaves the last commit whole, and a power cut too: NORMAL syncs as the
    // log is taken in.)
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -${CACHE.idle}`);
    if (pagesMost) db.exec(`PRAGMA max_page_count = ${pagesMost}`);
    if (!made) db.exec(`BEGIN; ${schema(index)} COMMIT`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * The database at `file`, made where there is none, made again where it is broken or another version's. Throws where it cannot be
 * opened or made (no room, read only, held by another program): nothing is taken away then. `pagesMost`: the pages it may have (the
 * tests': a full disk). `index`: whether it has the index of words (where SQLite has FTS5; false, a test's, without). Everything here is
 * synchronous, for the worker's thread; between begin and commit() what is written is seen here alone.
 */
export function openSearchBase(file, { pagesMost = 0, index: asked = true } = {}) {
  const index = asked && hasIndex();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const open = () => {
    const db = opened(file, { pagesMost, index });
    try {
      return { db, last: db.prepare("SELECT coalesce(max(row), 0) AS row FROM doc").get().row, sql: {
        docs: db.prepare("SELECT row, path, id, format, size, mtime, title, chips, chars, why FROM doc"),
        doc: db.prepare("INSERT INTO doc(row, path, id, format, size, mtime, title, chips, chars, why) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"),
        seen: db.prepare("UPDATE doc SET id = ?, format = ?, size = ?, mtime = ?, title = ?, chips = ? WHERE row = ?"),
        at: db.prepare("SELECT row, chars FROM doc WHERE path = ?"),
        named: db.prepare("UPDATE doc SET id = ? WHERE row = ?"),
        undoc: db.prepare("DELETE FROM doc WHERE row = ?"),
        body: db.prepare("INSERT INTO body(row, wide, text) VALUES(?, ?, ?)"),
        read: db.prepare("SELECT wide, text FROM body WHERE row = ?"),
        unbody: db.prepare("DELETE FROM body WHERE row = ?"),
        word: index ? db.prepare("INSERT INTO word(rowid, text) VALUES(?, ?)") : null,
        unword: index ? db.prepare("DELETE FROM word WHERE rowid = ?") : null,
      } };
    } catch (error) {
      db.close();
      throw Object.assign(error, { broken: true }); // its version is this one's, its tables are not
    }
  };
  let made;
  try {
    made = open();
  } catch (error) {
    if (!isBroken(error)) throw error;
    removeBase(file);
    made = open();
  }
  const { db, sql } = made;
  let { last } = made; // no row's number is used twice while it is open
  let writing = false;
  const begin = () => {
    if (writing) return;
    db.exec("BEGIN IMMEDIATE");
    writing = true;
  };
  const take = (row, chars) => {
    if (chars) {
      sql.unword?.run(row);
      sql.unbody.run(row);
    }
    sql.undoc.run(row);
  };

  const base = {
    file,
    /** The highest number a row was given. */
    get last() { return last; },
    /** Each document known: { row, path, id, format, size, mtime, title, chips, chars, why }, one after another. */
    docs: () => sql.docs.iterate(),
    /**
     * Document `doc` ({ path, id, format, size, mtime, title, chips, why }) with its `lines`, in the place of the row it had (`known`:
     * { row, chars }, or null): { row, chars } it has now. The same words as before: the same row, only what is known of it written.
     */
    put(doc, lines, known = null) {
      const text = lines.join("\n");
      const facts = [doc.id ?? null, doc.format, doc.size, doc.mtime, doc.title, doc.chips ? 1 : 0];
      const wide = text.isWellFormed() ? 0 : 1;
      const packed = text ? zlib.deflateRawSync(Buffer.from(text, wide ? "utf16le" : "utf8"), { level: 1 }) : null;
      begin();
      if (known && packed && known.chars === text.length) {
        const kept = sql.read.get(known.row);
        if (kept && kept.wide === wide && packed.equals(kept.text)) {
          sql.seen.run(...facts, known.row);
          return known;
        }
      }
      const before = known ?? sql.at.get(doc.path); // (one gone while nothing could be written is here still)
      if (before) take(before.row, before.chars);
      const row = ++last;
      sql.doc.run(row, doc.path, ...facts, text.length, doc.why ?? null);
      if (packed) {
        sql.body.run(row, wide, packed);
        sql.word?.run(row, indexed(`${text.toLowerCase()}\n\n`));
      }
      return { row, chars: text.length };
    },
    /** Row `row`'s document is known by file id `id` now. */
    name(row, id) {
      begin();
      sql.named.run(id ?? null, row);
    },
    /** The document of `known` ({ row, chars }) forgotten. */
    drop(known) {
      begin();
      take(known.row, known.chars);
    },
    /** What was written since the last commit kept. */
    commit() {
      if (!writing) return;
      db.exec("COMMIT");
      writing = false;
    },
    /** What was written since the last commit undone (a full disk's: SQLite may have done it already). */
    rollback() {
      if (writing && db.isTransaction !== false) try {
        db.exec("ROLLBACK");
      } catch {}
      writing = false;
    },
    get writing() { return writing; },
    /**
     * The rows that may hold `words` (as findIn is asked them), each once, an array: every one that does, and a few that do not.
     * `after`: only those with a higher number (written since a question was asked before). `most`: how many documents have words at
     * most (the looking ends once it has them all).
     */
    holding(words, { after = 0, most = Number.MAX_SAFE_INTEGER } = {}) {
      const asked = tidyQuery(words).toLowerCase();
      const points = [...indexed(asked)];
      if (!points.length || !most) return [];
      const rows = (statement, ...values) => statement.all(...values).map(({ row }) => row);
      if (!index || !asked.isWellFormed()) return rows(db.prepare("SELECT row FROM doc WHERE chars > 0 AND row > ?"), after); // (no index; half a character: no group tells where one is)
      if (points.length >= 3) {
        const query = groupsOf(points).map((group) => `"${group.replaceAll('"', '""')}"`).join(" AND ");
        return rows(db.prepare("SELECT rowid AS row FROM word WHERE word MATCH ? AND rowid > ?"), query, after);
      }
      const from = points.join("");
      const end = points.at(-1).codePointAt(0) + 1;
      const to = end > 0x10ffff ? null : points.slice(0, -1).join("") + (end === 0xd800 ? "\ue000" : String.fromCodePoint(end));
      return to === null
        ? rows(db.prepare("SELECT DISTINCT doc AS row FROM term WHERE term >= ? AND doc > ? LIMIT ?"), from, after, most)
        : rows(db.prepare("SELECT DISTINCT doc AS row FROM term WHERE term >= ? AND term < ? AND doc > ? LIMIT ?"), from, to, after, most);
    },
    /** The lines of row `row`. */
    lines(row) {
      const kept = sql.read.get(row);
      if (!kept) throw broken(`no words of row ${row}`);
      return zlib.inflateRawSync(kept.text).toString(kept.wide ? "utf16le" : "utf8").split("\n");
    },
    /** Where row `row` holds `words`: findIn's { count, hits }, `most` hits at most. */
    find: (row, words, most = 3) => findIn(base.lines(row), words, { most }),
    /** This one read or written now (`on`), or another: SQLite's memory for it. */
    busy(on) {
      db.exec(`PRAGMA cache_size = -${on ? CACHE.busy : CACHE.idle}`);
      if (!on) db.exec("PRAGMA shrink_memory");
    },
    /** Room of documents taken away given back to the disk, a part at a time, once a quarter of the file is free. */
    giveBack() {
      const free = db.prepare("PRAGMA freelist_count").get().freelist_count;
      const pages = db.prepare("PRAGMA page_count").get().page_count;
      if (free > GIVE_BACK / 4 && free * 4 > pages) db.exec(`PRAGMA incremental_vacuum(${GIVE_BACK})`);
    },
    /** Closed, what was written kept: the file can be moved or taken away then (on Windows an open one cannot). */
    close() {
      try {
        base.commit();
      } finally {
        db.close();
      }
    },
  };
  return base;
}
