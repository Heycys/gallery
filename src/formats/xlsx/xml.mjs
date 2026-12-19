// The XML of a workbook's parts, read as it streams (docs/folders.md "Excel workbooks"): bytes in, a block at a time, cut anywhere
// (a tag, a character, an entity across two blocks reads as if whole); start tags, text and end tags out, to a handler's open(tag),
// text(string) and close(name). Only what a workbook needs, and nothing a file could turn against the reader:
//  - a name is its local part (x:c is c: the prefixes a writer picks are not the reader's business);
//  - the five entities XML predefines and numeric character references are read; any other &name; stays as it is written (no
//    document type can define one: a <!DOCTYPE …> or <!ENTITY …> is refused at once, as a damaged part, `XmlError` "doctype", so an
//    entity is never expanded, a billion laughs never laughed);
//  - an attribute is looked up by its name (tag.get("r"), the qualified name or its local part), never made a key of an object;
//  - a tag longer than TAG_MOST, or a text longer than TEXT_MOST, is no workbook's: a tag refused ("large"), a text cut there;
//  - an element left open at the end, a tag cut off, or no element at all is no XML (`XmlError` "truncated", "empty"): a damaged part;
//  - CDATA as written, comments and processing instructions skipped, a byte-order mark (UTF-8 or UTF-16) not a character, line
//    breaks as XML reads them (CR LF and CR are LF in text; tab, CR and LF are spaces in an attribute's value).
// Pure: no Node, no I/O. The handler says when it wants text (`tokens.keepText`): a sheet's text between tags is skipped unread
// unless it is a value, a formula or a string.

/** The longest tag a part may hold (in characters). */
export const TAG_MOST = 1 << 20;
/** The longest text a part may hold between two tags (in characters; Excel holds a cell to 32,767). */
export const TEXT_MOST = 1 << 22;

export class XmlError extends Error {
  constructor(reason, detail = "") {
    super(`XML: ${reason}${detail ? ` (${detail})` : ""}`);
    this.code = "xml";
    this.reason = reason;
  }
}

const PREDEFINED = new Map([["lt", "<"], ["gt", ">"], ["amp", "&"], ["quot", '"'], ["apos", "'"]]);
const ENTITY = /&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g;

/** `text` with the predefined entities and numeric references read (any other left as written). */
export function decodeEntities(text) {
  if (text.indexOf("&") < 0) return text;
  return text.replace(ENTITY, (whole, name) => {
    if (name.charCodeAt(0) === 35) {
      const code = name.charCodeAt(1) === 120 ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return "�";
      return String.fromCodePoint(code);
    }
    return PREDEFINED.get(name) ?? whole;
  });
}

const lineBreaks = (text) => (text.indexOf("\r") < 0 ? text : text.replace(/\r\n?/g, "\n"));

const SPECIAL = /[&\t\n\r]/; // what makes an attribute's value not what it is written as
const isSpace = (code) => code === 32 || code === 9 || code === 10 || code === 13;

/**
 * A start tag as the handler sees it (one object, used again for the next tag: read what is wanted before returning):
 * name (local), qname (as written), self (closed in itself: <c/>), get(attribute) (its value read, or null), has(attribute).
 */
class Tag {
  constructor() {
    this.source = "";
    this.start = 0; // just past the name
    this.end = 0; // at the ">" (or "/>")
    this.name = "";
    this.qname = "";
    this.self = false;
    this.parsed = false;
    this.prefixed = false; // whether any attribute's name has a prefix
    this.count = 0;
    this.names = [];
    this.from = [];
    this.to = [];
  }

  set(source, start, end, qname, self) {
    this.source = source;
    this.start = start;
    this.end = end;
    this.qname = qname;
    const colon = qname.indexOf(":");
    this.name = colon < 0 ? qname : qname.slice(colon + 1);
    this.self = self;
    this.parsed = false;
  }

  parse() {
    this.parsed = true;
    this.prefixed = false;
    this.count = 0;
    const s = this.source;
    const end = this.end;
    let at = this.start;
    while (at < end) {
      while (at < end && isSpace(s.charCodeAt(at))) at += 1;
      if (at >= end) break;
      const nameStart = at;
      while (at < end) {
        const code = s.charCodeAt(at);
        if (code === 61 || isSpace(code)) break; // =
        at += 1;
      }
      const name = s.slice(nameStart, at);
      while (at < end && isSpace(s.charCodeAt(at))) at += 1;
      if (s.charCodeAt(at) !== 61) break; // an attribute without a value: not XML; the rest is not read
      at += 1;
      while (at < end && isSpace(s.charCodeAt(at))) at += 1;
      const quote = s.charCodeAt(at);
      if (quote !== 34 && quote !== 39) break;
      const close = s.indexOf(quote === 34 ? '"' : "'", at + 1);
      if (close < 0 || close > end) break;
      const index = this.count;
      this.names[index] = name;
      if (!this.prefixed && name.indexOf(":") >= 0) this.prefixed = true;
      this.from[index] = at + 1;
      this.to[index] = close;
      this.count += 1;
      at = close + 1;
    }
  }

  find(name) {
    if (!this.parsed) this.parse();
    for (let index = 0; index < this.count; index += 1) if (this.names[index] === name) return index;
    if (!this.prefixed) return -1;
    // the local part: r:id is "id" to a reader that does not know which prefix the writer gave the relationships' namespace
    for (let index = 0; index < this.count; index += 1) {
      const each = this.names[index];
      const colon = each.indexOf(":");
      if (colon >= 0 && each.length - colon - 1 === name.length && each.endsWith(name)) return index;
    }
    return -1;
  }

  /** The value of attribute `name` (its qualified name, else its local part), read; null when the tag has none. */
  get(name) {
    const index = this.find(name);
    if (index < 0) return null;
    const raw = this.source.slice(this.from[index], this.to[index]);
    if (!SPECIAL.test(raw)) return raw;
    return decodeEntities(raw.replace(/\r\n?|[\t\n]/g, " "));
  }

  has(name) {
    return this.find(name) >= 0;
  }

  /** Every attribute as [name, value] (for a small part's few tags; never a key of an object). */
  entries() {
    if (!this.parsed) this.parse();
    const out = [];
    for (let index = 0; index < this.count; index += 1) out.push([this.names[index], this.get(this.names[index])]);
    return out;
  }
}

/**
 * A reader of one part: write(bytes) a block at a time (a Uint8Array), then end(). `handler` has open(tag), close(name) and
 * text(string) (each optional). Throws XmlError on a document type, on markup that is not XML's, or on a tag past TAG_MOST.
 * `halt()` stops it where it is (a limit reached): what follows is not read.
 */
export function createXmlReader(handler) {
  const open = typeof handler.open === "function" ? handler.open.bind(handler) : () => {};
  const close = typeof handler.close === "function" ? handler.close.bind(handler) : () => {};
  const onText = typeof handler.text === "function" ? handler.text.bind(handler) : () => {};
  const tag = new Tag();
  let decoder = null;
  let carry = "";
  let pending = []; // the text since the last tag, while it is wanted: pieces as written
  let marks = []; // whether each piece is a CDATA section's (its text is not entity-read)
  let pendingLength = 0;
  let single = ""; // A plain text piece needs no arrays or join until a second piece follows.
  let first = true;
  let held = null; // the first byte, when the first block has but one: the mark of UTF-16 is two
  let depth = 0;
  let elements = 0;
  const state = { keepText: false, halted: false, bytes: 0 };
  handler.tokens = state; // the handler turns keepText on and off

  // A run of pieces that are not CDATA is joined before its entities and line breaks are read: an entity or a CR LF may be cut
  // between two blocks.
  const flush = () => {
    if (single !== "") {
      const text = single;
      single = "";
      pendingLength = 0;
      onText(decodeEntities(lineBreaks(text)));
      return;
    }
    if (pending.length === 0) return;
    let text = "";
    let run = [];
    for (let index = 0; index < pending.length; index += 1) {
      if (marks[index]) {
        if (run.length) text += decodeEntities(lineBreaks(run.join("")));
        run = [];
        text += lineBreaks(pending[index]);
      } else run.push(pending[index]);
    }
    if (run.length) text += decodeEntities(lineBreaks(run.join("")));
    pending = [];
    marks = [];
    pendingLength = 0;
    onText(text);
  };
  const keep = (text, raw = false) => {
    if (!state.keepText || text.length === 0 || pendingLength >= TEXT_MOST) return;
    const room = TEXT_MOST - pendingLength;
    if (!raw && pendingLength === 0) {
      single = text.length > room ? text.slice(0, room) : text;
      pendingLength = single.length;
      return;
    }
    if (single !== "") {
      pending.push(single);
      marks.push(false);
      single = "";
    }
    pending.push(text.length > room ? text.slice(0, room) : text);
    marks.push(raw);
    pendingLength += Math.min(room, text.length);
  };

  // The end of the start tag that begins at `lt` (its ">", outside any quoted value), or -1 when this block holds no end of it.
  // (A character at a time over the tag alone: an indexOf of a quote would run to the end of the block for every tag.)
  const tagEnd = (s, lt) => {
    const n = s.length;
    let quote = 0;
    for (let at = lt + 1; at < n; at += 1) {
      const code = s.charCodeAt(at);
      if (quote !== 0) {
        if (code === quote) quote = 0;
      } else if (code === 62) return at;
      else if (code === 34 || code === 39) quote = code;
    }
    return -1;
  };

  const scan = (s) => {
    const n = s.length;
    let i = 0;
    while (i < n && !state.halted) {
      const lt = s.charCodeAt(i) === 60 ? i : s.indexOf("<", i);
      if (lt < 0) {
        keep(s.slice(i));
        return "";
      }
      if (lt > i) keep(s.slice(i, lt));
      if (lt + 1 >= n) return s.slice(lt);
      const next = s.charCodeAt(lt + 1);
      if (next === 47) { // </name>
        // Most sheet end tags are </c>, </v>, </f> or </t>. Only the exact, unprefixed form is short.
        const first = s.charCodeAt(lt + 2);
        const short = first >= 97 && first <= 122 && s.charCodeAt(lt + 3) === 62;
        const gt = short ? lt + 3 : s.indexOf(">", lt + 2);
        if (gt < 0) return s.slice(lt);
        flush();
        let qname = short ? s[lt + 2] : s.slice(lt + 2, gt);
        let colon = -1;
        if (!short) {
          if (isSpace(qname.charCodeAt(qname.length - 1))) qname = qname.trim();
          colon = qname.indexOf(":");
        }
        depth -= 1;
        if (depth < 0) throw new XmlError("markup", `</${qname}> with nothing open`);
        if (!state.halted) close(colon < 0 ? qname : qname.slice(colon + 1));
        i = gt + 1;
      } else if (next === 33) { // <!
        if (s.startsWith("<!--", lt)) {
          const end = s.indexOf("-->", lt + 4);
          if (end < 0) return s.slice(lt);
          i = end + 3;
        } else if (s.startsWith("<![CDATA[", lt)) {
          const end = s.indexOf("]]>", lt + 9);
          if (end < 0) return s.slice(lt);
          keep(s.slice(lt + 9, end), true);
          i = end + 3;
        } else {
          const rest = s.slice(lt, lt + 9);
          if (rest.length < 9 && ["<![CDATA[", "<!--", "<!DOCTYPE"].some((each) => each.startsWith(rest))) return s.slice(lt);
          const word = s.slice(lt + 2, lt + 9).toUpperCase();
          throw new XmlError(word.startsWith("DOCTYPE") || word.startsWith("ENTITY") ? "doctype" : "markup");
        }
      } else if (next === 63) { // <? … ?>
        const end = s.indexOf("?>", lt + 2);
        if (end < 0) return s.slice(lt);
        i = end + 2;
      } else {
        const short = next >= 97 && next <= 122 && s.charCodeAt(lt + 2) === 62;
        const gt = short ? lt + 2 : tagEnd(s, lt);
        if (gt < 0) return s.slice(lt);
        flush();
        let nameEnd = short ? gt : lt + 1;
        while (nameEnd < gt) {
          const code = s.charCodeAt(nameEnd);
          if (isSpace(code) || code === 47) break;
          nameEnd += 1;
        }
        const self = s.charCodeAt(gt - 1) === 47;
        const qname = short ? s[lt + 1] : s.slice(lt + 1, nameEnd);
        if (qname.length === 0) throw new XmlError("markup");
        tag.set(s, nameEnd, self ? gt - 1 : gt, qname, self);
        elements += 1;
        if (!self) depth += 1;
        if (state.halted) break;
        open(tag);
        if (self && !state.halted) close(tag.name);
        i = gt + 1;
      }
    }
    return "";
  };

  return {
    state,
    /** Reads the next block of the part's bytes. */
    write(bytes) {
      if (state.halted) return;
      state.bytes += bytes.length;
      if (first) {
        if (held) {
          const joined = new Uint8Array(bytes.length + 1);
          joined.set(held);
          joined.set(bytes, 1);
          bytes = joined;
        } else if (bytes.length === 1) {
          held = Uint8Array.from(bytes);
          return;
        }
        if (bytes.length === 0) return;
        first = false;
        let label = "utf-8";
        if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) label = "utf-16le";
        else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) label = "utf-16be";
        decoder = new TextDecoder(label);
      }
      const s = carry + decoder.decode(bytes, { stream: true });
      carry = scan(s);
      if (carry.length > TAG_MOST) throw new XmlError("large", `a tag of more than ${TAG_MOST} characters`);
    },
    /** The part has no more bytes. */
    end() {
      if (state.halted) return;
      if (first && held) {
        decoder = new TextDecoder("utf-8");
        carry = decoder.decode(held, { stream: true });
      }
      const rest = decoder ? decoder.decode() : "";
      carry = scan(carry + rest);
      if (state.halted) return;
      flush();
      if (carry.length > 0 || depth > 0) throw new XmlError("truncated");
      if (elements === 0) throw new XmlError("empty");
    },
    /** Stops reading here (a limit): write and end do nothing more. */
    halt() {
      state.halted = true;
    },
  };
}

/** A whole part (bytes) read at once through `handler` (for the small parts: content types, relationships, workbook, styles). */
export function readXml(bytes, handler) {
  const reader = createXmlReader(handler);
  reader.write(bytes);
  reader.end();
  return reader;
}
