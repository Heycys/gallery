import { DEPTH_MOST, asciiStyle, keysAt, nodeAt, parseJson, quoteJson, scalarText, spanAt, stringEdit } from "./json-tree.mjs";
import { withUnits } from "./text-units.mjs";

// A JSON file's tree edits (docs/folders.md "Plain text"): what the JSON
// page's tree asks (src/editor/page/text-view/json.mjs) and what the server writes of it (src/formats/json/plan.mjs, the
// DocumentService's commit()), the same pure code on both sides. An edit is one operation on the file's tree (shared/json-tree.mjs:
// ["o", [[key, value], …]], ["a", […]], ["s", …], ["n", text], ["b", bool], ["z"]), named by its place (`path`: each step an object's
// entry by its place or an array's item, as json-tree's nodeAt) and what the page saw on the way there (`keys`: keysAt's, each
// object's entry its key and how many of that key come before it, each array's item its place), so that a file whose keys moved
// is never written at the old place:
//   { kind: "value", path, keys, was, node }   the value at `path` (a scalar or an empty object or array: `was`, as the page saw
//                                              it) becomes `node` (a scalar, {} or []): a string, a number, true, false, null, its
//                                              type changed or not
//   { kind: "key", path, keys, was, words }    the key of the object's entry at `path` (its value `was`, as the page saw it)
//                                              becomes `words`
//   { kind: "add", path, keys, key?, node, at?, raw? } a value put into the object or array at `path`, at its place `at` (its
//                                              end when not given); an object's under `key`; `raw`: its JSON text as a file wrote
//                                              it (an undo of a delete: the bytes taken out, MF-7's recheck #0), written as it is
//   { kind: "delete", path, keys, was }        the entry or item at `path` (`was`, as the page saw it) taken out
// A value, a key or a delete holds the value the page saw where it edits (`was`: MF-7's review #0, #8), so that an edit put again
// where its keys lead now never changes or takes out a value the reader did not see there. A key's or a delete's `was` that holds
// something, and an add's `node` that holds something and comes with its `raw`, may come as its digest (`["#", "o" | "a", its
// JSON's length, hash]`: wasDigest, what the page sends, MF-7's recheck #0, #1: a whole subtree in each request made a megabyte
// of ones and zeros five megabytes, past the route's body), held as sameNode would hold the value (a number's text as written, a
// string's characters whatever its escapes) against a mistake, never against a request made to match it: what keeps an edit
// from changing what the reader did not see is the request's `base`, the hash of the whole text the page made it on, which the
// server holds to the file's (src/formats/json/plan.mjs; the page's `was` taken from that same text). An add's `raw` is read
// as one JSON value (nothing around it: no white space, no byte-order mark), nested no deeper than its place lets, the very
// value its `node` is.
// Refused (nothing written), each reason the page says in its words: "changed" (the keys on the way, or the value, are not what
// the page saw: someone else wrote the file), "duplicate-key" (the object has that key already), "empty-key" (a key of no
// characters), "path" (no object or array there, a place past its end), "value" (a value that holds something is not replaced:
// its entries are edited, or it is deleted), "node" (what is put in is no JSON value), "body" (an operation of no known shape),
// "bad" (the file does not read as JSON now: its text alone edits it).
//
// Written as units of the file's own text (shared/text-units.mjs: places of its strict text, a byte-order mark kept at 0): the
// value's, the key's characters replaced (a string's, a key's: those that change alone, every other spelt as it was, its escapes
// too: Astra's review of 2026-12-12, Medium 2), an entry put in or taken out with the separators the file writes, everything else
// byte for byte as it was (its indentation, its line endings, its keys' order, the escapes of the strings not edited). What is put in is
// written as the file writes: a string with what is not ASCII as \u escapes when the file spells it so (Python's json.dumps), an
// entry with the colon, the comma, the line breaks and the indentation its neighbours have; into an empty object of a file laid out
// a line an entry, on lines of its own, one indent deeper (the file's indent: two spaces, four, a tab). jsonOpUnits checks what it
// made: the text with the units put in, read again, must be the tree with the operation done, else no units ("check").

/** The kinds of a tree edit (above). */
export const JSON_EDIT_KINDS = Object.freeze(["value", "key", "add", "delete"]);
/** Why a tree edit is refused (above): what the page says. */
export const JSON_EDIT_REFUSALS = Object.freeze(["changed", "duplicate-key", "empty-key", "path", "value", "node", "body", "bad", "check"]);

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const isStep = (step) => Number.isInteger(step) && step >= 0;
const isScalar = (node) => node?.[0] === "s" || node?.[0] === "n" || node?.[0] === "b" || node?.[0] === "z";
/** Whether `node` is a scalar or an object or array with nothing in it: what a value edit replaces and puts. */
export const leafNode = (node) => isScalar(node) || ((node?.[0] === "o" || node?.[0] === "a") && Array.isArray(node[1]) && node[1].length === 0);

/** Whether `node` is a JSON value as json-tree.mjs writes one (its numbers' text JSON's, nested no deeper than DEPTH_MOST). */
export function validNode(node, depth = 0) {
  if (!Array.isArray(node) || depth > DEPTH_MOST) return false;
  switch (node[0]) {
    case "s": return node.length === 2 && typeof node[1] === "string";
    case "n": return node.length === 2 && typeof node[1] === "string" && NUMBER.test(node[1]);
    case "b": return node.length === 2 && typeof node[1] === "boolean";
    case "z": return node.length === 1;
    case "o": return node.length === 2 && Array.isArray(node[1]) && node[1].every((entry) => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string" && validNode(entry[1], depth + 1));
    case "a": return node.length === 2 && Array.isArray(node[1]) && node[1].every((item) => validNode(item, depth + 1));
    default: return false;
  }
}

/**
 * Whether two trees are the same value (a key written twice twice, the numbers' text as written): what their JSON would say,
 * compared node by node (no JSON of either made: a 20 MB tree's two were 80 ms and its memory twice over, the size tiers of
 * 2026-12-12), with an explicit stack (a tree nested to DEPTH_MOST never deep in the call stack). A node of no tree's shape (an
 * object, a number) compared by its JSON, as before.
 */
export function sameNode(a, b) {
  const stack = [a, b];
  while (stack.length) {
    const right = stack.pop();
    const left = stack.pop();
    if (left === right) continue;
    if (Array.isArray(left)) {
      if (!Array.isArray(right) || left.length !== right.length) return false;
      for (let at = 0; at < left.length; at++) stack.push(left[at], right[at]);
      continue;
    }
    if (Array.isArray(right) || typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
    if (JSON.stringify(left) !== JSON.stringify(right)) return false;
  }
  return true;
}

// The units of the last few tree edits worked out on a text whose hash was checked first (the text edit route's, on the bytes
// it read: src/server/folder-text.mjs), so that the plan under the file's lock, on the same bytes (its own check of the hash
// first), takes them rather than reading and checking the whole JSON again (the size tiers of 2026-12-12, Astra's medium of
// "重复工作"): by the hash and the edit, never across texts; the bytes changed meanwhile, another hash, worked out again.
const WORKED_MOST = 4;
const worked = new Map(); // "<hash>\n<edit's JSON>" -> edits
/** Units `edits` of tree edit `op` kept as worked out on the text whose hash is `hash` (checked by the caller). */
export function keepWorked(hash, op, edits) {
  if (typeof hash !== "string" || !Array.isArray(edits)) return;
  const key = `${hash}\n${JSON.stringify(op)}`;
  worked.delete(key);
  worked.set(key, edits);
  while (worked.size > WORKED_MOST) worked.delete(worked.keys().next().value);
}
/** The units kept of tree edit `op` on the text whose hash is `hash` (the caller has checked the text is of it), taken: or null. */
export function takeWorked(hash, op) {
  const key = `${hash}\n${JSON.stringify(op)}`;
  const edits = worked.get(key) ?? null;
  worked.delete(key);
  return edits;
}

// Two hashes (cyrb53's way, two seeds) of a string's UTF-16 code units, as 28 hex digits: the same in a page and in Node, at once
// (no Web Crypto: applyJsonOp is synchronous). A check against a mistake (a value that changed), never against a value made to
// match it (two such are found by design: MF-7's recheck #1); the request's base is what holds (above).
function digestOfText(text) {
  const lane = (seed) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let at = 0; at < text.length; at++) {
      const code = text.charCodeAt(at);
      h1 = Math.imul(h1 ^ code, 2654435761);
      h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  };
  return lane(0) + lane(0x9e3779b9);
}
const isDigest = (was) => Array.isArray(was) && was[0] === "#";
/**
 * What an edit's `was` is sent as (MF-7's recheck #1): a scalar or an empty object or array itself; one that holds something its
 * digest, ["#", its kind, the length of its JSON (sameNode's), the hash of that JSON]: sameNode's sameness, a few dozen bytes.
 */
export function wasDigest(node) {
  if (!Array.isArray(node) || (node[0] !== "o" && node[0] !== "a") || !Array.isArray(node[1]) || !node[1].length) return node;
  const text = JSON.stringify(node);
  return ["#", node[0], text.length, digestOfText(text)];
}
/**
 * Edit `op` as the page sends it: a key's or a delete's `was` that holds something its digest (wasDigest), an add's `node` its
 * digest when its `raw` comes with it (MF-7's recheck #0: an undo of a delete sends the bytes taken out, never their tree).
 */
export function wireOp(op) {
  if (op && (op.kind === "key" || op.kind === "delete")) return { ...op, was: wasDigest(op.was) };
  if (op?.kind === "add" && typeof op.raw === "string") return { ...op, node: wasDigest(op.node) };
  return op;
}
// Whether value `now` (the file's) is `was` (the page's: a value, or wasDigest's digest of one).
function holds(now, was) {
  if (isDigest(was)) {
    if (was.length !== 4 || (was[1] !== "o" && was[1] !== "a") || !Number.isInteger(was[2]) || typeof was[3] !== "string") return false;
    if (now?.[0] !== was[1]) return false;
    const text = JSON.stringify(now);
    return text.length === was[2] && digestOfText(text) === was[3];
  }
  return validNode(was) && sameNode(now, was);
}

// The value an add's `raw` is (MF-7's recheck #0): read as one JSON value with nothing around it, the very one `node` is (a tree,
// or wasDigest's digest of one); null (refused "node") when it is not.
function rawNode(raw, node) {
  if (typeof raw !== "string" || !raw || /^[\s\ufeff]|\s$/.test(raw)) return null;
  const read = parseJson(raw).value;
  return read && holds(read, node) ? read : null;
}

const keysHold = (tree, path, keys) => JSON.stringify(keysAt(tree, path)) === JSON.stringify(keys);

// The tree with the value at `path` made `make(it)`, the rest shared (each container on the way copied).
function replaced(node, path, make, at = 0) {
  if (at === path.length) return make(node);
  const step = path[at];
  if (node[0] === "o") {
    const entries = node[1].slice();
    entries[step] = [entries[step][0], replaced(entries[step][1], path, make, at + 1)];
    return ["o", entries];
  }
  const items = node[1].slice();
  items[step] = replaced(items[step], path, make, at + 1);
  return ["a", items];
}

/**
 * Operation `op` (above) done on tree `tree`: { tree } (the new tree, `tree` itself untouched), { same: true, tree } (nothing
 * changes: the value or the key it already has), or { refused } (a reason of JSON_EDIT_REFUSALS). Pure.
 */
export function applyJsonOp(tree, op) {
  if (!op || typeof op !== "object" || !JSON_EDIT_KINDS.includes(op.kind)) return { refused: "body" };
  const { path, keys } = op;
  if (!Array.isArray(path) || path.length > DEPTH_MOST || !path.every(isStep) || !Array.isArray(keys)) return { refused: "body" };
  if (!keysHold(tree, path, keys)) return { refused: "changed" };
  if (op.kind === "value") {
    const now = nodeAt(tree, path) ?? (path.length ? null : tree);
    if (!validNode(op.was) || !sameNode(now, op.was)) return { refused: "changed" };
    if (!leafNode(now)) return { refused: "value" };
    if (!validNode(op.node) || !leafNode(op.node)) return { refused: "node" };
    if (sameNode(now, op.node)) return { same: true, tree };
    return { tree: replaced(tree, path, () => op.node) };
  }
  if (op.kind === "add") {
    const holder = path.length ? nodeAt(tree, path) : tree;
    if (holder?.[0] !== "o" && holder?.[0] !== "a") return { refused: "path" };
    const at = op.at === undefined ? holder[1].length : op.at;
    if (!Number.isInteger(at) || at < 0 || at > holder[1].length) return { refused: "path" };
    const node = op.raw === undefined ? op.node : rawNode(op.raw, op.node);
    if (!validNode(node, path.length + 1)) return { refused: "node" };
    if (holder[0] === "o") {
      if (typeof op.key !== "string") return { refused: "body" };
      if (op.key === "") return { refused: "empty-key" };
      if (holder[1].some(([key]) => key === op.key)) return { refused: "duplicate-key" };
      return { tree: replaced(tree, path, (it) => ["o", [...it[1].slice(0, at), [op.key, node], ...it[1].slice(at)]]) };
    }
    if (op.key !== undefined) return { refused: "body" };
    return { tree: replaced(tree, path, (it) => ["a", [...it[1].slice(0, at), node, ...it[1].slice(at)]]) };
  }
  // A key renamed, an entry taken out: of the object or array holding the place `path` names.
  if (!path.length) return { refused: "path" };
  const outer = path.slice(0, -1);
  const step = path.at(-1);
  const holder = outer.length ? nodeAt(tree, outer) : tree;
  if ((holder?.[0] !== "o" && holder?.[0] !== "a") || step >= holder[1].length) return { refused: "path" };
  const now = holder[0] === "o" ? holder[1][step][1] : holder[1][step];
  if (!holds(now, op.was)) return { refused: "changed" };
  if (op.kind === "delete") return { tree: replaced(tree, outer, (node) => [node[0], [...node[1].slice(0, step), ...node[1].slice(step + 1)]]) };
  if (holder[0] !== "o") return { refused: "path" };
  if (typeof op.words !== "string") return { refused: "body" };
  if (op.words === "") return { refused: "empty-key" };
  if (holder[1][step][0] === op.words) return { same: true, tree };
  if (holder[1].some(([key], at) => at !== step && key === op.words)) return { refused: "duplicate-key" };
  return { tree: replaced(tree, outer, (node) => ["o", node[1].map((entry, at) => (at === step ? [op.words, entry[1]] : entry))]) };
}

/**
 * Edit `op`, made on tree `before`, where its keys lead in tree `now` (the JSON page's 再写一次): each object's entry by its key and
 * occurrence (an object holding that key more than once only when it is the same in both), each array's item only when the array
 * is the same in both (MF-7's review #0, #8: an item put in or taken out before it never takes its place), an add's place in an
 * array too, its place in an object kept within it. Its `was` kept: a value changed since is not written over (applyJsonOp refuses
 * it). Null where it leads nowhere or its way changed. Pure.
 */
export function relocateJsonOp(op, before, now) {
  const path = [];
  let a = before;
  let b = now;
  const twice = (node, key) => {
    let seen = 0;
    for (const [own] of node[1]) if (own === key && ++seen > 1) return true;
    return false;
  };
  for (let depth = 0; depth < (op?.keys?.length ?? 0); depth++) {
    const step = op.keys[depth];
    if (Array.isArray(step)) {
      if (a?.[0] !== "o" || b?.[0] !== "o") return null;
      const [key, nth] = step;
      if ((twice(a, key) || twice(b, key)) && !sameNode(a, b)) return null;
      let seen = 0;
      const found = b[1].findIndex(([own]) => own === key && seen++ === nth);
      if (found < 0) return null;
      path.push(found);
      a = a[1][op.path[depth]]?.[1];
      b = b[1][found][1];
    } else {
      if (a?.[0] !== "a" || b?.[0] !== "a" || step >= b[1].length || !sameNode(a, b)) return null;
      path.push(step);
      a = a[1][step];
      b = b[1][step];
    }
  }
  const next = { ...op, path, keys: keysAt(now, path) };
  if (op.kind === "add" && op.at !== undefined) {
    if (b?.[0] === "a") {
      if (!sameNode(a, b)) return null;
    } else if (b?.[0] === "o") next.at = Math.min(op.at, b[1].length);
    else return null;
  }
  return next;
}

/**
 * 再写一次's plan (the JSON page's: MF-7's review #0, #8, #9, its recheck #0): edits `entries` ([{ op, before, after }], each made
 * on text `before`, the one the edit before it left) put into text `text` (the file's now) in order, each where its keys lead
 * (relocateJsonOp, held to its `was`). Once one cannot be put (its way changed, its value changed since, refused), it and every
 * one after it are missed: those were made on a text that holds it (a key it put in or renamed, an item or an array it made),
 * and put where their keys lead in a file without it they may land on what another program wrote there of that name and value
 * (a placeholder: null, [], "") and take it out or change it. { text, tree (of that text; null when it does not read), planned
 * ([{ entry, op }]: the edit where it goes now), missed (how many) }. Pure.
 */
export function planAgain(entries, text) {
  const bodyOf = (words) => (words.charCodeAt(0) === 0xfeff ? words.slice(1) : words);
  let now = parseJson(bodyOf(text)).value;
  const planned = [];
  if (!now) return { text, tree: null, planned, missed: entries.length };
  let lastAfter = null;
  let lastTree = null;
  for (let at = 0; at < entries.length; at++) {
    const entry = entries[at];
    const before = entry.before === lastAfter && lastTree ? lastTree : parseJson(bodyOf(entry.before)).value;
    lastAfter = entry.after;
    lastTree = (before && applyJsonOp(before, entry.op).tree) || null;
    const next = before ? relocateJsonOp(entry.op, before, now) : null;
    const made = next ? jsonOpUnits(text, next) : null;
    if (!made || made.refused) return { text, tree: now, planned, missed: entries.length - at };
    if (made.same) continue;
    text = withUnits(text, made.edits);
    now = made.tree;
    planned.push({ entry, op: next });
  }
  return { text, tree: now, planned, missed: 0 };
}

/**
 * The edit that takes edit `op` back, on tree `after` (the one it left): a value its `was` again, a key its name, an entry put in
 * taken out, one taken out put in again at its place (the JSON page's Ctrl+Z where its text is read only: MF-7's review #2, #12),
 * with its bytes as text `text` (the one `op` was made on) wrote them when given (`raw`: MF-7's recheck #0, never its tree, which
 * may be five times as long, sent; put back where it was, the file byte for byte as it was). Pure.
 */
export function invertJsonOp(op, after, { text = null } = {}) {
  if (op.kind === "value") return { kind: "value", path: op.path, keys: keysAt(after, op.path), was: op.node, node: op.was };
  if (op.kind === "key") return { kind: "key", path: op.path, keys: keysAt(after, op.path), was: op.was, words: op.keys.at(-1)?.[0] };
  if (op.kind === "add") {
    const holder = op.path.length ? nodeAt(after, op.path) : after;
    const path = [...op.path, op.at ?? holder[1].length - 1];
    return { kind: "delete", path, keys: keysAt(after, path), was: op.node };
  }
  const holderPath = op.path.slice(0, -1);
  const back = { kind: "add", path: holderPath, keys: keysAt(after, holderPath), node: op.was, at: op.path.at(-1) };
  const last = op.keys.at(-1);
  if (Array.isArray(last)) back.key = last[0];
  const raw = text === null ? null : valueText(text, op.path);
  if (raw !== null) back.raw = raw;
  return back;
}

// ---------- the file's way of writing ----------

const BREAK = /\r\n|\n|\r/;
const hasBreak = (text) => BREAK.test(text);
// The containers jsonStyle queues and looks at, at most.
const STYLE_LOOKS = 2000;
// The line ending a line break put in at place `at` is written with (MF-7's review #5; the text surface's rule, text-units.mjs
// breakFor): the ending of the line `at` stands on, else (the last line) of the line before it; null for a text of one line.
function endingAt(text, at) {
  let end = at;
  while (end < text.length && text[end] !== "\n" && text[end] !== "\r") end++;
  if (end < text.length) return text[end] === "\r" ? (text[end + 1] === "\n" ? "\r\n" : "\r") : "\n";
  let start = Math.min(at, text.length);
  while (start > 0 && text[start - 1] !== "\n" && text[start - 1] !== "\r") start--;
  if (start === 0) return null;
  return text[start - 1] === "\r" ? "\r" : text[start - 2] === "\r" ? "\r\n" : "\n";
}
// The white space a line starts with, of the line place `at` stands on.
function indentAt(text, at) {
  let start = at;
  while (start > 0 && text[start - 1] !== "\n" && text[start - 1] !== "\r") start--;
  let end = start;
  while (end < text.length && (text[end] === " " || text[end] === "\t")) end++;
  return text.slice(start, end);
}
// What follows the last line break of white space `white` (the indentation of the line it leads to).
const afterBreak = (white) => white.slice(Math.max(white.lastIndexOf("\n"), white.lastIndexOf("\r")) + 1);
// The places a container's entries or items stand at: [{ start, end }] (an entry from its key's quote to its value's end).
const kidsOf = (span) => (span.entries ? span.entries.map((entry) => ({ start: entry.key[0], end: entry.value.at[1] })) : (span.items ?? []).map((item) => ({ start: item.at[0], end: item.at[1] })));

/**
 * How text `text` (spans `spans`, parseJson's) writes JSON: { eol (its first line ending, "\n" for none), pretty (its objects
 * and arrays laid out a line an entry: the first with something in it on lines of its own; no such one at all, a file of {}
 * or a single value: yes), unit (its indent: the first such one's entries' indentation less its own line's; two spaces
 * otherwise), colon (its first entry's ": " or ":"), comma (what stands between two values on one line: its first such one's,
 * ", " or ","; else as the colon, its space or none; no colon either, none for a file on one line, a minifier's), ascii
 * (asciiStyle) }. Looked for among the first containers alone.
 */
export function jsonStyle(text, spans) {
  let pretty = null;
  let unit = null;
  let colon = null;
  let comma = null;
  const queue = spans ? [spans] : [];
  // Breadth first by a cursor (never Array.shift: a root of 600,000 small arrays moved at each step, MF-7's review #4), at most
  // STYLE_LOOKS containers queued and looked at.
  for (let head = 0; head < queue.length && (pretty === null || colon === null || comma === null); head++) {
    const span = queue[head];
    if (!span.entries && !span.items) continue;
    const kids = kidsOf(span);
    if (span.entries?.length && colon === null) colon = text.slice(span.entries[0].key[1], span.entries[0].value.at[0]);
    if (kids.length) {
      const lead = text.slice(span.at[0] + 1, kids[0].start);
      if (pretty === null) {
        pretty = hasBreak(lead);
        if (pretty) {
          const own = indentAt(text, span.at[0]);
          const inner = afterBreak(lead);
          unit = inner.startsWith(own) && inner.length > own.length ? inner.slice(own.length) : "  ";
        }
      }
      if (comma === null && kids.length > 1) {
        const between = text.slice(kids[0].end, kids[1].start);
        if (!hasBreak(between)) comma = between;
      }
    }
    for (const kid of span.entries ? span.entries.map((entry) => entry.value) : span.items ?? []) {
      if (queue.length >= STYLE_LOOKS) break;
      if (kid.entries || kid.items) queue.push(kid);
    }
  }
  // No comma to go by: the colon's space; no colon either, a file on one line written tight (a minifier's), else a space.
  comma ??= colon !== null ? (colon.endsWith(" ") ? ", " : ",") : pretty === false ? "," : ", ";
  return {
    eol: BREAK.exec(text)?.[0] ?? "\n",
    pretty: pretty ?? true,
    unit: unit ?? "  ",
    colon: colon ?? ": ",
    comma,
    ascii: asciiStyle(text),
  };
}

/**
 * Value `node` written as JSON in style `style` (jsonStyle's): a scalar as scalarText, an empty object or array as {} or [];
 * one that holds something a line an entry when `lines` (each at `indent` and one `style.unit` more), else on one line.
 */
export function writeNode(node, style, { lines = style.pretty, indent = "" } = {}) {
  const scalar = scalarText(node, { ascii: style.ascii });
  if (scalar !== null) return scalar;
  const [open, close] = node[0] === "o" ? ["{", "}"] : ["[", "]"];
  if (!node[1].length) return open + close;
  const inner = indent + style.unit;
  const write = (kid) => writeNode(kid, style, { lines, indent: inner });
  const kids = node[0] === "o" ? node[1].map(([key, value]) => `${quoteJson(key, { ascii: style.ascii })}${style.colon}${write(value)}`) : node[1].map(write);
  return lines ? `${open}${style.eol}${inner}${kids.join(`,${style.eol}${inner}`)}${style.eol}${indent}${close}` : `${open}${kids.join(style.comma)}${close}`;
}

// Whether the container of span `span` is laid out a line an entry (one with nothing in it: as the one holding it is, the
// file's own way for the root).
function linesOf(text, span, outer, style) {
  const kids = kidsOf(span);
  if (kids.length) return hasBreak(text.slice(span.at[0] + 1, kids[0].start));
  if (!outer) return style.pretty;
  const around = kidsOf(outer);
  return around.length ? hasBreak(text.slice(outer.at[0] + 1, around[0].start)) && style.pretty : style.pretty;
}

/**
 * The units of text `text` (a JSON file's strict text: a byte-order mark kept at 0) that do operation `op` (above): { edits
 * ([{ start, end, text }], in order), tree (the tree after it) }, { same: true, edits: [], tree } (nothing changes), or { refused }
 * (a reason of JSON_EDIT_REFUSALS: "bad" for a text that does not read as JSON, "check" when the text the units make does not
 * read as the tree the operation makes: never expected). Pure.
 */
export function jsonOpUnits(text, op) {
  const offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const body = offset ? text.slice(offset) : text;
  const read = parseJson(body, { spans: true });
  if (!read.value) return { refused: "bad" };
  const done = applyJsonOp(read.value, op);
  if (done.refused) return done;
  if (done.same) return { same: true, edits: [], tree: read.value };
  const made = unitsOf(body, read, op);
  if (made.refused) return made;
  const edits = made.map((edit) => ({ start: edit.start + offset, end: edit.end + offset, text: edit.text }));
  // What the units make, read again: the tree the operation makes, or nothing written.
  let after = "";
  let at = 0;
  for (const edit of made) {
    after += body.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  after += body.slice(at);
  const again = parseJson(after);
  if (!again.value || !sameNode(again.value, done.tree)) return { refused: "check" };
  return { edits, tree: done.tree };
}

// The units (of `body`, no byte-order mark) of operation `op`, which applyJsonOp has found to hold on read.value.
function unitsOf(body, read, op) {
  const style = jsonStyle(body, read.spans);
  const { path } = op;
  if (op.kind === "value") {
    // A scalar, {} or [] (applyJsonOp holds it to one): written on its own, whatever the lines around it. A string that stays
    // a string: its characters that change alone, the others as the file spells them, its escapes too (json-tree.mjs
    // stringEdit: Astra's review of 2026-12-12, Medium 2); a number, true, false, null, a type changed: the whole value.
    const span = path.length ? spanAt(read.spans, path) : read.spans;
    const least = op.was?.[0] === "s" && op.node?.[0] === "s" ? stringEdit(body.slice(span.at[0], span.at[1]), op.node[1], { ascii: style.ascii }) : null;
    if (least) return [{ start: span.at[0] + least.start, end: span.at[0] + least.end, text: least.text }];
    return [{ start: span.at[0], end: span.at[1], text: writeNode(op.node, style) }];
  }
  if (op.kind === "key") {
    // Its characters that change alone, as a string value's.
    const entry = spanAt(read.spans, path, { entry: true });
    const least = stringEdit(body.slice(entry.key[0], entry.key[1]), op.words, { ascii: style.ascii });
    if (least) return [{ start: entry.key[0] + least.start, end: entry.key[0] + least.end, text: least.text }];
    return [{ start: entry.key[0], end: entry.key[1], text: quoteJson(op.words, { ascii: style.ascii }) }];
  }
  const holderPath = op.kind === "add" ? path : path.slice(0, -1);
  const span = holderPath.length ? spanAt(read.spans, holderPath) : read.spans;
  const outer = holderPath.length > 1 ? spanAt(read.spans, holderPath.slice(0, -1)) : holderPath.length ? read.spans : null;
  const kids = kidsOf(span);
  const open = span.at[0] + 1;
  const close = span.at[1] - 1;
  if (op.kind === "delete") {
    const step = path.at(-1);
    if (kids.length === 1) return [{ start: open, end: close, text: "" }];
    if (step < kids.length - 1) return [{ start: kids[step].start, end: kids[step + 1].start, text: "" }];
    return [{ start: kids[step - 1].end, end: kids[step].end, text: "" }];
  }
  // add: the entry or item at its place, with the separators its neighbours have.
  const lines = linesOf(body, span, outer, style);
  const at = op.at === undefined ? kids.length : op.at;
  const object = Boolean(span.entries);
  const colon = object && span.entries.length ? body.slice(span.entries[0].key[1], span.entries[0].value.at[0]) : style.colon;
  // Its line breaks (a value laid out on lines of its own) the separator's beside it, else those of the line it goes on.
  const write = (indent, eol = style.eol) => {
    // Its own bytes where it came with them (an undo of a delete: MF-7's recheck #0), whatever the lines around it.
    const value = typeof op.raw === "string" ? op.raw : writeNode(op.node, eol === style.eol ? style : { ...style, eol }, { lines, indent });
    return object ? `${quoteJson(op.key, { ascii: style.ascii })}${colon}${value}` : value;
  };
  if (!kids.length) {
    if (!lines) return [{ start: open, end: close, text: write("") }];
    const own = indentAt(body, span.at[0]);
    const inner = own + style.unit;
    const eol = endingAt(body, span.at[0]) ?? style.eol;
    return [{ start: open, end: close, text: `${eol}${inner}${write(inner, eol)}${eol}${own}` }];
  }
  let separator;
  if (kids.length > 1) {
    const before = at === 0 ? 0 : at === kids.length ? kids.length - 2 : at - 1;
    separator = body.slice(kids[before].end, kids[before + 1].start);
  } else {
    const lead = body.slice(open, kids[0].start);
    separator = `,${hasBreak(lead) ? lead : lead || (style.comma.endsWith(" ") ? " " : "")}`;
  }
  // A value that holds something, laid out as its neighbours are: at the indentation of the line the one beside it starts on.
  const indent = lines ? indentAt(body, kids[Math.min(at, kids.length - 1)].start) : "";
  const where = at === kids.length ? kids.at(-1).end : kids[at].start;
  const eol = BREAK.exec(separator)?.[0] ?? endingAt(body, where) ?? style.eol;
  if (at === kids.length) return [{ start: where, end: where, text: `${separator}${write(indent, eol)}` }];
  return [{ start: where, end: where, text: `${write(indent, eol)}${separator}` }];
}

/** The text of the value at `path` in text `text` (a byte-order mark kept), as the file writes it (its key not in), or null. */
export function valueText(text, path) {
  const offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const read = parseJson(offset ? text.slice(offset) : text, { spans: true });
  const span = read.value ? (path.length ? spanAt(read.spans, path) : read.spans) : null;
  return span ? text.slice(span.at[0] + offset, span.at[1] + offset) : null;
}

/**
 * Where the value at `path` stands in text `text` (a byte-order mark kept): { from, to } (characters of `text`), or null (no such
 * place, or a text that does not read): what the page's text view goes to from the tree's row.
 */
export function placeOf(text, path) {
  const offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const read = parseJson(offset ? text.slice(offset) : text, { spans: true });
  if (!read.value) return null;
  const entry = path.length ? spanAt(read.spans, path, { entry: true }) : null;
  const span = path.length ? spanAt(read.spans, path) : read.spans;
  if (!span) return null;
  return { from: (entry ? entry.key[0] : span.at[0]) + offset, to: span.at[1] + offset };
}
