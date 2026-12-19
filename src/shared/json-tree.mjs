// A JSON value read without losing anything a reader of the file should see (a local folder's JSONL;
// docs/folders.md "CSV and JSONL"): JSON.parse would round a
// number past 2^53 (12345678901234567890 becomes 12345678901234567000) and keep the last of two keys of one name, so
// the viewer reads each line itself. A value is a small tree of arrays (sent to the page as JSON as it is):
//   ["o", [[key, value], …]]   an object, its entries in the file's order, a key written twice there twice
//   ["a", [value, …]]          an array
//   ["s", "words"]             a string (its escapes read: "中" is 中)
//   ["n", "12345678901234567890"]  a number, its text as the file writes it (1.50, 1e5, -0 alike)
//   ["b", true] | ["b", false] | ["z"]  true, false, null
// Pure: the server's reader (src/formats/jsonl/) and the viewer's page (src/editor/page/data-view/) share it.

/** How deep a value may nest before the line is said to be bad (a stack's worth). */
export const DEPTH_MOST = 400;

// Why a line does not read as JSON: a closed list the page says in the reader's words.
//   end         the line ends before its value does
//   unexpected  a character that cannot stand there (`char`)
//   trailing    something after the value
//   deep        nested past DEPTH_MOST
//   control     a control character written as it is in a string
//   escape      a backslash that starts no escape JSON has
//   number      a number JSON does not write (01, 1., .5, +1)
export const JSON_PROBLEMS = Object.freeze(["end", "unexpected", "trailing", "deep", "control", "escape", "number"]);

const WHITE = new Set([" ", "\t", "\n", "\r"]);
const ESCAPES = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

class Bad extends Error {
  constructor(reason, at, char = "") {
    super(reason);
    this.reason = reason;
    this.at = at;
    this.char = char;
  }
}

/**
 * The value `text` holds (one JSON value, white space around it allowed): { value } (the tree above), or { error: {
 * reason (JSON_PROBLEMS), at (the character's place, from 0), char (the character there, "" at the end) } }.
 * `spans`: also where each value stands in `text` ({ value, spans }: a tree as the value's, each { at: [start, end] }
 * in characters of `text`, an object's `entries` [{ key: [start, end] (its quotes in), value }], an array's `items`):
 * what writing one value back changes (docs/folders.md "Writing a data file").
 */
export function parseJson(text, { spans: keep = false } = {}) {
  const source = String(text ?? "");
  let at = 0;
  let span = null; // the span of the value read last (keep)
  const skip = () => {
    while (at < source.length && WHITE.has(source[at])) at++;
  };
  const fail = (reason, place = at) => {
    throw new Bad(reason, place, source[place] ?? "");
  };
  function string() {
    at++; // the opening quote
    let words = "";
    let from = at;
    for (;;) {
      if (at >= source.length) fail("end");
      const char = source[at];
      if (char === '"') {
        words += source.slice(from, at);
        at++;
        return words;
      }
      if (char === "\\") {
        words += source.slice(from, at);
        const next = source[at + 1];
        if (next === undefined) fail("end", at + 1);
        if (next === "u") {
          const hex = source.slice(at + 2, at + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail(hex.length < 4 && at + 2 + hex.length >= source.length ? "end" : "escape", at);
          words += String.fromCharCode(Number.parseInt(hex, 16));
          at += 6;
        } else if (next in ESCAPES) {
          words += ESCAPES[next];
          at += 2;
        } else fail("escape", at);
        from = at;
        continue;
      }
      if (char < " ") fail("control");
      at++;
    }
  }
  function value(depth) {
    if (depth > DEPTH_MOST) fail("deep");
    skip();
    const from = at;
    const made = read(depth);
    if (keep && made[0] !== "o" && made[0] !== "a") span = { at: [from, at] };
    return made;
  }
  function read(depth) {
    if (at >= source.length) fail("end");
    const char = source[at];
    if (char === "{") {
      const from = at;
      at++;
      const entries = [];
      const kept = keep ? [] : null;
      const close = () => {
        at++;
        if (keep) span = { at: [from, at], entries: kept };
        return ["o", entries];
      };
      skip();
      if (source[at] === "}") return close();
      for (;;) {
        skip();
        if (at >= source.length) fail("end");
        if (source[at] !== '"') fail("unexpected");
        const keyFrom = at;
        const key = string();
        const keyTo = at;
        skip();
        if (at >= source.length) fail("end");
        if (source[at] !== ":") fail("unexpected");
        at++;
        entries.push([key, value(depth + 1)]);
        if (keep) kept.push({ key: [keyFrom, keyTo], value: span });
        skip();
        if (at >= source.length) fail("end");
        if (source[at] === ",") {
          at++;
          continue;
        }
        if (source[at] === "}") return close();
        fail("unexpected");
      }
    }
    if (char === "[") {
      const from = at;
      at++;
      const items = [];
      const kept = keep ? [] : null;
      const close = () => {
        at++;
        if (keep) span = { at: [from, at], items: kept };
        return ["a", items];
      };
      skip();
      if (source[at] === "]") return close();
      for (;;) {
        items.push(value(depth + 1));
        if (keep) kept.push(span);
        skip();
        if (at >= source.length) fail("end");
        if (source[at] === ",") {
          at++;
          continue;
        }
        if (source[at] === "]") return close();
        fail("unexpected");
      }
    }
    if (char === '"') return ["s", string()];
    if (char === "-" || (char >= "0" && char <= "9")) {
      NUMBER.lastIndex = at;
      const match = NUMBER.exec(source);
      if (!match) fail("number");
      const end = at + match[0].length;
      // 01, 1., 1.e5, -: a number JSON does not write (what follows a number is its own check: a comma, a bracket, the end).
      if (/[0-9.eE+-]/.test(source[end] ?? "")) fail("number", end);
      at = end;
      return ["n", match[0]];
    }
    for (const [word, made] of [["true", ["b", true]], ["false", ["b", false]], ["null", ["z"]]]) {
      if (source.startsWith(word, at)) {
        at += word.length;
        return made;
      }
    }
    if (char === "+" || char === ".") fail("number");
    return fail("unexpected");
  }
  try {
    const made = value(0);
    const spans = span;
    skip();
    if (at < source.length) fail("trailing");
    return keep ? { value: made, spans } : { value: made };
  } catch (error) {
    if (error instanceof Bad) return { error: { reason: error.reason, at: error.at, char: error.char } };
    throw error;
  }
}

/** Whether number text `raw` (a tree's ["n", raw]) is an integer past what a JavaScript number holds exactly (2^53). */
export function bigInteger(raw) {
  if (!/^-?\d+$/.test(String(raw))) return false;
  const digits = String(raw).replace(/^-/, "");
  return digits.length > 16 || (digits.length === 16 && BigInt(digits) > 9007199254740991n);
}

const quoted = (words) => JSON.stringify(words);

/**
 * Value `node` written back as one line of JSON, as the file says it: its numbers' text, its keys each time they are
 * written, its order (`most`: at most this many characters, then "…"). What a table's cell shows of an object or array.
 */
export function compactOf(node, most = Infinity) {
  let out = "";
  const walk = (each) => {
    if (out.length > most) return;
    switch (each?.[0]) {
      case "o":
        out += "{";
        each[1].forEach(([key, value], at) => {
          if (out.length > most) return;
          if (at) out += ",";
          out += `${quoted(key)}:`;
          walk(value);
        });
        out += "}";
        break;
      case "a":
        out += "[";
        each[1].forEach((value, at) => {
          if (out.length > most) return;
          if (at) out += ",";
          walk(value);
        });
        out += "]";
        break;
      case "s":
        out += quoted(each[1]);
        break;
      case "n":
        out += each[1];
        break;
      case "b":
        out += each[1] ? "true" : "false";
        break;
      default:
        out += "null";
    }
  };
  walk(node);
  return out.length > most ? `${out.slice(0, most)}…` : out;
}

/** What a table's cell says of value `node`: a string's words, a number's text, true, false, null, or one line of JSON. */
export function cellOf(node, most = 2000) {
  if (!node) return "";
  if (node[0] === "s") return node[1].length > most ? `${node[1].slice(0, most)}…` : node[1];
  if (node[0] === "n") return node[1];
  return compactOf(node, most);
}

/** The values of key `key` in object `node`, in order (a key written twice: two), or [] (no such key, or no object). */
export function valuesOf(node, key) {
  if (node?.[0] !== "o") return [];
  return node[1].filter(([own]) => own === key).map(([, value]) => value);
}

/** The keys of object `node` in order, each once (a key written twice counted once, where it first stands); [] for no object. */
export function keysOf(node) {
  if (node?.[0] !== "o") return [];
  return [...new Set(node[1].map(([key]) => key))];
}

/** The kind of value `node` for what a column holds: "text", "number", "bool", "null", "object", "array". */
export const kindOf = (node) => ({ o: "object", a: "array", s: "text", n: "number", b: "bool", z: "null" })[node?.[0]] ?? "null";

// ---------- a value typed in (docs/folders.md "Writing a data file") ----------

/**
 * What words typed into a value make of it (the table's cell, a value of the tree): a string stays a string whatever is
 * typed; a number, true, false or null takes what reads as one of them (12, -1.5e3, true, null) and is a string
 * otherwise, and emptied it is null; a value not there yet (`was` null) is a number, true, false or null when it reads
 * as one, else a string. Never an object or an array (those are edited a value at a time).
 */
export function typedNode(words, was = null) {
  const text = String(words ?? "");
  if (was?.[0] === "s") return ["s", text];
  const trimmed = text.trim();
  if (trimmed === "") return was ? ["z"] : ["s", ""];
  const read = parseJson(trimmed);
  if (read.value && (read.value[0] === "n" || read.value[0] === "b" || read.value[0] === "z")) return read.value;
  return ["s", text];
}

/**
 * Whether a string or key `raw` (as the file writes it, its quotes in) spells what is not ASCII as \u escapes (Python's json.dumps):
 * a \u escape itself (an even number of backslashes before its own: `"\\u0041"` is a backslash and u0041, no escape; MF-7's review
 * #5) and nothing that is not ASCII.
 */
export const asciiStyle = (raw) => /(?:^|[^\\])(?:\\\\)*\\u[0-9a-fA-F]{4}/.test(String(raw)) && !/[^\x00-\x7f]/.test(String(raw));

/** Words `words` written as a JSON string, its quotes in (`ascii`: what is not ASCII as \u escapes, as the value it replaces was). */
export function quoteJson(words, { ascii = false } = {}) {
  const quoted = JSON.stringify(String(words ?? ""));
  return ascii ? quoted.replace(/[^\x00-\x7f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`) : quoted;
}

const SIMPLE_ESCAPES = { '"': 0x22, "\\": 0x5c, "/": 0x2f, b: 0x08, f: 0x0c, n: 0x0a, r: 0x0d, t: 0x09 };
const highHalf = (code) => code >= 0xd800 && code <= 0xdbff;
const lowHalf = (code) => code >= 0xdc00 && code <= 0xdfff;
const uEscape = (code) => `\\u${code.toString(16).padStart(4, "0")}`;
// Words `text` spelt inside a JSON string: a quote, a backslash and a control character escaped as JSON must (as JSON.stringify
// does), a half of a character of two code units with no other half too; what is past ASCII as \u escapes when `wide`, else as
// it is; nothing else (no \/).
function spellJson(text, wide) {
  let out = "";
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 0x22) out += '\\"';
    else if (code === 0x5c) out += "\\\\";
    else if (code < 0x20) out += JSON.stringify(text[at]).slice(1, -1);
    else if (highHalf(code) && lowHalf(text.charCodeAt(at + 1))) {
      out += wide ? uEscape(code) + uEscape(text.charCodeAt(at + 1)) : text.slice(at, at + 2);
      at++;
    } else if (highHalf(code) || lowHalf(code) || (wide && code > 0x7f)) out += uEscape(code);
    else out += text[at];
  }
  return out;
}

/**
 * The least change of JSON string literal `raw` (its quotes in, as the file spells it) that makes it read as `next`: { start,
 * end, text } (places of `raw`: the characters of it that change, every other kept as it is spelt, its escapes too), or null
 * (`raw` reads as `next` already, or is no string literal: the caller writes the whole value). What is put in is spelt as `raw`
 * spells: what is not ASCII as \u escapes where `raw` spells its own so and has none as it is (none of either: `ascii`, the
 * file's way), else as it is; a quote, a backslash and a control character escaped as JSON must; nothing else (Astra's review of
 * 2026-12-12, Medium 2: a value or a key edited wrote the whole string again, `"a\u0062C"` with its C made D was `"abD"`). A
 * character of two code units is changed whole, never cut between its halves.
 */
export function stringEdit(raw, next, { ascii = false } = {}) {
  if (typeof raw !== "string" || typeof next !== "string" || raw.length < 2 || raw[0] !== '"' || raw[raw.length - 1] !== '"') return null;
  const units = []; // the string's code units
  const starts = []; // where each one's spelling starts in `raw`
  let escapedWide = false;
  let plainWide = false;
  const close = raw.length - 1;
  for (let at = 1; at < close;) {
    starts.push(at);
    const code = raw.charCodeAt(at);
    if (code !== 0x5c) {
      if (code < 0x20 || code === 0x22) return null;
      if (code > 0x7f) plainWide = true;
      units.push(code);
      at += 1;
      continue;
    }
    const kind = raw[at + 1];
    if (kind === "u") {
      const hex = raw.slice(at + 2, at + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
      const unit = parseInt(hex, 16);
      if (unit > 0x7f) escapedWide = true;
      units.push(unit);
      at += 6;
    } else if (kind in SIMPLE_ESCAPES) {
      units.push(SIMPLE_ESCAPES[kind]);
      at += 2;
    } else return null;
  }
  const count = units.length;
  let head = 0;
  while (head < count && head < next.length && units[head] === next.charCodeAt(head)) head++;
  if (head === count && head === next.length) return null;
  let tail = 0;
  while (tail < count - head && tail < next.length - head && units[count - 1 - tail] === next.charCodeAt(next.length - 1 - tail)) tail++;
  if (head > 0 && highHalf(units[head - 1])) head--;
  if (tail > 0 && lowHalf(units[count - tail])) tail--;
  const wide = escapedWide && !plainWide ? true : plainWide ? false : ascii;
  return {
    start: head < count ? starts[head] : close,
    end: tail > 0 ? starts[count - tail] : close,
    text: spellJson(next.slice(head, next.length - tail), wide),
  };
}

/** String literal `raw` (its quotes in) made to read as `next` by stringEdit's least change; null when it reads so already or is no literal. */
export function respelt(raw, next, options) {
  const edit = stringEdit(raw, next, options);
  return edit ? raw.slice(0, edit.start) + edit.text + raw.slice(edit.end) : null;
}

/** Scalar value `node` as JSON writes it (a string quoted, `ascii` as quoteJson's), or null for an object or array. */
export function scalarText(node, { ascii = false } = {}) {
  switch (node?.[0]) {
    case "s": return quoteJson(node[1], { ascii });
    case "n": return node[1];
    case "b": return node[1] ? "true" : "false";
    case "z": return "null";
    default: return null;
  }
}

/** The words scalar value `node` is edited as: a string's own, a number's text, true, false, null. */
export const editWords = (node) => (node?.[0] === "s" ? node[1] : node?.[0] === "n" ? node[1] : node?.[0] === "b" ? String(node[1]) : "null");

/**
 * The keys on the way to `path` in `node` (what an edit names besides the places, so that a line whose keys moved is not
 * written at the old place): each object's entry as [its key, how many entries of that key come before it], each array's
 * item as its place; null where the path leads nowhere.
 */
export function keysAt(node, path) {
  const keys = [];
  let here = node;
  for (const step of path ?? []) {
    if (here?.[0] === "o" && here[1][step]) {
      const key = here[1][step][0];
      keys.push([key, here[1].slice(0, step).filter(([own]) => own === key).length]);
      here = here[1][step][1];
    } else if (here?.[0] === "a" && here[1][step] !== undefined) {
      keys.push(step);
      here = here[1][step];
    } else return null;
  }
  return keys;
}

/** The value of `node` at `path` (each step an object's entry by its place, or an array's item), or null. */
export function nodeAt(node, path) {
  let here = node;
  for (const step of path ?? []) {
    if (here?.[0] === "o") here = here[1][step]?.[1];
    else if (here?.[0] === "a") here = here[1][step];
    else return null;
    if (here === undefined) return null;
  }
  return here ?? null;
}

/** The span of the value at `path` in `spans` (parseJson's), or null; `entry`: the object entry's span itself ({ key, value }). */
export function spanAt(spans, path, { entry = false } = {}) {
  let here = spans;
  let last = null;
  for (const step of path ?? []) {
    if (here?.entries) {
      last = here.entries[step] ?? null;
      here = last?.value ?? null;
    } else if (here?.items) {
      last = null;
      here = here.items[step] ?? null;
    } else return null;
    if (!here) return null;
  }
  return entry ? last : here;
}
