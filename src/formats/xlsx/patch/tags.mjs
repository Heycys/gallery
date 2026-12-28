import { TAG_MOST, decodeEntities } from "../xml.mjs";

// The tags of a workbook's part by their bytes, as the part streams (docs/folders.md "Editing a workbook"): where each one starts and
// ends in the part, so that a change is said as bytes taken out and bytes put in and everything between is never read into a model and
// written again. The reader (../xml.mjs) gives a handler the part's words; this gives a patch its places. The two read the same XML:
// a tag cut between two blocks is seen whole, comments and CDATA are passed over, a <!DOCTYPE …> is refused, names are matched by
// their local part (the prefix is kept: what is written new carries the one the file uses).
//   createTagScanner(visit)   write(bytes) a block at a time, end(); `visit(tag)` for each start, self-closed and end tag, in order
//     tag.kind (OPEN, SELF, CLOSE), tag.at and tag.end (its first byte and the one past its ">", from the part's start), tag.depth
//     (the root's is 0; an end tag has its start's), is(name), local, prefix ("" or "x:"), get(attribute), find(attribute) (its
//     value's place: valueAt, valueEnd; says(text), whole: that value looked at without being read as text), entries()
//     hold(at)                the bytes from `at` on are kept (for slice) until hold(Infinity)
//     slice(from, to)         a copy of the part's bytes there (kept ones, or the tag's own)
// Only UTF-8 is a part a patch can be put in (`PatchError` "encoding": a UTF-16 mark, another encoding said). Pure: no Node, no I/O.

export const OPEN = 1;
export const SELF = 2;
export const CLOSE = 3;

/** Why a workbook, a sheet or a cell is not changed: `reason` (a word: ./index.mjs lists them) and what it is about (`detail`, an object). */
export class PatchError extends Error {
  constructor(reason, detail = {}) {
    super(`patch: ${reason}${detail && Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ""}`);
    this.code = "patch";
    this.reason = reason;
    this.detail = detail;
  }
}

const EMPTY = new Uint8Array(0);
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

/** `text` as UTF-8 bytes (a short plain one letter by letter: there may be a million of them, and the encoder's call costs more than they do). */
export function bytesOf(text) {
  if (text.length > 64) return encoder.encode(text);
  const out = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code > 127) return encoder.encode(text);
    out[at] = code;
  }
  return out;
}
/** UTF-8 bytes as text (bytes that are not UTF-8 are not a part this writes in). */
export function textOfBytes(bytes) {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new PatchError("encoding");
  }
}

const wholeOf = (text) => (/^\s*\d{1,9}\s*$/.test(text ?? "") ? Number(text) : null);
const isSpace = (code) => code === 32 || code === 9 || code === 10 || code === 13;

class Tag {
  constructor() {
    this.kind = OPEN;
    this.at = 0;
    this.end = 0;
    this.depth = 0;
    this.valueAt = 0; // the place of the value `find` found, from the part's start
    this.valueEnd = 0;
    this.bytes = EMPTY;
    this.base = 0;
    this.nameFrom = 0; // in `bytes`
    this.localFrom = 0;
    this.nameTo = 0;
    this.attributesTo = 0;
  }

  /** Whether its local name is `name`. */
  is(name) {
    const length = this.nameTo - this.localFrom;
    if (length !== name.length) return false;
    for (let index = 0; index < length; index += 1) if (this.bytes[this.localFrom + index] !== name.charCodeAt(index)) return false;
    return true;
  }

  get local() {
    return textOfBytes(this.bytes.subarray(this.localFrom, this.nameTo));
  }

  /** The prefix as it is written before a name: "x:", or "" for none. */
  get prefix() {
    return this.localFrom === this.nameFrom ? "" : textOfBytes(this.bytes.subarray(this.nameFrom, this.localFrom));
  }

  // Each attribute from `from` on: its name's and its value's place (relative) in the four fields; false past the last.
  next(from) {
    const { bytes, attributesTo: end } = this;
    let at = from;
    while (at < end && isSpace(bytes[at])) at += 1;
    if (at >= end) return false;
    this.keyFrom = at;
    while (at < end && bytes[at] !== 61 && !isSpace(bytes[at])) at += 1;
    this.keyTo = at;
    while (at < end && isSpace(bytes[at])) at += 1;
    if (bytes[at] !== 61 || at >= end) throw new PatchError("markup", { what: "attribute" });
    at += 1;
    while (at < end && isSpace(bytes[at])) at += 1;
    const quote = bytes[at];
    if (at >= end || (quote !== 34 && quote !== 39)) throw new PatchError("markup", { what: "attribute" });
    this.textFrom = at + 1;
    at += 1;
    while (at < end && bytes[at] !== quote) at += 1;
    if (at >= end) throw new PatchError("markup", { what: "attribute" });
    this.textTo = at;
    return true;
  }

  /** Finds attribute `name` (as it is written, prefix and all): whether there is one, its value's place in valueAt and valueEnd. */
  find(name) {
    for (let from = this.nameTo; this.next(from); from = this.textTo + 1) {
      if (this.keyTo - this.keyFrom !== name.length) continue;
      let index = 0;
      while (index < name.length && this.bytes[this.keyFrom + index] === name.charCodeAt(index)) index += 1;
      if (index < name.length) continue;
      this.valueAt = this.base + this.textFrom;
      this.valueEnd = this.base + this.textTo;
      return true;
    }
    return false;
  }

  /** Whether the value `find` found is `text`, as it is written. */
  says(text) {
    if (this.textTo - this.textFrom !== text.length) return false;
    for (let index = 0; index < text.length; index += 1) if (this.bytes[this.textFrom + index] !== text.charCodeAt(index)) return false;
    return true;
  }

  /** The value `find` found as a whole number of at most nine digits; null when it is another thing. */
  get whole() {
    const { bytes, textFrom, textTo } = this;
    let number = 0;
    for (let at = textFrom; at < textTo; at += 1) {
      if (bytes[at] < 48 || bytes[at] > 57) return wholeOf(attributeText(textOfBytes(bytes.subarray(textFrom, textTo))));
      number = number * 10 + bytes[at] - 48;
    }
    return textTo > textFrom && textTo - textFrom <= 9 ? number : null;
  }

  /** Where the attribute `find` found starts, the white space before it with it, and just past its closing quote. */
  get attributeAt() {
    let from = this.keyFrom;
    while (from > this.nameTo && isSpace(this.bytes[from - 1])) from -= 1;
    return this.base + from;
  }
  get attributeEnd() {
    return this.base + this.textTo + 1;
  }

  /** The value of attribute `name`, read; null when the tag has none. */
  get(name) {
    if (!this.find(name)) return null;
    return attributeText(textOfBytes(this.bytes.subarray(this.textFrom, this.textTo)));
  }

  /** Every attribute: [{ name, value, at (its name's first byte), end (past its closing quote), space (the first of the white space before it) }]. */
  entries() {
    const out = [];
    let before = this.nameTo;
    for (let from = this.nameTo; this.next(from); from = this.textTo + 1) {
      out.push({ name: textOfBytes(this.bytes.subarray(this.keyFrom, this.keyTo)), value: attributeText(textOfBytes(this.bytes.subarray(this.textFrom, this.textTo))), at: this.base + this.keyFrom, end: this.base + this.textTo + 1, space: this.base + before });
      before = this.textTo + 1;
    }
    return out;
  }

  /** Just past its name: where a new first attribute goes. */
  get nameEnd() {
    return this.base + this.nameTo;
  }
}

const attributeText = (raw) => decodeEntities(raw.replace(/\r\n?|[\t\n]/g, " "));

/** The scanner (above). A part that is not whole, or not XML, throws PatchError "markup". */
export function createTagScanner(visit) {
  const tag = new Tag();
  let own = EMPTY; // the bytes held between two blocks, growing by twice
  let bytes = EMPTY; // what is looked at: the block itself, or `own`
  let length = 0; // how much of `bytes` is the part's
  let base = 0; // where bytes[0] is in the part
  let at = 0; // looked through so far, in `bytes`
  let first = true;
  let depth = 0;
  let elements = 0;
  let held = Infinity;

  // Whether `word` is written at `from`; null when the block ends before that can be told.
  const says = (word, from) => {
    for (let index = 0; index < word.length; index += 1) {
      if (from + index >= length) return null;
      if (bytes[from + index] !== word.charCodeAt(index)) return false;
    }
    return true;
  };
  // Just past the next `word` from `from` on, or -1 when it is not in this block.
  const past = (word, from) => {
    const start = word.charCodeAt(0);
    for (let place = bytes.indexOf(start, from); place >= 0 && place + word.length <= length; place = bytes.indexOf(start, place + 1)) if (says(word, place)) return place + word.length;
    return -1;
  };

  const encodingOf = (from, to) => {
    if (!says("<?xml", from) || !isSpace(bytes[from + 5])) return;
    const said = /\sencoding\s*=\s*["']([^"']*)["']/.exec(textOfBytes(bytes.subarray(from, to)));
    if (said && !/^utf-?8$/i.test(said[1])) throw new PatchError("encoding", { said: said[1] });
  };

  const scan = () => {
    while (at < length) {
      while (at < length && bytes[at] !== 60) at += 1;
      if (at + 1 >= length) return;
      const next = bytes[at + 1];
      if (next === 33) { // <!
        const comment = says("<!--", at);
        const cdata = says("<![CDATA[", at);
        if (comment === null || cdata === null) return;
        if (!comment && !cdata) throw new PatchError("markup", { what: "doctype" });
        if (depth === 0 && cdata) throw new PatchError("markup", { what: "text outside" });
        const end = comment ? past("-->", at + 4) : past("]]>", at + 9);
        if (end < 0) return;
        at = end;
        continue;
      }
      if (next === 63) { // <? … ?>
        const end = past("?>", at + 2);
        if (end < 0) return;
        if (base + at <= 3) encodingOf(at, end);
        at = end;
        continue;
      }
      const closing = next === 47;
      let quote = 0;
      let end = at + 1;
      for (; end < length; end += 1) {
        const code = bytes[end];
        if (quote !== 0) {
          if (code === quote) quote = 0;
        } else if (code === 62) break;
        else if (!closing && (code === 34 || code === 39)) quote = code;
        else if (code === 60) throw new PatchError("markup", { what: "tag" });
      }
      if (end >= length) return;
      const self = !closing && bytes[end - 1] === 47;
      let nameTo = at + (closing ? 2 : 1);
      tag.nameFrom = nameTo;
      tag.localFrom = nameTo;
      const nameMost = self ? end - 1 : end;
      while (nameTo < nameMost && !isSpace(bytes[nameTo])) {
        if (bytes[nameTo] === 58) tag.localFrom = nameTo + 1;
        nameTo += 1;
      }
      if (nameTo === tag.localFrom) throw new PatchError("markup", { what: "name" });
      tag.nameTo = nameTo;
      tag.attributesTo = nameMost;
      tag.bytes = bytes;
      tag.base = base;
      tag.at = base + at;
      tag.end = base + end + 1;
      tag.kind = closing ? CLOSE : self ? SELF : OPEN;
      if (closing) {
        depth -= 1;
        if (depth < 0) throw new PatchError("markup", { what: "nothing open" });
      } else if (depth === 0) {
        elements += 1;
        if (elements > 1) throw new PatchError("markup", { what: "two roots" });
      }
      tag.depth = depth;
      if (tag.kind === OPEN) depth += 1;
      at = end + 1;
      visit(tag);
    }
  };

  // The bytes still wanted (from `held`, or from the tag that is not whole) kept for the next block.
  const keep = () => {
    const from = Math.max(0, Math.min(at, held - base));
    const rest = length - from;
    if (bytes === own) own.copyWithin(0, from, length);
    else {
      if (own.length < rest) own = new Uint8Array(Math.max(rest * 2, 1 << 12));
      own.set(bytes.subarray(from, length));
    }
    bytes = own;
    length = rest;
    base += from;
    at -= from;
  };

  return {
    write(block) {
      if (block.length === 0) return;
      if (length === 0) {
        bytes = block;
        length = block.length;
      } else {
        if (length + block.length > own.length) {
          const grown = new Uint8Array((length + block.length) * 2);
          grown.set(own.subarray(0, length));
          own = grown;
        }
        own.set(block, length);
        bytes = own;
        length += block.length;
      }
      if (first) {
        if (length < 2) return keep();
        first = false;
        if (bytes[0] === 0 || bytes[1] === 0 || (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) throw new PatchError("encoding", { said: "UTF-16" });
      }
      scan();
      keep();
      if (length - at > TAG_MOST * 4) throw new PatchError("large", { what: "tag" });
    },
    end() {
      if (depth !== 0 || elements === 0 || at < length) throw new PatchError("markup", { what: "cut short" });
    },
    hold(from) {
      held = from;
    },
    slice(from, to) {
      if (from < base || to > base + length) throw new Error(`bytes ${from} to ${to} are no longer held`);
      return bytes.slice(from - base, to - base);
    },
    /** The bytes seen so far, from the part's start. */
    get size() {
      return base + length;
    },
  };
}

/** A part as it streams (`blocks`, an iterable of Uint8Array, async or not), its tags to `visit(tag, scanner)`: none of it is kept. */
export async function scanBlocks(blocks, visit) {
  const scanner = createTagScanner((tag) => visit(tag, scanner));
  for await (const block of blocks) scanner.write(block);
  scanner.end();
}

/** A small part held whole (`bytes`), its tags to `visit(tag, scanner)`. */
export function scanTags(bytes, visit) {
  const scanner = createTagScanner((tag) => visit(tag, scanner));
  scanner.write(bytes);
  scanner.end();
  return scanner;
}
