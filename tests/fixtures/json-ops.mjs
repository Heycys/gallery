import { jsonOpUnits, applyJsonOp, sameNode } from "../../src/shared/json-edits.mjs";
import { keysAt, parseJson, quoteJson, spanAt } from "../../src/shared/json-tree.mjs";
import { withUnits } from "../../src/shared/text-units.mjs";

// Random JSON files and random edits of their trees (MF-7, docs/testing.md "JSON edits"): what tests/unit/json-edits.mjs and the
// probe tests/probes/json-edit-fuzz.mjs make, and the one check both hold every edit to (checkEdit). Seeded (rngOf of
// tests/fixtures/formats/generate.mjs), so a failure is made again by its seed.

const pickOf = (random) => (list) => list[Math.floor(random() * list.length)];

// Words of every awkward kind: quotes, backslashes, controls, what is past ASCII, past the BMP, U+2028, a lone surrogate half.
const STRINGS = ["", "a", "gallery", "中文", "😀", 'say "hi"', "back\\slash", "tab\there", "line\nbreak", " sep", "x\u0000y", "\ud800", "mixed 文字 😀 \"q\"", "/path/x", " spaced "];
const NUMBERS = ["0", "-0", "1", "-1", "3.14", "1.50", "1e5", "1E+2", "-2.5e-3", "12345678901234567890", "-9007199254740993", "0.1000000000000000055511151231257827", "1e400", "5e-324"];
const KEYS = ["a", "b", "name", "id", "键", "😀", "a b", 'q"k', "back\\k", "", "x\ny", "é", "list", "nested"];

/** A random scalar or empty container node of json-tree.mjs's shape. */
export function randomLeaf(random) {
  const pick = pickOf(random);
  const roll = random();
  if (roll < 0.35) return ["s", pick(STRINGS)];
  if (roll < 0.6) return ["n", pick(NUMBERS)];
  if (roll < 0.72) return ["b", random() < 0.5];
  if (roll < 0.82) return ["z"];
  return random() < 0.5 ? ["o", []] : ["a", []];
}

/** A random tree: objects and arrays down to `depth`, keys sometimes written twice. */
export function randomTree(random, depth = 3) {
  const roll = random();
  if (depth <= 0 || roll < 0.3) return randomLeaf(random);
  const count = Math.floor(random() * 5);
  if (roll < 0.65) {
    const entries = [];
    for (let at = 0; at < count; at++) {
      const key = random() < 0.12 && entries.length ? entries[Math.floor(random() * entries.length)][0] : pickOf(random)(KEYS.filter(Boolean));
      entries.push([key, randomTree(random, depth - 1)]);
    }
    return ["o", entries];
  }
  return ["a", Array.from({ length: count }, () => randomTree(random, depth - 1))];
}

/**
 * Tree `tree` written as a file might write it, in a style picked at random: a line an entry (2 or 4 spaces, a tab) or on
 * one line (with or without spaces after its commas and colons), escapes of what is not ASCII or none, LF or CRLF, a
 * final line ending or none, a byte-order mark now and then. Returns the text.
 */
export function randomText(random, tree) {
  const pick = pickOf(random);
  const pretty = random() < 0.6;
  const unit = pick(["  ", "    ", "\t"]);
  const eol = random() < 0.3 ? "\r\n" : "\n";
  const colon = pretty || random() < 0.5 ? ": " : ":";
  const comma = random() < 0.5 ? ", " : ",";
  const ascii = random() < 0.2;
  const quote = (words) => quoteJson(words, { ascii });
  const write = (node, indent) => {
    switch (node[0]) {
      case "s": return quote(node[1]);
      case "n": return node[1];
      case "b": return String(node[1]);
      case "z": return "null";
    }
    const [open, close] = node[0] === "o" ? ["{", "}"] : ["[", "]"];
    if (!node[1].length) return open + close;
    const inner = indent + unit;
    const kids = node[0] === "o" ? node[1].map(([key, value]) => `${quote(key)}${colon}${write(value, inner)}`) : node[1].map((kid) => write(kid, inner));
    return pretty ? `${open}${eol}${inner}${kids.join(`,${eol}${inner}`)}${eol}${indent}${close}` : `${open}${kids.join(comma)}${close}`;
  };
  return `${random() < 0.1 ? "﻿" : ""}${write(tree, "")}${random() < 0.7 ? eol : ""}`;
}

// Every place of `tree`: [{ path, node, holder (the node holding it, null for the root), object (whether that is an object) }].
function placesOf(tree) {
  const places = [{ path: [], node: tree, holder: null, object: false }];
  const walk = (node, path) => {
    if (node[0] !== "o" && node[0] !== "a") return;
    node[1].forEach((kid, at) => {
      const value = node[0] === "o" ? kid[1] : kid;
      places.push({ path: [...path, at], node: value, holder: node, object: node[0] === "o" });
      walk(value, [...path, at]);
    });
  };
  walk(tree, []);
  return places;
}

/**
 * A random operation (shared/json-edits.mjs) on tree `tree`: a value replaced (its type changed or not), a key renamed, an
 * entry or item added (at a place or the end), one deleted (a value, a key, a delete holding the value it saw, `was`); now and
 * then one to be refused (a key the object has, an empty key, keys or a value that are not the tree's: someone else wrote it, a
 * place past the end). null when the tree has no place for one.
 */
export function randomOp(random, tree) {
  const pick = pickOf(random);
  const places = placesOf(tree);
  const holders = places.filter(({ node }) => node[0] === "o" || node[0] === "a");
  const roll = random();
  let op = null;
  if (roll < 0.3) {
    const leaves = places.filter(({ node }) => node[0] !== "o" && node[0] !== "a" ? true : node[1].length === 0);
    if (!leaves.length) return null;
    const { path, node } = pick(leaves);
    op = { kind: "value", path, keys: keysAt(tree, path), was: node, node: randomLeaf(random) };
  } else if (roll < 0.5) {
    const entries = places.filter(({ object }) => object);
    if (!entries.length) return null;
    const { path, holder, node } = pick(entries);
    const words = random() < 0.15 ? holder[1][Math.floor(random() * holder[1].length)][0] : pick(KEYS);
    op = { kind: "key", path, keys: keysAt(tree, path), was: node, words };
  } else if (roll < 0.8) {
    if (!holders.length) return null;
    const { path, node } = pick(holders);
    const at = random() < 0.4 ? undefined : Math.floor(random() * (node[1].length + 1));
    const value = random() < 0.3 ? randomTree(random, 2) : randomLeaf(random);
    op = node[0] === "o" ? { kind: "add", path, keys: keysAt(tree, path), key: random() < 0.15 && node[1].length ? pick(node[1])[0] : pick(KEYS), node: value, ...(at === undefined ? {} : { at }) } : { kind: "add", path, keys: keysAt(tree, path), node: value, ...(at === undefined ? {} : { at }) };
  } else {
    const kids = places.filter(({ path }) => path.length);
    if (!kids.length) return null;
    const { path, node } = pick(kids);
    op = { kind: "delete", path, keys: keysAt(tree, path), was: node };
  }
  // Now and then a value the page saw that is not the file's (another program changed it since).
  if (random() < 0.04 && op.was) op = { ...op, was: sameNode(op.was, ["s", "?"]) ? ["z"] : ["s", "?"] };
  // Now and then keys that are not the tree's (another program wrote the file since the page saw it), or a place past the end.
  if (random() < 0.05 && op.keys.length) op = { ...op, keys: op.keys.map((step) => (Array.isArray(step) ? [`${step[0]}?`, step[1]] : step)) };
  else if (random() < 0.03 && op.kind === "add") op = { ...op, at: 10_000 };
  return op;
}

/**
 * Operation `op` on file text `text` checked: jsonOpUnits' units put in (withUnits, as the server writes them) read again as
 * exactly the tree applyJsonOp makes; refused for the reason applyJsonOp gives, never "check" (the units it made not reading
 * back) and never for a text that reads; the bytes before the first unit and after the last the file's own; what an add puts
 * in breaks its lines as the file does (no LF in a CRLF file, no CRLF in an LF one); a value's, a key's unit its span alone.
 * Returns { outcome: "written" | "same" | "refused", reason?, text (after), edits } or throws with what went wrong.
 */
export function checkEdit(text, op) {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const read = parseJson(body);
  const made = jsonOpUnits(text, op);
  const fail = (why) => {
    const error = new Error(`${why}\n  text ${JSON.stringify(text).slice(0, 600)}\n  op ${JSON.stringify(op).slice(0, 600)}\n  made ${JSON.stringify(made).slice(0, 600)}`);
    error.code = "JSON_EDIT";
    throw error;
  };
  if (!read.value) {
    if (made.refused !== "bad") fail("a text that does not read: not refused as bad");
    return { outcome: "refused", reason: "bad", text, edits: [] };
  }
  const done = applyJsonOp(read.value, op);
  if (made.refused) {
    if (made.refused === "check") fail("the units made do not read back as the tree (check)");
    if (done.refused !== made.refused) fail(`refused ${made.refused}, the tree's own answer ${done.refused ?? "none"}`);
    return { outcome: "refused", reason: made.refused, text, edits: [] };
  }
  if (done.refused) fail(`written, the tree's own answer ${done.refused}`);
  if (made.same) {
    if (!done.same) fail("said the same, the tree's own answer a change");
    return { outcome: "same", text, edits: [] };
  }
  const after = withUnits(text, made.edits);
  const again = parseJson(after.charCodeAt(0) === 0xfeff ? after.slice(1) : after);
  if (!again.value || !sameNode(again.value, done.tree)) fail("the file written does not read as the tree the edit makes");
  if ((text.charCodeAt(0) === 0xfeff) !== (after.charCodeAt(0) === 0xfeff)) fail("its byte-order mark lost or added");
  const first = made.edits[0];
  const last = made.edits.at(-1);
  const tail = text.length - last.end;
  if (after.slice(0, first.start) !== text.slice(0, first.start) || after.slice(after.length - tail) !== text.slice(text.length - tail)) fail("a byte outside the edit changed");
  const crlf = /\r\n/.test(text);
  const lf = /(?<!\r)\n/.test(text);
  for (const edit of made.edits) {
    if (crlf && !lf && /(?<!\r)\n/.test(edit.text)) fail("an LF put into a CRLF file");
    if (lf && !crlf && /\r/.test(edit.text)) fail("a CR put into an LF file");
  }
  if ((op.kind === "value" || op.kind === "key") && made.edits.length !== 1) fail("a value or a key edited by more than one unit");
  if (op.kind === "key") {
    // Within the key's quotes (its characters that change alone since Astra's review of 2026-12-12, Medium 2; its quotes and all
    // between before), never past them.
    const unit = made.edits[0];
    const shift = text.length - body.length;
    const key = spanAt(parseJson(body, { spans: true }).spans, op.path, { entry: true })?.key;
    if (!key || unit.start < key[0] + shift || unit.end > key[1] + shift) fail("a key's unit not within its quotes");
  }
  if (sameNode(done.tree, read.value)) fail("a change that changes nothing");
  return { outcome: "written", text: after, edits: made.edits };
}
