import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { projectRoot } from "../../src/shared/paths.mjs";
import { strictText, textBaseline } from "../../src/core/formats.mjs";
import { FORMATS_DIR, SAMPLES, SAMPLES_DIR, TRAITS, intendedBytes, readSample, readmeWithTable, samplesWith } from "../fixtures/formats/index.mjs";
import { rngOf } from "../fixtures/formats/generate.mjs";

// The corpus kit (MF-0; docs/testing.md "The formats corpus"): what the
// segments that write a file back hold themselves to (the text surface MF-3, JSON MF-7, YAML MF-8, plain HTML MF-5a and MF-5b, the
// data paste MF-14) counts here, over tests/fixtures/formats/. Every
// write is told as one of three outcomes, and the third must be none, never traded for coverage by refusing more.
//
//   correct   the write was accepted and the file is the bytes the edit meant: every byte outside the edit's range as it was
//             (a byte-order mark, every line ending, an escape, a character beyond the BMP), the edit's own bytes the new text
//   refused   the write was refused and the file is byte for byte what it was (a refusal that changed a byte is not one)
//   corrupt   anything else, silently: accepted and the bytes are not what the edit meant (the edit lost, a byte outside its range
//             changed, CRLF turned into LF, a mark dropped), or refused and the file changed all the same
//
// A segment's test (a sample, edits to make on it, a writer that makes them and says whether it accepted):
//
//   import { readSample, samplesOf } from "../fixtures/formats/index.mjs";
//   import { createTally, judgeWrite, unitEdits } from "./format-corpus-kit.mjs";
//   const tally = createTally();
//   for (const sample of samplesOf("txt")) {
//     const before = readSample(sample);
//     for (const edits of unitEdits(strictText(before), { seed: 1, count: 6 })) {       // each a list of units edits of the text
//       const { accepted, after } = await writeThrough(sample, edits);                  // the segment's own: its route, then the file's bytes
//       tally.add(sample, judgeWrite({ before, after, edits, units: true, accepted }), `edit ${JSON.stringify(edits)}`);
//     }
//   }
//   tally.assertNoSilentCorruption();                                                    // throws with every corrupt one named
//   console.log(tally.line());                                                           // "  正确写回 N | 安全拒绝 N | 静默损坏 0"
//
// `edits` are byte splices ([{ start, end, bytes }]: the core's splice plan's shape, byte ranges of the file, in order and apart)
// or, with `units: true`, units edits ([{ start, end, text }]: places of the file's strict UTF-8 text in UTF-16 code units, the
// core's units plan's shape; a file with a byte-order mark has it as U+FEFF at place 0, as textBaseline has it). `expected` may
// be given instead of `edits` for a write whose result is known another way.
//
// This file runs its own checks (selfCheck: the judge told the three apart by writers made to be right, to refuse and to damage,
// over the whole corpus; corpusCheck: the committed samples are the bytes they are meant to be) when it is a unit's entry (kit:check
// imports it from run.mjs; run-units runs it as a file), and not when a segment's test imports it for its functions.

/** A Buffer of `value` (a Buffer, a Uint8Array or a string as UTF-8). */
export const toBuffer = (value) => (typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.isBuffer(value) ? value : Buffer.from(value));

// ---------- bytes ----------
/**
 * The bytes of `before` with byte splices put in: `splices` [{ start, end, bytes }] in order and apart, each range replaced by its
 * bytes; every byte outside them is `before`'s own. Pure.
 */
export function applySplices(before, splices) {
  const source = toBuffer(before);
  const parts = [];
  let at = 0;
  for (const { start, end, bytes } of splices) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < at || end < start || end > source.length) throw new RangeError(`the splices are not byte ranges of the file in order and apart: ${start}..${end} after ${at} of ${source.length}`);
    parts.push(source.subarray(at, start), toBuffer(bytes));
    at = end;
  }
  parts.push(source.subarray(at));
  return Buffer.concat(parts);
}

/**
 * Units edits ([{ start, end, text }], places of `before`'s strict UTF-8 text) as byte splices of `before`: a mark is a character
 * of the text (U+FEFF at 0), a place inside a pair of a character beyond the BMP and a text with half of one throw (the core's
 * rules: textBaseline's byteOf, bytesWithUnits).
 */
export function splicesOfUnits(before, edits) {
  const baseline = textBaseline(toBuffer(before));
  return edits.map(({ start, end, text }) => {
    if (typeof text.isWellFormed === "function" && !text.isWellFormed()) throw new RangeError("an edit's text holds half of a character beyond the BMP");
    return { start: baseline.byteOf(start), end: baseline.byteOf(end), bytes: Buffer.from(text, "utf8") };
  });
}

/** What file `before` should be after `edits` (byte splices, or units edits with `units: true`): applySplices' bytes. */
export const expectedBytes = (before, edits, { units = false } = {}) => applySplices(before, units ? splicesOfUnits(before, edits) : edits);

const hex = (byte) => (byte === undefined ? "end" : byte.toString(16).padStart(2, "0"));

/**
 * Whether every byte of `after` outside the ranges `splices` replaced is `before`'s, at its place moved by what the edits before it
 * added or took away: { ok: true }, or { ok: false, kind, offsetBefore, offsetAfter, expected, actual, why } for the first byte that
 * differs ("outside": a byte of the file that no edit was to change; "length": `after` is longer or shorter than the splices make it;
 * "inside": with `inside: true` and the splices' own bytes, one of the edit's own). A splice with no `bytes` has `length`, how many
 * bytes `after` holds in its place (one splice alone: found from the sizes when neither is given). Pure.
 */
export function compareOutside(before, after, splices, { inside = false } = {}) {
  const source = toBuffer(before);
  const result = toBuffer(after);
  const lengths = splices.map((splice) => (splice.bytes !== undefined ? toBuffer(splice.bytes).length : splice.length));
  if (lengths.some((length) => length === undefined)) {
    const unknown = lengths.flatMap((length, index) => (length === undefined ? [index] : []));
    if (unknown.length !== 1) throw new TypeError("a splice with neither bytes nor length is found from the sizes only when it is the only one");
    const others = lengths.reduce((sum, length) => sum + (length ?? 0), 0);
    const removed = splices.reduce((sum, { start, end }) => sum + (end - start), 0);
    lengths[unknown[0]] = result.length - (source.length - removed) - others;
  }
  let pos = 0;
  let apos = 0;
  const differ = (from, to, kind, take) => {
    for (let at = 0; at < to - from; at++) {
      const expected = source[take.sourceAt + at];
      const actual = result[take.resultAt + at];
      if (expected !== actual) return { ok: false, kind, offsetBefore: take.sourceAt + at, offsetAfter: take.resultAt + at, expected, actual, why: `${kind}: byte ${take.resultAt + at} of the file is ${hex(actual)}, the edit left ${hex(expected)}` };
    }
    return null;
  };
  for (let index = 0; index < splices.length; index++) {
    const { start, end } = splices[index];
    const found = differ(pos, start, "outside", { sourceAt: pos, resultAt: apos });
    if (found) return found;
    apos += start - pos;
    if (inside && splices[index].bytes !== undefined) {
      const wanted = toBuffer(splices[index].bytes);
      for (let at = 0; at < wanted.length; at++) {
        if (result[apos + at] !== wanted[at]) return { ok: false, kind: "inside", offsetBefore: start, offsetAfter: apos + at, expected: wanted[at], actual: result[apos + at], why: `inside: byte ${apos + at} of the file is ${hex(result[apos + at])}, the edit's own bytes say ${hex(wanted[at])}` };
      }
    }
    apos += lengths[index];
    pos = end;
  }
  const tail = differ(pos, source.length, "outside", { sourceAt: pos, resultAt: apos });
  if (tail) return tail;
  const wanted = apos + (source.length - pos);
  if (result.length !== wanted) return { ok: false, kind: "length", offsetBefore: source.length, offsetAfter: result.length, expected: undefined, actual: undefined, why: `length: the file is ${result.length} bytes, the edits make ${wanted}` };
  return { ok: true };
}

// ---------- judging a write ----------
/** The three outcomes. */
export const OUTCOMES = Object.freeze({ correct: "correct", refused: "refused", corrupt: "corrupt" });

/**
 * One write of `edits` to a file of bytes `before`, told as one of the three outcomes: `accepted` (whether the writer said it wrote;
 * false: it refused), `after` (the file's bytes now), `edits` (byte splices, or units edits with `units: true`) or `expected` (the
 * bytes the write should make). Returns { outcome ("correct", "refused", "corrupt"), why (corrupt: what is wrong, said so that a
 * failing test names the byte), expected }. The rules above. Pure: nothing is read or written.
 */
export function judgeWrite({ before, after, edits, expected, units = false, accepted = true }) {
  const was = toBuffer(before);
  const now = toBuffer(after);
  if (!accepted) {
    if (now.equals(was)) return { outcome: OUTCOMES.refused, why: "", expected: was };
    const at = firstDifference(was, now);
    return { outcome: OUTCOMES.corrupt, why: `refused, but the file changed (first at byte ${at}: ${hex(was[at])} -> ${hex(now[at])}; ${was.length} -> ${now.length} bytes)`, expected: was };
  }
  let wanted;
  let splices = null;
  if (expected !== undefined) wanted = toBuffer(expected);
  else {
    if (!edits) throw new TypeError("judgeWrite wants the edits the write was to make, or the bytes it should have made (expected)");
    splices = units ? splicesOfUnits(was, edits) : edits;
    wanted = applySplices(was, splices);
  }
  if (now.equals(wanted)) return { outcome: OUTCOMES.correct, why: "", expected: wanted };
  let why;
  if (splices) {
    const outside = compareOutside(was, now, splices, { inside: true });
    why = outside.ok ? "the bytes are not what the edits make" : outside.why;
    if (now.equals(was)) why = "accepted, but the file is as it was: the edit is lost";
  } else {
    const at = firstDifference(wanted, now);
    why = `accepted, but byte ${at} of the file is ${hex(now[at])}, the write meant ${hex(wanted[at])} (${now.length} bytes, ${wanted.length} meant)`;
  }
  return { outcome: OUTCOMES.corrupt, why, expected: wanted };
}

function firstDifference(a, b) {
  const most = Math.min(a.length, b.length);
  for (let at = 0; at < most; at++) if (a[at] !== b[at]) return at;
  return most;
}

// ---------- counting ----------
/**
 * The tally of a run: `add(sample, verdict, label)` for each judged write (`sample`: a corpus sample or any { id, format }), then
 * `counts()`, `rates()`, `byFormat()`, `corruptions()`, `line()`, `report()` and `assertNoSilentCorruption()`. A tally counts what
 * it was given: a run that tried nothing has no rates (`rates()` says null), never 100%.
 */
export function createTally() {
  const entries = [];
  const tally = {
    add(sample, verdict, label = "") {
      if (!verdict || !OUTCOMES[verdict.outcome]) throw new TypeError("add(sample, verdict): a verdict is what judgeWrite returns");
      entries.push({ id: sample?.id ?? String(sample), format: sample?.format ?? "?", label, outcome: verdict.outcome, why: verdict.why ?? "" });
      return verdict;
    },
    /** Adds the entries of another tally. */
    merge(other) {
      entries.push(...other.entries());
      return tally;
    },
    entries: () => entries.map((entry) => ({ ...entry })),
    /** { total, correct, refused, corrupt } */
    counts(list = entries) {
      const counts = { total: list.length, correct: 0, refused: 0, corrupt: 0 };
      for (const entry of list) counts[entry.outcome] += 1;
      return counts;
    },
    /** { correct, refused, corrupt } as fractions of the writes tried (正确写回率, 安全拒绝率, 静默损坏率), null when none was tried. */
    rates(list = entries) {
      const counts = tally.counts(list);
      return counts.total === 0 ? null : { correct: counts.correct / counts.total, refused: counts.refused / counts.total, corrupt: counts.corrupt / counts.total };
    },
    /** { [format]: { total, correct, refused, corrupt } } */
    byFormat() {
      const out = {};
      for (const format of new Set(entries.map((entry) => entry.format))) out[format] = tally.counts(entries.filter((entry) => entry.format === format));
      return out;
    },
    /** The silent corruptions: [{ id, format, label, why }]. */
    corruptions: () => entries.filter((entry) => entry.outcome === OUTCOMES.corrupt).map(({ id, format, label, why }) => ({ id, format, label, why })),
    /** The line a unit prints: "  正确写回 N | 安全拒绝 N | 静默损坏 N" (tests/unit/document-bytes.mjs prints the same). */
    line() {
      const counts = tally.counts();
      return `  正确写回 ${counts.correct} | 安全拒绝 ${counts.refused} | 静默损坏 ${counts.corrupt}`;
    },
    /** A table by format with the three rates, for a probe's or a report's output. */
    report() {
      const percent = (part, whole) => (whole === 0 ? "-" : `${((part / whole) * 100).toFixed(1)}%`);
      const row = (name, counts) => `${name.padEnd(8)} ${String(counts.total).padStart(6)} ${percent(counts.correct, counts.total).padStart(9)} ${percent(counts.refused, counts.total).padStart(9)} ${percent(counts.corrupt, counts.total).padStart(9)}`;
      return [`${"format".padEnd(8)} ${"writes".padStart(6)} ${"correct".padStart(9)} ${"refused".padStart(9)} ${"corrupt".padStart(9)}`, ...Object.entries(tally.byFormat()).map(([format, counts]) => row(format, counts)), row("all", tally.counts())].join("\n");
    },
    /** Throws (AssertionError) naming every silent corruption (and, with `minimum` writes, a run that tried fewer: no run passes by trying nothing). */
    assertNoSilentCorruption({ minimum = 1 } = {}) {
      const corrupt = tally.corruptions();
      assert.deepEqual(corrupt.map(({ id, label, why }) => `${id}${label ? ` (${label})` : ""}: ${why}`), [], `${corrupt.length} silent corruption(s) of ${entries.length} writes`);
      assert.ok(entries.length >= minimum, `only ${entries.length} writes were tried (at least ${minimum}): a run that tries nothing has no silent corruption to count`);
    },
  };
  return tally;
}

// ---------- edits to make on a sample ----------
const REPLACEMENTS = ["", "X", "新", "😀", "\n", "\r\n", "\r", "a\nb", " ", "tab\there", String.fromCharCode(0xfeff), String.fromCharCode(0x2028), "\"quote\" & <tag>"];

/**
 * Lists of units edits for `text` (a file's strict UTF-8 text, a mark as U+FEFF at 0): `count` lists of one to three edits, in
 * order and apart, made from a seed (the same every run). The places are the awkward ones: the start and the end, either side of
 * every line ending (and between the CR and the LF of a CRLF), either side of a character beyond the BMP (never inside its pair),
 * after a mark, and anywhere; each replaces nothing, one character or a span across lines, with text of every kind of line ending,
 * an emoji, a mark and markup. Pure.
 */
export function unitEdits(text, { seed = 1, count = 6 } = {}) {
  const random = rngOf(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const whole = (index) => (index > 0 && index < text.length && text.charCodeAt(index) >= 0xdc00 && text.charCodeAt(index) <= 0xdfff ? index - 1 : index); // never inside a pair
  const places = new Set([0, text.length]);
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 10 || code === 13) [at, at + 1].forEach((place) => places.add(place));
    if (code >= 0xd800 && code <= 0xdbff) [at, at + 2].forEach((place) => places.add(place));
    if (code === 0xfeff && at === 0) places.add(1);
  }
  const list = [...places].filter((place) => place <= text.length);
  const lists = [];
  for (let made = 0; made < count; made++) {
    const edits = [];
    const wanted = 1 + Math.floor(random() * 3);
    let floor = 0;
    for (let each = 0; each < wanted; each++) {
      const room = text.length - floor;
      if (room < 0) break;
      const start = whole(Math.min(text.length, Math.max(floor, random() < 0.7 ? pick(list) : floor + Math.floor(random() * (room + 1)))));
      if (start < floor) continue;
      const span = random() < 0.4 ? 0 : random() < 0.6 ? 1 + Math.floor(random() * 3) : 1 + Math.floor(random() * 40);
      const end = whole(Math.min(text.length, start + span));
      edits.push({ start, end: Math.max(start, end), text: pick(REPLACEMENTS) });
      floor = Math.max(start, end);
    }
    if (edits.length) lists.push(edits);
  }
  return lists;
}

const BYTE_PUTS = [Buffer.alloc(0), Buffer.from("X"), Buffer.from("新"), Buffer.from("\n"), Buffer.from("\r\n"), Buffer.from([0xff]), Buffer.from("😀")];

/**
 * Lists of byte splices for `bytes` (any file: the data formats' cuts, a file that is not UTF-8): `count` lists of one to three
 * splices ([{ start, end, bytes }] in order and apart), made from a seed, at the start, the end, either side of every CR and LF and
 * anywhere (a place inside a multi-byte character too: what the splice's writer must hold, not this). Pure.
 */
export function byteEdits(bytes, { seed = 1, count = 6 } = {}) {
  const source = toBuffer(bytes);
  const random = rngOf(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const places = new Set([0, source.length]);
  for (let at = 0; at < source.length && places.size < 4000; at++) if (source[at] === 10 || source[at] === 13) [at, at + 1].forEach((place) => places.add(place));
  const list = [...places];
  const lists = [];
  for (let made = 0; made < count; made++) {
    const splices = [];
    let floor = 0;
    for (let each = 0, wanted = 1 + Math.floor(random() * 3); each < wanted; each++) {
      const start = Math.min(source.length, Math.max(floor, random() < 0.7 ? pick(list) : floor + Math.floor(random() * (source.length - floor + 1))));
      const end = Math.min(source.length, start + (random() < 0.4 ? 0 : 1 + Math.floor(random() * 6)));
      splices.push({ start, end, bytes: pick(BYTE_PUTS) });
      floor = end;
    }
    lists.push(splices);
  }
  return lists;
}

// ---------- writers made to be right, to refuse and to damage (the kit's own checks; a segment may use them to prove its harness) ----------
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const hasBom = (bytes) => bytes.length >= 3 && bytes.subarray(0, 3).equals(BOM);
/**
 * Writers of the three kinds, each `(before, edits, units) => { accepted, after }`: `faithful` (puts the edits in byte for byte),
 * `refusing` (writes nothing and says so) and the damaging ones, each a way a surface really loses bytes: `dropsBom`,
 * `normalizesLineEndings` (what `doc.toString()` of a CodeMirror document writes: every CRLF and CR an LF), `addsFinalNewline`,
 * `lostEdit` (says it wrote, wrote nothing), `refusesButWrites`, `replacementCharacters` (reads the file as UTF-8 with replacement
 * characters and writes that back: a file that is not UTF-8 loses its bytes). A test of a harness runs them through judgeWrite and
 * needs `corrupt` where the result differs from the edit's.
 */
export const WRITERS = Object.freeze({
  faithful: (before, edits, units) => ({ accepted: true, after: expectedBytes(before, edits, { units }) }),
  refusing: (before) => ({ accepted: false, after: toBuffer(before) }),
  dropsBom: (before, edits, units) => {
    const after = expectedBytes(before, edits, { units });
    return { accepted: true, after: hasBom(after) ? after.subarray(3) : after };
  },
  normalizesLineEndings: (before, edits, units) => ({ accepted: true, after: Buffer.from(expectedBytes(before, edits, { units }).toString("utf8").replace(/\r\n|\r/g, "\n"), "utf8") }),
  addsFinalNewline: (before, edits, units) => {
    const after = expectedBytes(before, edits, { units });
    return { accepted: true, after: after.length && after[after.length - 1] !== 10 && after[after.length - 1] !== 13 ? Buffer.concat([after, Buffer.from("\n")]) : after };
  },
  lostEdit: (before) => ({ accepted: true, after: toBuffer(before) }),
  refusesButWrites: (before, edits, units) => ({ accepted: false, after: expectedBytes(before, edits, { units }) }),
  replacementCharacters: (before, edits, units) => ({ accepted: true, after: Buffer.from(new TextDecoder("utf-8", { ignoreBOM: true }).decode(expectedBytes(before, edits, { units })), "utf8") }),
});

// ---------- the kit's own checks ----------
/**
 * The judge told the three apart: over every sample of the corpus a faithful writer is `correct`, a refusing one `refused`, and each
 * damaging writer `corrupt` exactly where its result is not the edit's (a writer that happens to make the right bytes is not
 * called corrupt: the judge never counts a right file wrong); compareOutside finds a byte moved outside the edit and one inside it;
 * a tally's rates add up and a run that tried nothing has none. Throws on a failure; returns the summary line.
 */
export function selfCheck() {
  // compareOutside and applySplices by hand.
  const before = Buffer.from("0123456789");
  assert.equal(applySplices(before, [{ start: 2, end: 4, bytes: "ab" }, { start: 7, end: 7, bytes: "XYZ" }]).toString(), "01ab456XYZ789");
  assert.throws(() => applySplices(before, [{ start: 4, end: 6, bytes: "" }, { start: 5, end: 7, bytes: "" }]), RangeError, "splices apart");
  const made = [{ start: 2, end: 4, bytes: Buffer.from("abc") }];
  assert.deepEqual(compareOutside(before, Buffer.from("01abc456789"), made), { ok: true });
  assert.deepEqual(compareOutside(before, Buffer.from("01abc456789"), [{ start: 2, end: 4, length: 3 }]), { ok: true }, "a length instead of the bytes");
  assert.deepEqual(compareOutside(before, Buffer.from("01abc456789"), [{ start: 2, end: 4 }]), { ok: true }, "one splice's length found from the sizes");
  const outside = compareOutside(before, Buffer.from("01abc45X789"), made);
  assert.deepEqual([outside.ok, outside.kind, outside.offsetBefore, outside.offsetAfter], [false, "outside", 6, 7], "a byte changed after the edit: its place in both");
  assert.equal(compareOutside(before, Buffer.from("X1abc456789"), made).kind, "outside", "a byte changed before the edit");
  assert.equal(compareOutside(before, Buffer.from("01abc4567890"), made).kind, "length", "a byte added at the end");
  assert.equal(compareOutside(before, Buffer.from("01abc456789"), made, { inside: true }).ok, true);
  assert.equal(compareOutside(before, Buffer.from("01abd456789"), made, { inside: true }).kind, "inside", "the edit's own byte wrong");
  assert.equal(compareOutside(before, Buffer.from("01abd456789"), made).ok, true, "inside not looked at unless asked");

  // judgeWrite by hand: each of the four ways to be wrong, and the two ways to be right.
  const edits = [{ start: 1, end: 3, bytes: "XY" }];
  const wanted = applySplices(before, edits);
  assert.equal(judgeWrite({ before, after: wanted, edits }).outcome, "correct");
  assert.equal(judgeWrite({ before, after: before, edits, accepted: false }).outcome, "refused");
  const lost = judgeWrite({ before, after: before, edits });
  assert.deepEqual([lost.outcome, /edit is lost/.test(lost.why)], ["corrupt", true], "accepted, the file as it was: a lost edit");
  const changed = judgeWrite({ before, after: Buffer.from("0XY3456780"), edits });
  assert.deepEqual([changed.outcome, /outside/.test(changed.why)], ["corrupt", true], "a byte outside the edit changed");
  const wrote = judgeWrite({ before, after: wanted, edits, accepted: false });
  assert.deepEqual([wrote.outcome, /refused, but the file changed/.test(wrote.why)], ["corrupt", true], "refused, and written all the same");
  assert.equal(judgeWrite({ before, after: wanted, expected: wanted }).outcome, "correct", "expected given for edits");
  assert.equal(judgeWrite({ before, after: before, edits: [], accepted: true }).outcome, "correct", "no edit: the file as it was is right");
  assert.throws(() => judgeWrite({ before, after: before }), TypeError, "neither edits nor expected");
  // units edits: a mark is a character of the text, a pair never cut.
  const marked = Buffer.concat([BOM, Buffer.from("a😀b\r\nc")]);
  assert.equal(expectedBytes(marked, [{ start: 1, end: 2, text: "A" }], { units: true }).toString("utf8"), String.fromCharCode(0xfeff) + "A😀b\r\nc", "after the mark, the a");
  assert.equal(judgeWrite({ before: marked, after: expectedBytes(marked, [{ start: 2, end: 4, text: "" }], { units: true }), edits: [{ start: 2, end: 4, text: "" }], units: true }).outcome, "correct", "the pair deleted whole");
  assert.throws(() => splicesOfUnits(marked, [{ start: 3, end: 3, text: "x" }]), RangeError, "a place inside a pair");
  assert.throws(() => splicesOfUnits(marked, [{ start: 1, end: 1, text: String.fromCharCode(0xd800) }]), RangeError, "half a pair as text");
  // A tally.
  const empty = createTally();
  assert.equal(empty.rates(), null, "no writes, no rates");
  assert.throws(() => empty.assertNoSilentCorruption(), /only 0 writes/, "a run that tried nothing does not pass");

  // The writers over the whole corpus: each sample, each list of edits.
  const verdicts = Object.fromEntries(Object.keys(WRITERS).map((name) => [name, createTally()]));
  let writes = 0;
  const caught = Object.fromEntries(Object.keys(WRITERS).map((name) => [name, 0]));
  const run = (sample, bytes, list, units) => {
    writes += 1;
    const wantedBytes = expectedBytes(bytes, list, { units });
    for (const [name, writer] of Object.entries(WRITERS)) {
      const { accepted, after } = writer(bytes, list, units);
      const verdict = judgeWrite({ before: bytes, after, edits: list, units, accepted });
      verdicts[name].add(sample, verdict, JSON.stringify(list));
      // The judge is right when it says correct only for the edit's bytes (or a refusal that wrote nothing), corrupt for the rest.
      if (accepted) assert.equal(verdict.outcome === "correct", Buffer.from(after).equals(wantedBytes), `${name} on ${sample.id}: correct exactly when the bytes are the edit's`);
      else assert.equal(verdict.outcome === "refused", Buffer.from(after).equals(bytes), `${name} on ${sample.id}: refused exactly when nothing changed`);
      if (verdict.outcome === "corrupt") caught[name] += 1;
    }
  };
  for (const sample of SAMPLES) {
    const bytes = readSample(sample);
    // Units edits of every sample that is UTF-8 (a mark a character of the text, a pair never cut)…
    let text = null;
    try {
      text = strictText(bytes);
    } catch {} // GB18030, UTF-16, Latin-1, a cut character: no text to make units edits of
    if (text !== null) for (const list of unitEdits(text, { seed: sample.id.length, count: 5 })) run(sample, bytes, list, true);
    // …and byte splices of every one (the data formats' cuts, and the files that are not UTF-8).
    for (const list of byteEdits(bytes, { seed: sample.id.length + 1, count: 3 })) run(sample, bytes, list, false);
  }
  assert.ok(writes >= SAMPLES.length * 2, `edits made on the corpus: ${writes}`);
  assert.equal(verdicts.faithful.counts().correct, writes, "a faithful writer: every write correct");
  assert.equal(verdicts.faithful.corruptions().length, 0);
  assert.equal(verdicts.refusing.counts().refused, writes, "a refusing writer: every write refused");
  assert.equal(verdicts.refusing.corruptions().length, 0);
  assert.ok(verdicts.faithful.rates().correct === 1 && verdicts.refusing.rates().refused === 1 && Math.abs(Object.values(verdicts.dropsBom.rates()).reduce((a, b) => a + b, 0) - 1) < 1e-9, "rates add up to one");
  for (const name of ["dropsBom", "normalizesLineEndings", "addsFinalNewline", "lostEdit", "refusesButWrites", "replacementCharacters"]) {
    assert.ok(caught[name] > 0, `the damaging writer ${name} is caught somewhere in the corpus (caught ${caught[name]} of ${writes})`);
  }
  assert.ok(caught.dropsBom >= samplesWith("bom").filter((sample) => !sample.traits.includes("non-utf8") && !sample.traits.includes("utf16")).length, "a dropped mark is caught on every sample that has one");
  assert.ok(caught.normalizesLineEndings > 0 && verdicts.normalizesLineEndings.counts().correct > 0, "line ends normalized: corrupt where there was a CR, correct where the file had none");
  assert.throws(() => verdicts.dropsBom.assertNoSilentCorruption(), /silent corruption/, "a damaging writer fails the assertion naming the sample");
  assert.doesNotThrow(() => verdicts.faithful.assertNoSilentCorruption());
  const report = verdicts.normalizesLineEndings.report();
  assert.match(report, /format\s+writes\s+correct\s+refused\s+corrupt/);
  assert.match(verdicts.faithful.line(), /^ {2}正确写回 \d+ \| 安全拒绝 0 \| 静默损坏 0$/);
  return `${writes} lists of edits over ${SAMPLES.length} samples, ${Object.keys(WRITERS).length} writers (faithful: all correct; refusing: all refused; damaging ones caught: ${Object.entries(caught).filter(([name]) => !["faithful", "refusing"].includes(name)).map(([name, count]) => `${name} ${count}`).join(", ")})`;
}

/**
 * The corpus is what it says: every committed sample is the bytes of its `make` (or a file written by hand that exists and is not
 * empty but where its traits say so), no file under samples/ is unlisted, README.md's table is the list's, .gitattributes keeps git
 * from changing a byte of samples/, the traits are the vocabulary's, and the samples do what their notes say of them (a JSON that parses or
 * does not, a deep one that is refused for depth, a YAML error at its line, an alias bomb that parses small and expands huge, an
 * encoding that decodes or does not). Throws on a failure; returns a summary.
 */
export async function corpusCheck() {
  const problems = [];
  const ids = new Set();
  for (const sample of SAMPLES) {
    if (ids.has(sample.id)) problems.push(`${sample.id}: listed twice`);
    ids.add(sample.id);
    for (const trait of sample.traits) if (!TRAITS[trait]) problems.push(`${sample.id}: trait ${trait} is not in TRAITS`);
    const file = path.join(SAMPLES_DIR, ...sample.file.split("/"));
    if (!fs.existsSync(file)) {
      problems.push(`${sample.id}: no file`);
      continue;
    }
    if (sample.make && !intendedBytes(sample).equals(readSample(sample))) problems.push(`${sample.id}: the committed bytes are not what make() says (node tests/fixtures/formats/index.mjs --write; if only the file differs, a checkout changed it: .gitattributes)`);
    if (!sample.make && !sample.traits.includes("empty") && readSample(sample).length === 0) problems.push(`${sample.id}: a hand-written sample with no bytes`);
    if (!sample.note || sample.note.length < 20) problems.push(`${sample.id}: no sentence of what it tests`);
  }
  const listed = new Set(SAMPLES.map((sample) => sample.file));
  const walk = (directory, base = "") => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(directory, entry.name), `${base}${entry.name}/`) : [`${base}${entry.name}`]));
  for (const file of walk(SAMPLES_DIR)) if (!listed.has(file)) problems.push(`${file}: a file under samples/ that index.mjs does not list`);
  const readme = fs.readFileSync(path.join(FORMATS_DIR, "README.md"), "utf8");
  if (readme !== readmeWithTable(readme)) problems.push("README.md's table is not the list's (node tests/fixtures/formats/index.mjs --readme)");
  const attributes = fs.readFileSync(path.join(projectRoot, ".gitattributes"), "utf8");
  if (!/^tests\/fixtures\/formats\/samples\/\*\*\s+-text\s*$/m.test(attributes)) problems.push(".gitattributes does not say -text for tests/fixtures/formats/samples/**: git would change line endings of the samples");

  // A sample the repository's ignore rules keep out of a commit (.gitignore has *.log) is here on this disk and gone from a clone: in a
  // checkout, none under samples/ may be ignored and untracked (a sample that must be ignored by the rules is added with git add -f).
  const ignored = spawnSync("git", ["ls-files", "--others", "--ignored", "--exclude-standard", "--", "tests/fixtures/formats/samples"], { cwd: projectRoot, encoding: "utf8" });
  if (ignored.status === 0 && ignored.stdout.trim()) problems.push(`ignored by .gitignore and not tracked, so not in a clone (git add -f): ${ignored.stdout.trim().split("\n").join(", ")}`);

  // The samples do what their notes say.
  const bytesOf = (id) => readSample(id);
  const decodes = (bytes, label) => {
    try {
      new TextDecoder(label, { fatal: true }).decode(bytes);
      return true;
    } catch {
      return false;
    }
  };
  const has = (id, ...needles) => needles.every((needle) => bytesOf(id).includes(needle));
  const { parseJson } = await import("../../src/shared/json-tree.mjs");
  const yaml = (await import("yaml")).default ?? (await import("yaml"));
  const jsonOf = (id) => parseJson(strictText(bytesOf(id)), { spans: true });
  const expect = (condition, message) => { if (!condition) problems.push(message); };
  for (const sample of SAMPLES.filter((each) => each.format === "json")) {
    const reading = (() => { try { return parseJson(strictText(bytesOf(sample.id).subarray(hasBom(bytesOf(sample.id)) ? 3 : 0))); } catch { return { error: { reason: "encoding" } }; } })();
    const invalid = sample.traits.includes("invalid");
    expect(invalid === Boolean(reading.error), `${sample.id}: ${invalid ? "should not parse" : "should parse"} (${reading.error ? reading.error.reason : "parsed"})`);
  }
  expect(jsonOf("json/deep-over-limit.json").error?.reason === "deep", "json/deep-over-limit.json is refused for its depth, not its syntax");
  expect(!jsonOf("json/deep-at-limit.json").error, "json/deep-at-limit.json is the deepest the reader takes");
  expect(jsonOf("json/duplicate-keys.json").value[1].map(([key]) => key).join() === "a,a,nested,list", "json/duplicate-keys.json: the tree keeps both keys");
  expect(jsonOf("json/numbers-as-written.json").value[1][0][1] === "12345678901234567890", "json/numbers-as-written.json: a number past 2^53 as written");
  expect(JSON.parse(strictText(bytesOf("json/negative-zero.json"))).a === 0 && Object.is(JSON.parse(strictText(bytesOf("json/negative-zero.json"))).a, -0) && has("json/negative-zero.json", "-0.0"), "json/negative-zero.json holds -0");
  const yamlOf = (id) => yaml.parseAllDocuments(strictText(bytesOf(id).subarray(hasBom(bytesOf(id)) ? 3 : 0)));
  for (const sample of SAMPLES.filter((each) => each.format === "yaml" || each.id === "lock/pnpm-lock.yaml")) {
    const errors = yamlOf(sample.id).flatMap((document) => document.errors);
    const invalid = sample.traits.includes("invalid");
    expect(invalid === (errors.length > 0), `${sample.id}: ${invalid ? "should have a YAML error" : "should parse"} (${errors.map((error) => error.code).join()})`);
  }
  const at = (id) => yamlOf(id)[0].errors[0];
  expect(at("yaml/invalid-indent.yaml")?.code === "BAD_INDENT" && at("yaml/invalid-indent.yaml").linePos[0].line === 3, "yaml/invalid-indent.yaml: BAD_INDENT at line 3");
  expect(at("yaml/invalid-tab.yaml")?.code === "TAB_AS_INDENT" && at("yaml/invalid-tab.yaml").linePos[0].line === 2, "yaml/invalid-tab.yaml: TAB_AS_INDENT at line 2");
  expect(at("yaml/duplicate-keys.yaml")?.code === "DUPLICATE_KEY" && at("yaml/duplicate-keys.yaml").linePos[0].line === 3, "yaml/duplicate-keys.yaml: DUPLICATE_KEY at line 3");
  expect(yamlOf("yaml/multi-document.yaml").length === 3, "yaml/multi-document.yaml holds three documents");
  const bomb = yaml.parseDocument(strictText(bytesOf("yaml/alias-bomb.yaml")));
  expect(bomb.errors.length === 0 && bytesOf("yaml/alias-bomb.yaml").length < 1024, "yaml/alias-bomb.yaml parses small");
  expect((() => { try { bomb.toJS(); return false; } catch { return true; } })(), "yaml/alias-bomb.yaml: toJS() refuses it (maxAliasCount)");
  expect(decodes(bytesOf("text/gb18030.txt"), "gb18030") && !decodes(bytesOf("text/gb18030.txt"), "utf-8"), "text/gb18030.txt decodes as GB18030 and not as UTF-8");
  expect(!decodes(bytesOf("text/latin1.txt"), "utf-8") && !decodes(bytesOf("text/latin1.txt"), "gb18030"), "text/latin1.txt decodes as neither");
  expect(!decodes(bytesOf("text/truncated-utf8.txt"), "utf-8"), "text/truncated-utf8.txt is not UTF-8");
  expect(!decodes(bytesOf("web/gbk-meta.html"), "utf-8") && decodes(bytesOf("web/gbk-meta.html"), "gbk"), "web/gbk-meta.html is GBK, not UTF-8");
  expect(decodes(bytesOf("text/utf16le-bom.txt").subarray(2), "utf-16le") && bytesOf("text/utf16le-bom.txt")[0] === 0xff && bytesOf("text/utf16be-bom.txt")[0] === 0xfe, "the UTF-16 samples start with their marks");
  expect(bytesOf("text/empty.txt").length === 0 && bytesOf("text/only-bom.txt").equals(BOM), "the empty samples");
  const baseline = (id) => textBaseline(bytesOf(id));
  expect(baseline("text/crlf.txt").eol === "crlf" && baseline("text/lf.txt").eol === "lf" && baseline("text/lone-cr.txt").eol === "cr" && baseline("text/mixed-eol.txt").eol === "mixed", "the line-ending samples are what they say");
  expect(baseline("text/utf8-bom.txt").bom && !baseline("text/lf.txt").bom && baseline("text/no-final-newline.txt").finalNewline === false && baseline("text/lf.txt").finalNewline === true, "marks and final newlines");
  const long = strictText(bytesOf("log/long-line.log")).split("\n").reduce((most, line) => (line.length > most.length ? line : most), "");
  expect(Buffer.byteLength(long) > 100 * 1024 && /[\ud800-\udbff]/.test(long.slice(9999, 10000)) && /[\udc00-\udfff]/.test(long.slice(10000, 10001)), "log/long-line.log: a line over 100 KB, an emoji across its 10,000th unit");
  for (const id of ["lock/package-lock.json", "lock/npm-shrinkwrap.json"]) expect(JSON.parse(strictText(bytesOf(id))).lockfileVersion === 3, `${id} is a lockfile of version 3`);
  expect(JSON.parse(strictText(bytesOf("lock/gallery.json"))).gallery === "workspace", "lock/gallery.json is a workspace marker");
  expect(has("web/dashboard/sales-dashboard.html", "style.css", "chart.js") && has("web/dashboard/chart.js", "data.json"), "the dashboard page names the siblings beside it");
  assert.deepEqual(problems, [], problems.join("\n"));
  return `${SAMPLES.length} samples, the committed bytes as made, README's table, .gitattributes, and what each note says`;
}

if (/(?:^|[\\/])(?:format-corpus-kit|run)\.mjs$/.test(process.argv[1] ?? "")) {
  const corpus = await corpusCheck();
  const judged = selfCheck();
  console.log(`Checked the formats corpus kit: ${corpus}; the judge: ${judged}. Counted as the plan's 4 asks: correct, refused, corrupt (the last none).`);
}
