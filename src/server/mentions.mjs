// Whether a document's text may name a file that moves or goes (docs/folders.md "Renaming and moving"), asked of the text itself and of what
// is kept of it. Pure, and nothing heavy loaded: the server asks it before it parses a document (./folder-relink.mjs), and the worker that
// goes through a whole folder for it (./mention-worker.mjs) asks the same.
//
//   mentionsOf(names)                (text, { html }) => whether a document's text may name one of the files `names`, however its writer
//                                    escaped the name: what is asked before a file is parsed
//   saysName(text, { html })         (name) => the same of one text and many names, one after another
//   marksOf(text, { html })          the marks of a text: some hundreds of bytes kept for it (Uint8Array)
//   marksSay(names)                  (marks) => whether the text the marks are of may name one of them: never no where mentionsOf says yes
//   escapesRead, unescaped, decodeEntities   how an address is read where it is written

const ESCAPED_RUN = /(?:%[0-9a-f]{2})+/gi;
// The %-escapes of `text` undone, each run of them by itself: one that is no UTF-8 (a character cut short, another encoding's
// bytes) stays as written, the others read all the same.
export const escapesRead = (text) => text.replace(ESCAPED_RUN, (run) => {
  try {
    return decodeURIComponent(run);
  } catch {
    return run;
  }
});
// What a written address reads as: its backslash escapes and character references undone as CommonMark does (mdast's url),
// its %-escapes kept (linkTarget undoes them).
export const unescaped = (written) => written.replace(/\\([!-/:-@[-`{-~])/g, "$1");
// An attribute's text as a browser reads its character references (the common named ones, decimal and hex).
export const decodeEntities = (value) => value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (written, dec, hex, name) => {
  if (name) return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[name.toLowerCase()];
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : written; // past Unicode: no character, left as written
});

// ---------- whether a text names a file at all ----------

const fold = (value) => value.normalize("NFC").toLowerCase();
const keysOf = (names) => [...new Set(names.filter(Boolean).map(fold))];
// What `text` is looked at as, folded: as written, then as an address of it is read (mentionsOf says how), where that is another.
function* readingsOf(text, { html = false } = {}) {
  yield fold(text);
  const read = escapesRead(html ? decodeEntities(text) : unescaped(text));
  if (read !== text) yield fold(read);
  // A Markdown file's pieces of HTML (<img src="R&amp;D/图.png">): an attribute's text, as a Gallery document's.
  if (html || !text.includes("<") || !/[&\\]/.test(text)) return;
  const pieces = escapesRead(decodeEntities(text));
  if (pieces !== text && pieces !== read) yield fold(pieces);
}
/**
 * Whether a document's text may hold a reference to one of the files or folders named `names` (names alone, no path):
 * (text, { html }) => boolean, what a move or a delete asks before it parses a document (relinkMarkdown and relinkHtml then say
 * for sure: a name in a sentence is a yes here too). The text is looked at as written, and as those two read an address: a
 * Markdown file's backslash escapes undone, a Gallery document's (`html`) character references (a Markdown file's too, in a reading of
 * their own, where it has HTML: its pieces are read as a Gallery document's attributes), then the %-escapes. Never a list of
 * the name's spellings: which of its characters are escaped is the writer's choice (Typora and Obsidian write
 * 屏幕截图%202026.png, the space alone; neither encodeURI's spelling nor the name itself). Compared as movesOf compares names, NFC
 * and in any case.
 */
export function mentionsOf(names) {
  const keys = keysOf(names);
  return (text, options) => {
    if (!keys.length) return false;
    for (const reading of readingsOf(text, options)) if (keys.some((key) => reading.includes(key))) return true;
    return false;
  };
}
/** The same of one `text`, asked of one name after another: (name) => boolean. Its readings are made when a name first needs them, once. */
export function saysName(text, options) {
  const more = readingsOf(text, options);
  const made = [];
  return (name) => {
    const key = fold(String(name ?? ""));
    if (!key) return false;
    if (made.some((reading) => reading.includes(key))) return true;
    for (let next = more.next(); !next.done; next = more.next()) {
      made.push(next.value);
      if (next.value.includes(key)) return true;
    }
    return false;
  };
}

// ---------- what is kept of a text, to say no without reading it ----------
//
// The groups of two and of three characters following one another (UTF-16 units) of each of a text's readings, as bits of a field: each
// group sets two. A name a reading holds is made of groups the reading has, so all their bits are set: where one is not, the text does not
// name it, for sure, and that is all the marks are asked. They may say yes of a text that names nothing (two groups sharing a bit, the
// name's groups here and there in it): that text is read, and mentionsOf decides. Made of the very readings mentionsOf looks at and of the
// name folded as it folds it, so that no spelling (an escape, a letter's case, a form of Unicode) is told otherwise here than there. A name of one
// character has no group: any text may name it.

const FEWEST = 1 << 9; // bits of a field as it is made, at least and at most (a power of two)
const MOST = 1 << 24;
const LEAST = 1 << 6; // bits a field is folded down to at least
const DENSEST = 0.4; // the share of a field's bits that are set, at most: a group a text has not is said to be there about one time in ten

const mixed = (value) => {
  let hash = value;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return hash ^ (hash >>> 16);
};
const pairOf = (b, c) => mixed(Math.imul(b, 0x9e3779b1) ^ (c + 0x7f4a7c15));
const threeOf = (a, pair) => mixed(Math.imul(a + 1, 0x27d4eb2f) ^ pair);
const secondOf = (hash) => Math.imul(hash, 0x2545f491) ^ (hash >>> 15);
// How many bits of `field` are set.
function setIn(field) {
  let count = 0;
  for (let at = 0; at < field.length; at++) {
    let word = field[at];
    word -= (word >>> 1) & 0x55555555;
    word = (word & 0x33333333) + ((word >>> 2) & 0x33333333);
    count += Math.imul((word + (word >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
  }
  return count;
}

/** The marks of `text`: a field of bits, its length a power of two. The same text, the same marks. (None, length 0: what names nothing, whatever is asked.) */
export function marksOf(text, { html = false } = {}) {
  let bits = FEWEST;
  while (bits < text.length * 16 && bits < MOST) bits *= 2;
  let field = new Uint32Array(bits >>> 5);
  const mask = bits - 1;
  const set = (hash) => {
    const first = hash & mask;
    const second = secondOf(hash) & mask;
    field[first >>> 5] |= 1 << (first & 31);
    field[second >>> 5] |= 1 << (second & 31);
  };
  for (const reading of readingsOf(text, { html })) {
    let a = -1;
    let b = -1;
    for (let at = 0; at < reading.length; at++) {
      const c = reading.charCodeAt(at);
      if (b >= 0) {
        const pair = pairOf(b, c);
        set(pair);
        if (a >= 0) set(threeOf(a, pair));
      }
      a = b;
      b = c;
    }
  }
  // As small as its bits allow: the upper half laid over the lower (a place in the smaller field is the lower bits of the same number).
  let count = setIn(field);
  while (bits > LEAST && 1 - (1 - count / bits) ** 2 <= DENSEST) {
    bits /= 2;
    const half = field.length >>> 1;
    for (let at = 0; at < half; at++) field[at] |= field[at + half];
    field = field.subarray(0, half);
    count = setIn(field);
  }
  return new Uint8Array(field.buffer, 0, bits >>> 3);
}

/** Whether the text of some marks (marksOf's) may name one of `names`: (marks) => boolean. */
export function marksSay(names) {
  const asked = keysOf(names).map((key) => {
    const hashes = [];
    for (let at = 1; at < key.length; at++) {
      const pair = pairOf(key.charCodeAt(at - 1), key.charCodeAt(at));
      hashes.push(pair, secondOf(pair));
      if (at < 2) continue;
      const three = threeOf(key.charCodeAt(at - 2), pair);
      hashes.push(three, secondOf(three));
    }
    return hashes;
  });
  return (marks) => {
    if (!marks.length) return false;
    const mask = marks.length * 8 - 1;
    return asked.some((hashes) => hashes.every((hash) => {
      const place = hash & mask;
      return marks[place >>> 3] & (1 << (place & 7));
    }));
  };
}
