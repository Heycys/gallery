// The encoding a plain page says of itself, read from its bytes as a browser reads them before it parses: one reading for
// Gallery's live preview of the page (src/server/content-source.mjs: its answer says charset=utf-8 of a page that says none
// and reads as UTF-8, and its frame's script goes right after the <meta> that says one) and for the edit of the page's words
// (src/formats/web-html/projection.mjs readPage: a page that says another encoding than UTF-8 refused, one that says none told
// of in the edit bar). The three read apart before (MF-5b's recheck, its third to fifth: a <meta> written with its http-equiv
// twice, or a control character between "charset" and "=", read by Chrome as GBK and by Gallery as saying nothing, so that
// the reader's words were garbled in Gallery's own preview; an og:description that mentioned "charset=" taken by the
// preview for a declaration, its page of Chinese shown garbled; a <meta charset> in the body past 1024 bytes, which Chrome
// never reads, taken for one).
//
// pageCharsets(bytes) reads, of no tree (no parse5: the content source is a light module):
//   - a byte-order mark (it decides);
//   - an XML declaration's encoding at the very start (Chrome reads it in an HTML page too);
//   - the HTML standard's prescan of the first PRESCAN_BYTES (prescanCharsets: what Firefox and the standard go by; a <meta>
//     in a script's string or a <noscript> counts);
//   - Chrome's prescan (headScan): a tokenizer's reading (a script's, a style's, a title's words no markup; a <noscript>'s
//     markup, its scripting off) of the first PRESCAN_BYTES and on past them while nothing but what a <head> holds has come
//     (<script>, <noscript>, <style>, <link>, <meta>, <object>, <title>, <base>; <html> and <head> opened), to HEAD_SCAN_MOST.
// Every <meta> read by its attributes the way a browser may: each value of an attribute written twice (Chrome takes another
// one than the standard), a content attribute's charset with an http-equiv of content-type alone (the standard's pragma),
// any control character white space within the content (Chrome's), on the safe side: every label any of them gives listed.

/** How many bytes of a page the standard's prescan reads (its encouraged 1024). */
export const PRESCAN_BYTES = 1024;
/** How far Chrome's prescan is followed in a page whose <head> goes on (an edited page is 2 MB at most). */
export const HEAD_SCAN_MOST = 2 * 1024 * 1024;

/**
 * The labels a browser reads as UTF-8: UTF-8's own, and UTF-16's (a <meta> or an XML declaration that says UTF-16 is read
 * as UTF-8: a page whose bytes were UTF-16 says so in them).
 */
export const UTF8_LABELS = new Set(["unicode-1-1-utf-8", "unicode11utf8", "unicode20utf8", "utf-8", "utf8", "x-unicode20utf8",
  "utf-16", "utf-16le", "utf-16be", "csunicode", "iso-10646-ucs-2", "ucs-2", "unicode", "unicodefeff", "unicodefffe"]);

/** A label as written, trimmed of HTML's white space and in lower case. */
export const label = (value) => String(value).replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "").toLowerCase();
const CONTROL = (code) => code <= 0x20; // Chrome's white space in a content attribute and an XML declaration
const TAG_SPACE = (code) => code === 9 || code === 10 || code === 12 || code === 13 || code === 32;
const LETTER = (code) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);

/**
 * The encoding a <meta>'s content attribute says (`content`: "text/html; charset=gbk"), trimmed and in lower case, or null:
 * the HTML standard's "algorithm for extracting a character encoding from a meta element" (the first "charset" followed by
 * "=", its value quoted to the matching quote, else up to white space, a quote or ";"), with any control character for white
 * space as Chrome reads it ("charset\v=gbk" is GBK there).
 */
export function charsetOfContent(content) {
  const text = String(content ?? "");
  const lower = text.toLowerCase();
  let position = 0;
  for (;;) {
    const found = lower.indexOf("charset", position);
    if (found < 0) return null;
    let at = found + 7;
    while (at < text.length && CONTROL(text.charCodeAt(at))) at++;
    if (text[at] !== "=") {
      position = at;
      continue;
    }
    at++;
    while (at < text.length && CONTROL(text.charCodeAt(at))) at++;
    if (at >= text.length) return null;
    if (text[at] === '"' || text[at] === "'") {
      const end = text.indexOf(text[at], at + 1);
      return end < 0 ? null : label(text.slice(at + 1, end));
    }
    let end = at;
    while (end < text.length && !CONTROL(text.charCodeAt(end)) && !";\"'".includes(text[end])) end++;
    return label(text.slice(at, end));
  }
}

/**
 * The labels a <meta> of attributes `attributes` ([name, value] in order, names in lower case, each one written twice
 * there too) says: each charset attribute's, and each content attribute's charset where an http-equiv says content-type.
 */
function metaLabels(attributes) {
  let pragma = false;
  const charsets = [];
  const contents = [];
  for (const [name, value] of attributes) {
    if (name === "http-equiv") {
      if (value.toLowerCase() === "content-type") pragma = true;
    } else if (name === "charset") charsets.push(label(value));
    else if (name === "content") {
      const said = charsetOfContent(value);
      if (said !== null) contents.push(said);
    }
  }
  return pragma ? [...charsets, ...contents] : charsets;
}

const SPACE_BYTE = (byte) => byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d || byte === 0x20;
const LETTER_BYTE = (byte) => (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a);
const lowerByte = (byte) => (byte >= 0x41 && byte <= 0x5a ? byte + 0x20 : byte);

/**
 * The encodings page bytes `bytes` say in their first PRESCAN_BYTES by the HTML standard's "prescan a byte stream to
 * determine its encoding" (what a browser reading the file from disk goes by when no byte-order mark decides): every
 * <meta> it would take one from, labels trimmed and in lower case, in order (an unknown one kept, so that a page whose label
 * no browser reads as UTF-8 is refused), each value of an attribute written twice too (the standard takes the first, Chrome
 * may take another). Bytes, not a tree: a "<meta" in a script's string or a <noscript> counts, one in a comment does not. A
 * UTF-16 XML declaration's bytes give "utf-16le" or "utf-16be" marked as not from a <meta> ("xml:utf-16le"): no UTF-8 page
 * starts so.
 */
export function prescanCharsets(bytes) {
  const end = Math.min(bytes.length, PRESCAN_BYTES);
  const at = (index) => (index < end ? bytes[index] : -1);
  if (at(0) === 0x3c && at(1) === 0x00 && at(2) === 0x3f && at(3) === 0x00) return ["xml:utf-16le"];
  if (at(0) === 0x00 && at(1) === 0x3c && at(2) === 0x00 && at(3) === 0x3f) return ["xml:utf-16be"];
  const labels = [];
  let position = 0;
  // The standard's "get an attribute": { name, value } with position past it, or null (none: position at the ">"), or
  // undefined (the bytes ran out: the prescan ends).
  const attribute = () => {
    while (SPACE_BYTE(at(position)) || at(position) === 0x2f) position++;
    if (at(position) === -1) return undefined;
    if (at(position) === 0x3e) return null;
    let name = "";
    let value = "";
    for (;;) {
      const byte = at(position);
      if (byte === -1) return undefined;
      if (byte === 0x3d && name) {
        position++;
        break;
      }
      if (SPACE_BYTE(byte)) {
        while (SPACE_BYTE(at(position))) position++;
        if (at(position) !== 0x3d) return { name, value };
        position++;
        break;
      }
      if (byte === 0x2f || byte === 0x3e) return { name, value };
      name += String.fromCharCode(lowerByte(byte));
      position++;
    }
    while (SPACE_BYTE(at(position))) position++;
    const first = at(position);
    if (first === -1) return undefined;
    if (first === 0x22 || first === 0x27) {
      for (position++; ; position++) {
        const byte = at(position);
        if (byte === -1) return undefined;
        if (byte === first) {
          position++;
          return { name, value };
        }
        value += String.fromCharCode(lowerByte(byte));
      }
    }
    if (first === 0x3e) return { name, value };
    for (;;) {
      const byte = at(position);
      if (byte === -1) return undefined;
      if (SPACE_BYTE(byte) || byte === 0x3e) return { name, value };
      value += String.fromCharCode(lowerByte(byte));
      position++;
    }
  };
  while (position < end) {
    const byte = at(position);
    if (byte !== 0x3c) {
      position++;
      continue;
    }
    const next = at(position + 1);
    if (next === 0x21 && at(position + 2) === 0x2d && at(position + 3) === 0x2d) {
      // A comment: to the first "-->" after "<!" (its dashes may be the "<!--"'s own).
      let index = position + 2;
      while (index < end && !(at(index) === 0x2d && at(index + 1) === 0x2d && at(index + 2) === 0x3e)) index++;
      if (index >= end) break;
      position = index + 3;
      continue;
    }
    const meta = [0x6d, 0x65, 0x74, 0x61].every((code, k) => lowerByte(at(position + 1 + k)) === code) && (SPACE_BYTE(at(position + 5)) || at(position + 5) === 0x2f);
    if (meta) {
      position += 5;
      const attributes = [];
      for (;;) {
        const found = attribute();
        if (found === undefined) return labels;
        if (found === null) break;
        attributes.push([found.name, found.value]);
      }
      labels.push(...metaLabels(attributes));
      position++;
      continue;
    }
    if (LETTER_BYTE(next) || (next === 0x2f && LETTER_BYTE(at(position + 2)))) {
      position += next === 0x2f ? 2 : 1;
      while (position < end && !SPACE_BYTE(at(position)) && at(position) !== 0x3e) position++;
      for (;;) {
        const found = attribute();
        if (found === undefined) return labels;
        if (found === null) break;
      }
      position++;
      continue;
    }
    if (next === 0x21 || next === 0x2f || next === 0x3f) {
      let index = position + 1;
      while (index < end && at(index) !== 0x3e) index++;
      position = index + 1;
      continue;
    }
    position++;
  }
  return labels;
}

/** The encoding an XML declaration at the very start of page text `text` says (Chrome's reading, in an HTML page too), or null. */
export function xmlCharset(text) {
  if (!text.startsWith("<?xml")) return null;
  const end = text.indexOf(">");
  if (end < 0) return null;
  const declaration = text.slice(0, end);
  let at = declaration.indexOf("encoding");
  if (at < 0) return null;
  at += 8;
  while (at < declaration.length && CONTROL(declaration.charCodeAt(at))) at++;
  if (declaration[at] !== "=") return null;
  at++;
  while (at < declaration.length && CONTROL(declaration.charCodeAt(at))) at++;
  const quote = declaration[at];
  if (quote !== '"' && quote !== "'") return null;
  const close = declaration.indexOf(quote, at + 1);
  return close < 0 ? null : label(declaration.slice(at + 1, close));
}

// Chrome's prescan (HTMLMetaCharsetParser): what a <head> holds keeps it going past PRESCAN_BYTES; any other tag, an end tag of
// <head> or <html> too, ends it there. Its tokenizer reads the words of these as no markup (UpdateStateFor), and a
// <noscript>'s as markup (no scripting in it).
const HEAD_TAGS = new Set(["script", "noscript", "style", "link", "meta", "object", "title", "base"]);
const RAW_TAGS = new Set(["script", "style", "title", "textarea", "xmp", "iframe", "noframes"]);

/**
 * A tag's attributes in text `text` from `at` (right past its name) as a tokenizer reads them: { attributes: [[name, value]]
 * (names in lower case, each one written twice too), end (past its ">") }, or null where the text ends first.
 */
function tagAt(text, at) {
  const n = text.length;
  const attributes = [];
  while (at < n) {
    const code = text.charCodeAt(at);
    if (TAG_SPACE(code) || code === 47) {
      at++;
      continue;
    }
    if (code === 62) return { attributes, end: at + 1 };
    let after = at + 1; // the name: its first character may be "="
    while (after < n && !TAG_SPACE(text.charCodeAt(after)) && !"/>=".includes(text[after])) after++;
    const name = text.slice(at, after).toLowerCase();
    at = after;
    while (at < n && TAG_SPACE(text.charCodeAt(at))) at++;
    if (text[at] !== "=") {
      attributes.push([name, ""]);
      continue;
    }
    at++;
    while (at < n && TAG_SPACE(text.charCodeAt(at))) at++;
    const quote = text[at];
    if (quote === '"' || quote === "'") {
      const close = text.indexOf(quote, at + 1);
      if (close < 0) return null;
      attributes.push([name, text.slice(at + 1, close)]);
      at = close + 1;
    } else {
      const start = at;
      while (at < n && !TAG_SPACE(text.charCodeAt(at)) && text.charCodeAt(at) !== 62) at++;
      attributes.push([name, text.slice(start, at)]);
    }
  }
  return null;
}

/** Where the end tag of raw text element `name` stands in text `text` from `from` ("</name" then white space, / or >), or -1. */
function rawEnd(text, from, name) {
  for (let at = text.indexOf("</", from); at >= 0; at = text.indexOf("</", at + 2)) {
    const after = text.charCodeAt(at + 2 + name.length);
    if (text.slice(at + 2, at + 2 + name.length).toLowerCase() === name && (TAG_SPACE(after) || after === 47 || after === 62)) return at;
  }
  return -1;
}

/** Where a comment that starts at `lt` of text `text` ends (past its "-->" or "--!>"), or -1 for none: the tokenizer's. */
function commentEnd(text, lt) {
  if (text.startsWith("<!-->", lt)) return lt + 5;
  if (text.startsWith("<!--->", lt)) return lt + 6;
  for (let from = lt + 4; ; ) {
    const dashes = text.indexOf("--", from);
    if (dashes < 0) return -1;
    if (text.charCodeAt(dashes + 2) === 62) return dashes + 3;
    if (text.startsWith("!>", dashes + 2)) return dashes + 4;
    from = dashes + 1;
  }
}

/**
 * Chrome's prescan of page text `text` (each byte a character): { labels (every <meta>'s, each value of an attribute written
 * twice too), after (right past the first <meta> that says one, within PRESCAN_BYTES and in no <noscript>: where a script may
 * go with the declaration where it was; or null) }.
 */
export function headScan(text) {
  const n = text.length;
  const labels = [];
  let after = null;
  let inHead = true;
  let noscript = 0;
  let index = 0;
  while (index < n) {
    const lt = text.indexOf("<", index);
    if (lt < 0 || (!inHead && lt >= PRESCAN_BYTES)) break;
    if (text.startsWith("<!--", lt)) {
      index = commentEnd(text, lt);
      if (index < 0) break;
      continue;
    }
    const next = text.charCodeAt(lt + 1);
    const closing = next === 47;
    if (next === 33 || next === 63 || (closing && !LETTER(text.charCodeAt(lt + 2)))) {
      // a doctype, a bogus comment (<!x>, <?pi>, </ >) to the next >
      const gt = text.indexOf(">", lt + 2);
      if (gt < 0) break;
      index = gt + 1;
      continue;
    }
    const start = closing ? lt + 2 : lt + 1;
    if (!LETTER(text.charCodeAt(start))) {
      index = lt + 1; // a < that is a word
      continue;
    }
    let at = start;
    while (at < n && !TAG_SPACE(text.charCodeAt(at)) && text.charCodeAt(at) !== 47 && text.charCodeAt(at) !== 62) at++;
    const name = text.slice(start, at).toLowerCase();
    const tag = tagAt(text, at);
    if (!tag) break;
    index = tag.end;
    if (closing) {
      if (name === "noscript" && noscript) noscript--;
      if (!HEAD_TAGS.has(name)) inHead = false;
      continue;
    }
    if (name === "meta") {
      const said = metaLabels(tag.attributes);
      labels.push(...said);
      if (said.length && after === null && !noscript && tag.end <= PRESCAN_BYTES) after = tag.end;
    }
    if (!HEAD_TAGS.has(name) && name !== "html" && name !== "head") inHead = false;
    if (name === "noscript") noscript++;
    if (name === "plaintext") break;
    if (RAW_TAGS.has(name)) {
      const close = rawEnd(text, tag.end, name);
      if (close < 0) break;
      index = close;
    }
  }
  return { labels, after };
}

const BYTES_AS_TEXT = new TextDecoder("latin1"); // windows-1252: a character of each byte, its ASCII as it is

/**
 * What page bytes `bytes` say of their encoding: { bom ("utf-8", "utf-16le", "utf-16be" or null), labels (every one a
 * browser may take from the page, on the safe side: its XML declaration's, the standard's prescan's, Chrome's; a page that
 * has one not in UTF8_LABELS is refused for editing), declared (a byte-order mark, an XML declaration, a <meta> that Chrome's
 * prescan reads: Gallery's preview then leaves the encoding to the page, and the edit bar does not tell of a page that says
 * none), utf16 (its bytes UTF-16's: served as they are), after (where the preview's script goes: headScan's) }.
 */
export function pageCharsets(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { bom: "utf-8", labels: [], declared: true, utf16: false, after: null };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { bom: "utf-16le", labels: [], declared: true, utf16: true, after: null };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { bom: "utf-16be", labels: [], declared: true, utf16: true, after: null };
  const text = BYTES_AS_TEXT.decode(bytes.subarray(0, Math.min(bytes.length, HEAD_SCAN_MOST)));
  const xml = xmlCharset(text);
  const standard = prescanCharsets(bytes);
  const utf16 = standard.length === 1 && standard[0].startsWith("xml:");
  const chrome = utf16 ? { labels: [], after: null } : headScan(text);
  const labels = [...new Set([...(xml === null ? [] : [xml]), ...standard, ...chrome.labels])];
  return { bom: null, labels, declared: xml !== null || utf16 || chrome.labels.length > 0, utf16, after: chrome.after };
}
