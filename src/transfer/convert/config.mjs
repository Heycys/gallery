import { Lexer, isAlias, isMap, isPair, isScalar, isSeq, parseAllDocuments, parseDocument } from "yaml";
import { said } from "../../shared/i18n/index.mjs";
import { DEPTH_MOST, compactOf, parseJson } from "../../shared/json-tree.mjs";

// The configuration group of 转换为 › (MF-18b, D22; docs/folders.md "Converting"): a
// JSON as a YAML and a YAML as a JSON. Pure (no file, no clock), run in the conversion worker (./index.mjs, ./documents.mjs
// convertInWorker); each gives { text, counts } (what it could not carry, [key, n] pairs of ./losses.mjs) or { unreadable } (a
// said() message: the source is no file of its format, so nothing is converted, no part of it dropped to go on).
//
//   A JSON as a YAML: block style, two spaces, one line break at the end. The JSON is read by shared/json-tree.mjs (a number
//     keeps its digits: 1.50, -0, 12345678901234567890 are written as they stand, which YAML 1.2 reads as the numbers they
//     are), a key written twice keeps the last value in the first one's place (counted). A string is written plain when no
//     reader of YAML 1.1 or 1.2 could take it for anything else (never when it starts with a digit, a sign, a dot or an
//     indicator, is yes, no, on, off, y, n, true, false, null, ~, has ": " or " #" in it, or an edge of white space), as a
//     literal block when it has line breaks and nothing a block would change, else in double quotes (JSON's escapes, and \u for
//     the characters YAML 1.1 reads as line ends). A key the same. Then it is read back (the `yaml` package, by YAML 1.2 and
//     again by 1.1 for the strings) and compared with what was meant: a place that differs is counted, after trying again with
//     every string and key quoted.
//   A YAML as a JSON: two spaces, one line break at the end. Read by the `yaml` package (its merge keys on: `<<` over an alias, a
//     map or a sequence of them merges as the YAML most files are written for reads it, any other `<<` is a key as 1.2 reads it; a `%YAML 1.1` file is read by 1.1's schema), read as its document nodes
//     (never toJS(): a number's own text is kept where JSON reads it as written, else its exact value's, an integer read as a
//     BigInt and a float's words made JSON's: numberWords), and what JSON cannot hold is
//     counted: comments (read by the lexer), anchors and aliases (an alias is written as what it names), tags, more than one
//     document (written as an array of them), a key that is no string (written as its words: 1, true, null; one that is a
//     collection as its JSON), a value JSON has no word for (.inf, .nan: null; a date, binary: its words). A syntax error, a key
//     written twice, an alias of no anchor, nesting past what JSON here reads (DEPTH_MOST) or an expansion
//     past NODES_MOST nodes (an alias bomb) is unreadable. What was written is read back as JSON and compared with the tree.

const lineAt = (text, at) => 1 + (text.slice(0, at).match(/\r\n|\r|\n/g) ?? []).length;
const unreadable = (message) => ({ unreadable: message, text: "", counts: [] });
const pairs = (counts) => [...counts].filter(([, n]) => n > 0);
const pad = (level) => "  ".repeat(level);
const plus = (counts, key, n = 1) => counts.set(key, (counts.get(key) ?? 0) + n);

// ---------- a JSON as a YAML ----------

// What YAML 1.1 and 1.2 read as something else than a string (words a string must be quoted for).
const RESERVED = /^(?:y|n|yes|no|on|off|true|false|null|~|=|<<)$/i;
// The characters a plain or literal scalar does not hold: controls, DEL and C1, YAML 1.1's line ends, the byte-order mark, a lone surrogate.
const LINE_ENDS = String.fromCharCode(0x2028, 0x2029, 0xfeff); // by their codes: a tool may turn escapes written out into the characters
const ODD = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${LINE_ENDS}\\p{Cs}]`, "u");
const ESCAPED = new RegExp(`[\\u007f-\\u009f${LINE_ENDS}]`, "g");

/** Whether string `text` is written plain (a value, a key) and read as the same string by YAML 1.1 and 1.2 (above). */
export function plainSafe(text) {
  return text !== "" && !RESERVED.test(text) && !ODD.test(text)
    && !/^[\s\-?:,[\]{}#&*!|>'"%@`~+.\d]/.test(text) && !/^[eE][-+]?[\d_]/.test(text) && !/\s$/.test(text) && !/: |:$| #/.test(text);
}
/** `text` in double quotes as YAML reads them (JSON's escapes; \u for what JSON leaves as it is and YAML 1.1 reads as a line end or a control). */
export const doubleQuoted = (text) => JSON.stringify(text).replace(ESCAPED, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

// A string with line breaks as a literal block (`|` keeps its one line break at the end, `|-` has none), its content lines;
// null for one a block would not hold as it is (a tab, a return, a line of white space alone or ending in it, a first line empty
// or starting in white space, two line breaks at its end, a character plain scalars do not hold).
function literalOf(text) {
  if (!text.includes("\n") || /[\t\r]/.test(text) || ODD.test(text.replaceAll("\n", ""))) return null;
  const strip = !text.endsWith("\n");
  const body = strip ? text : text.slice(0, -1);
  const lines = body.split("\n");
  if (body.endsWith("\n") || lines[0] === "" || /^\s/.test(lines[0]) || lines.some((line) => /\s$/.test(line))) return null;
  return { header: strip ? "|-" : "|", lines };
}

const nonempty = (node) => (node[0] === "o" || node[0] === "a") && node[1].length > 0;
const keyText = (key, quoted) => (!quoted && plainSafe(key) ? key : doubleQuoted(key));

// A scalar (or an empty collection) as { text } on its line, or { header, body } as a literal block whose content stands at `level`.
function scalarOf(node, level, quoted) {
  switch (node[0]) {
    case "n":
      return { text: node[1] };
    case "b":
      return { text: node[1] ? "true" : "false" };
    case "z":
      return { text: "null" };
    case "o":
      return { text: "{}" };
    case "a":
      return { text: "[]" };
    default: {
      if (!quoted) {
        if (plainSafe(node[1])) return { text: node[1] };
        const literal = level > 0 ? literalOf(node[1]) : null;
        if (literal) return { header: literal.header, body: literal.lines.map((line) => (line ? `${pad(level)}${line}` : "")) };
      }
      return { text: doubleQuoted(node[1]) };
    }
  }
}

// Collection `node` (not empty) as lines of block YAML at `level`, its first line led by `lead` (an item of a sequence: its "- ").
function block(node, level, out, quoted, lead = null) {
  let first = lead;
  const indent = () => {
    const text = first ?? pad(level);
    first = null;
    return text;
  };
  if (node[0] === "o") {
    for (const [key, value] of node[1]) {
      const head = `${indent()}${keyText(key, quoted)}:`;
      if (nonempty(value)) {
        out.push(head);
        block(value, level + 1, out, quoted);
      } else {
        const one = scalarOf(value, level + 1, quoted);
        if (one.header) {
          out.push(`${head} ${one.header}`);
          for (const line of one.body) out.push(line);
        } else out.push(`${head} ${one.text}`);
      }
    }
    return;
  }
  for (const item of node[1]) {
    const dash = indent();
    if (nonempty(item)) block(item, level + 1, out, quoted, `${dash}- `);
    else {
      const one = scalarOf(item, level + 1, quoted);
      if (one.header) {
        out.push(`${dash}- ${one.header}`);
        for (const line of one.body) out.push(line);
      } else out.push(`${dash}- ${one.text}`);
    }
  }
}

/** JSON tree `tree` (shared/json-tree.mjs, keys each once) as YAML text; `quoted`: every string and key in double quotes. */
export function yamlOf(tree, quoted = false) {
  const out = [];
  if (nonempty(tree)) block(tree, 0, out, quoted);
  else out.push(scalarOf(tree, 0, quoted).text);
  return `${out.join("\n")}\n`;
}

// Tree `node` with the keys written twice each once: the last value, in the place of the first (JSON.parse's rule); counted.
function once(node, counts) {
  if (node[0] === "a") return ["a", node[1].map((each) => once(each, counts))];
  if (node[0] !== "o") return node;
  const entries = new Map();
  for (const [key, value] of node[1]) {
    if (entries.has(key)) plus(counts, "dup-keys");
    entries.set(key, once(value, counts));
  }
  return ["o", [...entries]];
}

// How many places of tree `node` the YAML node `y` is not (a place: a scalar, or a collection of another kind or length).
// `strict`: numbers, booleans and null too (YAML 1.2's schema); else only the structure, the keys and the strings (1.1's, where
// `yes` is true and a number may be a string: what a string must be quoted against).
function compare(node, y, strict) {
  if (y == null || isAlias(y) || y.anchor || y.tag) return 1;
  switch (node[0]) {
    case "o": {
      if (!isMap(y) || y.items.length !== node[1].length) return 1;
      let bad = 0;
      node[1].forEach(([key, value], at) => {
        const pair = y.items[at];
        if (!isScalar(pair.key) || pair.key.tag || pair.key.anchor || pair.key.value !== key) bad++;
        bad += compare(value, pair.value, strict);
      });
      return bad;
    }
    case "a": {
      if (!isSeq(y) || y.items.length !== node[1].length) return 1;
      return node[1].reduce((bad, each, at) => bad + compare(each, y.items[at], strict), 0);
    }
    case "s":
      return isScalar(y) && y.value === node[1] ? 0 : 1;
    case "n":
      return isScalar(y) && (!strict || ((typeof y.value === "number" || typeof y.value === "bigint") && y.source === node[1])) ? 0 : 1;
    case "b":
      return isScalar(y) && (!strict || (y.value === node[1] && (y.source === "true" || y.source === "false"))) ? 0 : 1;
    default:
      return isScalar(y) && (!strict || (y.value === null && y.source === "null")) ? 0 : 1;
  }
}

// How many places of `tree` the YAML text `text` does not read as (compare), by 1.2 and by 1.1; a text the package cannot read: 1.
export function rereadYaml(tree, text) {
  try {
    const now = parseDocument(text, { uniqueKeys: false });
    if (now.errors.length) return 1;
    const bad = compare(tree, now.contents, true);
    if (bad) return bad;
    const old = parseDocument(text, { uniqueKeys: false, version: "1.1" });
    return old.errors.length ? 1 : compare(tree, old.contents, false);
  } catch {
    return 1;
  }
}

/** A JSON `text` as a YAML: { text, counts } or { unreadable }. */
export function jsonToYaml(text) {
  const read = parseJson(text);
  if (read.error) return unreadable(read.error.reason === "deep" ? said("嵌套超过 {0} 层，没有转换", DEPTH_MOST) : said("这个 JSON 有语法错误（第 {0} 行），没有转换", lineAt(text, read.error.at)));
  const counts = new Map();
  const tree = once(read.value, counts);
  let out = yamlOf(tree);
  let bad = rereadYaml(tree, out);
  if (bad) {
    const every = yamlOf(tree, true);
    const worse = rereadYaml(tree, every);
    if (worse < bad) {
      out = every;
      bad = worse;
    }
  }
  plus(counts, "reread", bad);
  return { text: out, counts: pairs(counts) };
}

// ---------- a YAML as a JSON ----------

/** An alias expansion (an alias bomb) is stopped past this many nodes. */
export const NODES_MOST = 3_000_000;
const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
// A float's words as YAML 1.2's core schema and 1.1's write them (a sign, digits with 1.1's underscores, a dot, an exponent),
// and 1.1's base 60 one (190:20:30.15).
const FLOAT_WORDS = /^([-+]?)([0-9_]*)(?:\.([0-9_]*))?([eE][-+]?[0-9]+)?$/;
const BASE_60 = /^([-+]?)([0-9][0-9_]*(?::[0-5]?[0-9])+)\.([0-9_]*)$/;

/**
 * A number node's words in JSON, the very number its YAML writes (S3-10 of the 2026-12-13 cross-check: 0x20000000000001 was
 * written as the nearest double, 9007199254740992, and nothing counted, so the YAML went to the bin with no question): its
 * own text where JSON reads it as written (1.50, -0, 12345678901234567890); an integer's value, read as a BigInt (the parse's
 * intAsBigInt: hex, octal, a sign +, leading zeros, 1.1's underscores, binary and base 60); a float's text made JSON's by its
 * words alone (a + dropped, underscores out, a 0 beside a lone dot, leading zeros off: +.5 is 0.5, 1. is 1.0; 1.1's base 60
 * summed as integers in front of its fraction). Null where there are none (no form the package reads today): the caller
 * writes the value and counts it.
 */
export function numberWords(node) {
  const source = String(node.source ?? "");
  if (JSON_NUMBER.test(source)) return source;
  const value = node.value;
  if (typeof value === "bigint") return String(value);
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const sixty = BASE_60.exec(source);
  if (sixty) {
    const whole = sixty[2].replace(/_/g, "").split(":").reduce((sum, part) => sum * 60n + BigInt(part), 0n);
    return `${sixty[1] === "-" ? "-" : ""}${whole}.${sixty[3].replace(/_/g, "") || "0"}`;
  }
  const words = FLOAT_WORDS.exec(source);
  if (!words || !/[0-9]/.test(`${words[2]}${words[3] ?? ""}`)) return null;
  const whole = words[2].replace(/_/g, "").replace(/^0+(?=[0-9])/, "") || "0";
  const fraction = words[3] === undefined ? "" : `.${words[3].replace(/_/g, "") || "0"}`;
  const text = `${words[1] === "-" ? "-" : ""}${whole}${fraction}${words[4] ?? ""}`;
  return JSON_NUMBER.test(text) ? text : null;
}
const isMergeKey = (key) => isScalar(key) && typeof key.value === "symbol" && key.value.description === "<<";

class Unreadable extends Error {
  constructor(message) {
    super(message.message);
    this.said = message;
  }
}

// A scalar node as a tree; a number with no exact words (numberWords) written as its value and counted in `ctx.inexact`.
function scalarTree(node, ctx) {
  const value = node.value;
  switch (typeof value) {
    case "string":
      return ["s", value];
    case "boolean":
      return ["b", value];
    case "number":
    case "bigint": {
      if (typeof value === "number" && !Number.isFinite(value)) return ["z"];
      const words = numberWords(node);
      if (words !== null) return ["n", words];
      ctx.inexact++;
      return ["n", String(value)];
    }
    case "symbol":
      return ["s", "<<"];
    default:
      if (value === null || value === undefined) return ["z"];
      if (value instanceof Uint8Array) return ["s", Buffer.from(value).toString("base64")];
      return ["s", String(node.source ?? value)];
  }
}

// A key node as its words.
function keyOf(node, ctx, depth) {
  if (isScalar(node)) {
    const value = node.value;
    if (typeof value === "string") return value;
    if (value === null || value === undefined) return "null";
    if (typeof value === "symbol") return "<<";
    if (typeof value === "number" || typeof value === "bigint") return numberWords(node) ?? String(node.source ?? value); // .inf: its words
    if (typeof value === "boolean") return String(value);
    return String(node.source ?? value);
  }
  return compactOf(treeOf(node, ctx, depth + 1));
}

// The maps a merge key's value names (an alias of one, one written there, a sequence of them), in order; null when it names no
// map (or none at all): then `<<` is an ordinary key, as YAML 1.2 reads it, and nothing is refused.
function mergeSources(value, ctx) {
  const each = isSeq(value) ? value.items : [value];
  if (!each.length) return null;
  const targets = each.map((item) => (isAlias(item) ? ctx.named(item) : item));
  return targets.every(isMap) ? targets : null;
}

// Node `node` (and what an alias in it names, written out) as a JSON tree.
function treeOf(node, ctx, depth) {
  if (depth > DEPTH_MOST) throw new Unreadable(said("嵌套超过 {0} 层，没有转换", DEPTH_MOST));
  if (++ctx.nodes > NODES_MOST) throw new Unreadable(said("别名展开以后太大，没有转换"));
  if (node == null) return ["z"];
  if (isAlias(node)) return treeOf(ctx.named(node), ctx, depth + 1);
  if (node.anchor) ctx.anchors.set(node.anchor, node);
  if (isScalar(node)) return scalarTree(node, ctx);
  if (isSeq(node)) return ["a", node.items.map((item) => (isPair(item) ? ["o", [[keyOf(item.key, ctx, depth + 1), treeOf(item.value, ctx, depth + 1)]]] : treeOf(item, ctx, depth + 1)))];
  if (!isMap(node)) return ["z"];
  const entries = new Map();
  const taken = new Set(); // the keys a merge put there: one written after it is an override, not a key twice
  for (const pair of node.items) {
    const sources = isMergeKey(pair.key) ? mergeSources(pair.value, ctx) : null;
    if (sources) {
      for (const target of sources) {
        for (const [key, value] of treeOf(target, ctx, depth + 1)[1]) {
          if (entries.has(key)) continue;
          entries.set(key, value);
          taken.add(key);
        }
      }
      continue;
    }
    const key = keyOf(pair.key, ctx, depth + 1);
    if (entries.has(key) && !taken.has(key)) throw new Unreadable(said("有重复的键「{0}」，YAML 里的键不能重复，没有转换", key.length > 40 ? `${key.slice(0, 40)}…` : key));
    taken.delete(key);
    entries.set(key, treeOf(pair.value, ctx, depth + 1));
  }
  return ["o", [...entries]];
}

// What the document nodes hold JSON has no place for, counted once each (an alias is not followed here): anchors and aliases, tags,
// keys that are no strings, values JSON has no word for.
function survey(root, counts) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node == null) continue;
    if (isAlias(node)) {
      plus(counts, "yaml-anchors");
      continue;
    }
    if (node.anchor) plus(counts, "yaml-anchors");
    if (node.tag) plus(counts, "yaml-tags");
    if (isScalar(node)) {
      const value = node.value;
      if ((typeof value === "number" && !Number.isFinite(value)) || value instanceof Date || value instanceof Uint8Array) plus(counts, "yaml-values");
    } else if (isMap(node)) {
      for (const pair of node.items) {
        if (!isMergeKey(pair.key) && !(isScalar(pair.key) && typeof pair.key.value === "string")) plus(counts, "yaml-keys");
        stack.push(pair.key, pair.value);
      }
    } else if (isSeq(node)) {
      for (const item of node.items) {
        if (isPair(item)) stack.push(item.key, item.value);
        else stack.push(item);
      }
    }
  }
}

// A document with nothing in it (a lone `---`, nothing between two of them).
const empty = (doc) => doc.contents == null || (isScalar(doc.contents) && doc.contents.value === null && doc.contents.source === "" && !doc.contents.tag && !doc.contents.anchor);

// Tree `node` as JSON text, two spaces.
function pretty(node, level = 0) {
  switch (node[0]) {
    case "o":
      return node[1].length ? `{\n${node[1].map(([key, value]) => `${pad(level + 1)}${JSON.stringify(key)}: ${pretty(value, level + 1)}`).join(",\n")}\n${pad(level)}}` : "{}";
    case "a":
      return node[1].length ? `[\n${node[1].map((each) => `${pad(level + 1)}${pretty(each, level + 1)}`).join(",\n")}\n${pad(level)}]` : "[]";
    case "s":
      return JSON.stringify(node[1]);
    case "n":
      return node[1];
    case "b":
      return node[1] ? "true" : "false";
    default:
      return "null";
  }
}

// How many places of tree `a` tree `b` is not.
function differ(a, b) {
  if (!b || a[0] !== b[0]) return 1;
  if (a[0] === "o") {
    if (a[1].length !== b[1].length) return 1;
    return a[1].reduce((bad, [key, value], at) => bad + (b[1][at][0] === key ? differ(value, b[1][at][1]) : 1), 0);
  }
  if (a[0] === "a") return a[1].length !== b[1].length ? 1 : a[1].reduce((bad, each, at) => bad + differ(each, b[1][at]), 0);
  return a[1] === b[1] ? 0 : 1;
}

/** A YAML `text` as a JSON: { text, counts } or { unreadable }. */
export function yamlToJson(text) {
  let docs;
  try {
    // intAsBigInt: an integer's exact value whatever its size (numberWords); the YAML → JSON direction alone reads it so.
    docs = parseAllDocuments(text, { merge: true, uniqueKeys: false, intAsBigInt: true });
  } catch {
    return unreadable(said("这个 YAML 读不通，没有转换"));
  }
  const list = [...docs];
  const wrong = [...(docs.errors ?? []), ...list.flatMap((doc) => doc.errors)][0];
  if (wrong) return unreadable(said("这个 YAML 有语法错误（第 {0} 行），没有转换", lineAt(text, wrong.pos?.[0] ?? 0)));
  const kept = list.filter((doc) => !empty(doc));
  const counts = new Map();
  let comments = 0;
  let before = "";
  for (const lexeme of new Lexer().lex(text)) {
    if (lexeme.charCodeAt(0) === 0x23 && before !== "\u001f") comments++;
    before = lexeme;
  }
  plus(counts, "yaml-comments", comments);
  for (const doc of kept) survey(doc.contents, counts);
  if (kept.length > 1) plus(counts, "yaml-docs", kept.length);
  let tree;
  let inexact = 0; // numbers written as their value, no exact words for them (numberWords): counted as read back wrong
  try {
    const trees = kept.map((doc) => {
      const anchors = new Map();
      const ctx = { nodes: 0, inexact: 0, anchors, named: (alias) => {
        const target = anchors.get(alias.source);
        if (!target) throw new Unreadable(said("引用了没有定义的锚点「{0}」，没有转换", alias.source));
        return target;
      } };
      const one = treeOf(doc.contents, ctx, 0);
      inexact += ctx.inexact;
      return one;
    });
    tree = trees.length === 0 ? ["z"] : trees.length === 1 ? trees[0] : ["a", trees];
  } catch (error) {
    if (error instanceof Unreadable) return unreadable(error.said);
    if (error instanceof RangeError) return unreadable(said("嵌套超过 {0} 层，没有转换", DEPTH_MOST));
    throw error;
  }
  const out = `${pretty(tree)}\n`;
  plus(counts, "reread", inexact + differ(tree, parseJson(out).value));
  return { text: out, counts: pairs(counts) };
}
