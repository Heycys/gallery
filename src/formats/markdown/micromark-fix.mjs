import { EditMap } from "micromark-util-edit-map";

// micromark's own quadratic (the large Markdown files of 0.5.0): micromark
// 4.0.3's document tokenizer (micromark/lib/initialize/document.js) closes every container (a quote, a list) and every lazy
// line through an EditMap of a few edits near the end of the events so far, and micromark-util-edit-map 1.0.0's consume()
// copies every event before the first edit out and pushes it back each time (`vecs.push(events.slice()); events.length = 0`),
// so a file of n containers costs O(n x events): a file of quotes alone took 15 s at 250 KB and 322 s at 1 MB, and the
// parse of a mixed 1.4 MB file 3.9 s where 1.0 s is its own. Here the same edits are made with the events before the first
// of them left where they are: the same array, the same events in the same order, O(events after the first edit).
//
// Installed once, on the one EditMap class micromark imports (the release's bundle has one copy of it: esbuild keeps one
// module for one file; micromark-extension-gfm-table has an EditMap of its own, which it consumes once a document, and
// that one is not touched). Only when the class still does what this was made against: before it is replaced, the
// class's own consume() and this one are run on a few edit maps and must leave the same events, every field and link of
// them (`agrees`), so that a micromark that changed what consume() does (links shifted, as its comment foresees) keeps its
// own, and one whose consume() throws on them keeps its own too (never an import that fails: every Markdown file's parse
// imports this). tests/unit/markdown-speed.mjs asserts it is installed, the same on random edits, a file of many quotes
// parsed in time, an upgrade of either kind kept, and micromark-util-edit-map still 1.0.0 (a new one is looked at again).

const MARK = Symbol.for("gallery.editMapConsume");
const ORIGINAL = Symbol.for("gallery.editMapConsumeOriginal");

/** consume() of micromark-util-edit-map 1.0.0, the events before the first edit never copied. */
function consume(events) {
  this.map.sort((a, b) => a[0] - b[0]);
  if (this.map.length === 0) return;
  let index = this.map.length;
  const vecs = [];
  while (index > 0) {
    index -= 1;
    vecs.push(events.slice(this.map[index][0] + this.map[index][1]), this.map[index][2]);
    events.length = this.map[index][0]; // what stands before this edit, untouched
  }
  // `events` now holds what stands before the first edit; the rest goes back after it in order.
  let slice = vecs.pop();
  while (slice) {
    for (const element of slice) events.push(element);
    slice = vecs.pop();
  }
  this.map.length = 0;
  this.index.clear();
}

// Events as one string, all of each: its kind, its token and its context, every field of them and of what they hold (a point,
// a token's `previous` and `next`, links by index an upgrade may add), each object written once by the order it is met in and
// named by that number after (a token's exit and enter alike, a chain of tokens), so that two runs on events made alike
// compare equal only when they left them alike, field and link.
function eventsKey(events, map) {
  const seen = new Map();
  const write = (value) => {
    if (value === null || typeof value !== "object") return typeof value === "function" ? "fn" : JSON.stringify(value) ?? "undefined";
    if (seen.has(value)) return `#${seen.get(value)}`;
    seen.set(value, seen.size);
    if (Array.isArray(value)) return `[${value.map(write).join(",")}]`;
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${write(value[key])}`).join(",")}}`;
  };
  return `${write(events)}|${map.map.length}|${map.index.size}`;
}

// Whether `mine` leaves the events as micromark's own consume() does, on edit maps of every shape the tokenizer makes
// (one edit, two, one that removes, one that adds, one at the end, ones given out of order), over events as micromark makes
// them (a token entered and exited, its points, tokens linked as a chunk's are, one context shared): the whole of them
// compared (eventsKey), not their types alone. One that throws on them (an upgrade that reads what these do not hold) agrees
// with nothing: micromark keeps its own, and the parse's module still loads.
function agrees(own, mine) {
  const cases = [
    [[2, 0, ["a"]]],
    [[1, 2, []]],
    [[3, 1, ["b", "c"]], [0, 0, ["d"]]],
    [[5, 0, ["e"]], [2, 2, ["f"]], [4, 1, []]],
    [[6, 0, ["g", "h"]]],
  ];
  const point = (offset) => ({ line: 1, column: offset + 1, offset, _index: offset, _bufferIndex: -1 });
  try {
    for (const edits of cases) {
      const run = (method) => {
        const context = { kind: "context", defined: [] };
        const token = (type, at) => ({ type, start: point(at), end: point(at + 1) });
        const tokens = [0, 1, 2].map((n) => token(`t${n}`, n));
        tokens[1].previous = tokens[0];
        tokens[0].next = tokens[1];
        tokens[2].contentType = "text";
        const events = tokens.flatMap((one) => [["enter", one, context], ["exit", one, context]]);
        const map = new EditMap();
        for (const [at, remove, add] of edits) {
          const made = add.map((name, n) => token(name, 10 + n));
          map.add(at, remove, made.flatMap((one) => [["enter", one, context], ["exit", one, context]]));
        }
        method.call(map, events);
        return eventsKey(events, map);
      };
      if (run(own) !== run(mine)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

if (!EditMap.prototype[MARK]) {
  const own = EditMap.prototype.consume;
  if (typeof own === "function" && agrees(own, consume)) {
    EditMap.prototype[ORIGINAL] = own;
    EditMap.prototype.consume = consume;
    EditMap.prototype[MARK] = true;
  }
}

/** Whether micromark's EditMap consumes with the events before the first edit left in place (above). */
export const editMapFixed = () => EditMap.prototype[MARK] === true;
/** micromark's own consume() as it was (null when this module did not replace it): what the unit test compares with. */
export const originalConsume = () => EditMap.prototype[ORIGINAL] ?? null;
