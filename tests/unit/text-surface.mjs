import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { ChangeSet, EditorState, Text } from "@codemirror/state";
import { linesAlike, linesAnchored, shownText, strictText, textDigest, textLayout, unitsOfChanges, unitsProblem, withUnits } from "../../src/shared/text-units.mjs";
import { LINES_SAID, appendedTo, changeBetween, createTextSaver, followChanges, keptOver, lineEdits, lineRuns, linewise, readerFirst, runsTouched, withChanges } from "../../src/editor/page/text-view/saving.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { TEXT_PLUGINS, createFolderText, cutTail, longestLine } from "../../src/server/folder-text.mjs";
import { SURFACE_ENTRY, SURFACE_LANGUAGES, writeSurface } from "../../src/render/surface-build.mjs";
import { TEXT_LANGUAGE_NAMES } from "../../src/shared/surface-languages.mjs";
import { writeSharedAssets } from "../../src/render/pipeline.mjs";
import { createAppRoutes, sourceWatched, surfaceSources } from "../../src/server/app-routes.mjs";
import { kitPublicDirectory } from "../../src/shared/paths.mjs";
import { createPage } from "../../src/shared/pages.mjs";
import { internalWorkspace } from "../../src/shared/gallery-paths.mjs";
import { rngOf } from "../fixtures/formats/generate.mjs";
import { materialize, readSample, samplesOf } from "../fixtures/formats/index.mjs";
import { createTally, judgeWrite, unitEdits } from "./format-corpus-kit.mjs";

// The text surface (MF-3; docs/folders.md "Plain text"):
//   - the map between a file's text and the editor's (src/shared/text-units.mjs: textLayout, unitsOfChanges, unitsProblem): a
//     byte-order mark, every line ending (LF, CRLF, a lone CR, mixed, none at the end), characters beyond the BMP;
//   - the page's saver (src/editor/page/text-view/saving.mjs) against a server in memory: one batch at a time, a conflict never
//     resetting the reader's text (D11), keepMine and takeTheirs, a batch sent again answered from its receipt; held and busy
//     waited out (no card, longer waits up to 5 s), another program's append under unsent words merged (no card), and its
//     change of lines the reader did not change merged too (lineRuns, runsTouched: no card; the lines both changed a card that
//     says them, 保留我的 keeping the rest of theirs), a write taken in as the least change of each run of lines (followChanges:
//     the caret between two of them stays where it was);
//   - the routes of a folder's runtime (src/server/folder-text.mjs): the corpus's .txt and .log samples (tests/fixtures/formats/)
//     written through POST /__gallery/folder/text-edit, units straight and the editor's changes mapped, and the saver typing while
//     its batches are out, each write told correct, refused or corrupt (format-corpus-kit.mjs: never a silent corruption); the
//     versions kept and a restore putting a version's bytes back; a JSON's in its own test (MF-7: json-edits.mjs); a line past 1 MB, a file past 20 MB or
//     not UTF-8 read only (the bounds one byte either side: ./text-tiers.mjs); a batch's answer saying the text it left no longer edits handed to the page at once (onWritten, MF-7).

const BOM = String.fromCharCode(0xfeff);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- the map ----------
{
  const eolOf = (text) => textLayout(text).eol;
  assert.deepEqual(["a\nb\n", "a\r\nb\r\n", "a\rb\r", "a\nb\r\nc", "abc", ""].map(eolOf), ["lf", "crlf", "cr", "mixed", "none", "none"]);
  const layout = textLayout(`${BOM}一\r\n二\n三\r四`);
  assert.deepEqual([layout.bom, layout.shown, layout.lines], [true, "一\n二\n三\n四", 4]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((at) => layout.originOf(at)), [1, 2, 4, 5, 6, 7, 8, 9], "the shown text's places in the file's (the mark, CRLF's two)");
  assert.deepEqual([0, 2, 4, 6].map((at) => layout.lineAt(at)), [0, 1, 2, 3]);
  // A new line takes the ending of the line it is made in (a mixed file), the file's own (a uniform one), LF (none).
  const units = (text, changes) => unitsOfChanges(textLayout(text), changes);
  assert.equal(units("a\r\nb\nc", [{ from: 1, to: 1, text: "\nx" }]).text, "a\r\nx\r\nb\nc");
  assert.equal(units("a\r\nb\nc", [{ from: 3, to: 3, text: "\ny" }]).text, "a\r\nb\ny\nc");
  assert.equal(units("a\rb", [{ from: 1, to: 1, text: "\n" }]).text, "a\r\rb", "a lone CR file: CR");
  assert.equal(units("abc", [{ from: 3, to: 3, text: "\nd" }]).text, "abc\nd", "no line ending: LF, none added at the end");
  // The mark: typed before the first character, the mark stays first; the whole text replaced, the mark kept.
  assert.equal(units(`${BOM}abc`, [{ from: 0, to: 0, text: "X" }]).text, `${BOM}Xabc`);
  assert.equal(units(`${BOM}a\r\nb`, [{ from: 0, to: 3, text: "Z" }]).text, `${BOM}Z`);
  assert.equal(units(`${BOM}`, [{ from: 0, to: 0, text: "x\ny" }]).text, `${BOM}x\ny`, "only a mark: the first text after it");
  // A replacement across lines: the endings between go, the rest stay.
  assert.equal(units("一\r\n二\r\n三\r\n", [{ from: 1, to: 4, text: "Z" }]).text, "一Z三\r\n");
  // Beyond the BMP: a change around a pair writes it whole; one cutting a pair (CodeMirror never makes one) is refused, never half written.
  assert.equal(units("a😀b", [{ from: 1, to: 3, text: "😁" }]).text, "a😁b");
  assert.equal(units("a😀b", [{ from: 3, to: 3, text: "x" }]).text, "a😀xb");
  for (const change of [{ from: 2, to: 2, text: "x" }, { from: 2, to: 3, text: "" }, { from: 1, to: 2, text: "y" }]) assert.throws(() => units("a😀b", [change]), (error) => error.code === "UNFIT", JSON.stringify(change));
  // A deletion joining a CR and an LF into one CRLF never happens: the text after is what the editor shows.
  for (const [text, change] of [["a\rb\nc", { from: 2, to: 3, text: "" }], ["a\r\nb", { from: 1, to: 2, text: "" }], ["x\ry", { from: 2, to: 2, text: "\nz" }]]) {
    const layoutOf = textLayout(text);
    try {
      const made = unitsOfChanges(layoutOf, [change]);
      const shown = layoutOf.shown.slice(0, change.from) + change.text + layoutOf.shown.slice(change.to);
      assert.equal(shownText(made.text), shown, `${JSON.stringify(text)} ${JSON.stringify(change)}`);
    } catch (error) {
      assert.equal(error.code, "UNFIT", `refused, never written wrong: ${error.message}`);
    }
  }
  // Two changes side by side at one place (an insertion, then a range from it): the text as the editor makes it.
  assert.equal(units("abc", [{ from: 1, to: 1, text: "x" }, { from: 1, to: 2, text: "y" }]).text, "axyc");
  // A change across lines keeps each line's own ending (the review of MF-3, its fifth: 保留我的, 找回, a deletion taken back by
  // 撤销 before it was saved wrote every line in it with one ending): the lines alike keep theirs, a line changed in place its own,
  // lines put in that of the line before them; one taken to the end of its last line unless the next change begins on it.
  const F = "head\r\nkeep 1\nkeep 2\r\nkeep 3\ntail\r\n";
  assert.equal(units(F, [{ from: 0, to: 30, text: "HEAD\nkeep 1\nkeep 2\nkeep 3\nTAIL" }]).text, "HEAD\r\nkeep 1\nkeep 2\r\nkeep 3\nTAIL\r\n", "保留我的: the whole text");
  // A range that stops before the break of the line it ends in leaves that break outside it, its ending kept (the recheck of
  // MF-3, its eighth): the least change of a file with a line appended ("more", LF) to the reader's text gives TAIL that ending; cut
  // into whole lines first, as 保留我的 cuts it, TAIL takes tail's.
  assert.equal(units(`${F}more\n`, [{ from: 0, to: 35, text: "HEAD\nkeep 1\nkeep 2\nkeep 3\nTAIL" }]).text, "HEAD\r\nkeep 1\nkeep 2\r\nkeep 3\nTAIL\n", "a line appended outside taken away by a range before its break");
  assert.equal(units(`${F}more\n`, [{ from: 0, to: 4, text: "HEAD" }, { from: 26, to: 36, text: "TAIL\n" }]).text, "HEAD\r\nkeep 1\nkeep 2\r\nkeep 3\nTAIL\r\n", "cut into whole lines: TAIL keeps tail's");
  // A selection ending inside a line (or at its end) and fewer lines put over it, typed or pasted (the recheck's eighth): the line
  // the change ends in keeps its ending, every byte outside the selection as it was.
  assert.equal(units(F, [{ from: 2, to: 14, text: "X\nY" }]).text, "heX\r\nYep 2\r\nkeep 3\ntail\r\n", "a paste over a selection ending inside keep 2");
  assert.equal(units(F, [{ from: 2, to: 14, text: "\n" }]).text, "he\r\nep 2\r\nkeep 3\ntail\r\n", "Enter over it");
  assert.equal(units(F, [{ from: 5, to: 21, text: "\n" }]).text, "head\r\n\nep 3\ntail\r\n", "Enter over a selection from keep 1 into keep 3");
  assert.equal(units(F, [{ from: 0, to: 18, text: "X\nY" }]).text, "X\r\nY\r\nkeep 3\ntail\r\n", "a selection to the end of keep 2");
  assert.equal(units(F, [{ from: 2, to: 14, text: "X\nY\nZ" }]).text, "heX\r\nY\nZep 2\r\nkeep 3\ntail\r\n", "as many lines as it selected: each its own");
  // A line alike a line the change replaced keeps that line's ending, the last one too.
  assert.equal(units("a\r\nb\nc\r\nd\n", [{ from: 0, to: 5, text: "a\nX\nb" }]).text, "a\r\nX\r\nb\nd\n", "b alike: its own ending, not c's");
  // A line ending with a lone CR and two changes side by side (the recheck's eleventh): the first, taken to the end of its line,
  // ends in a CR; the LF the second puts right after it is written CRLF (the two stay two), never refused.
  {
    const made = units("\ra\n", [{ from: 0, to: 2, text: " \n" }, { from: 3, to: 3, text: "\n" }]);
    assert.deepEqual([made.shown, shownText(made.text), made.text], [" \n\n\n", " \n\n\n", " \r\r\r\n"]);
  }
  assert.equal(units(F, [{ from: 0, to: 30, text: "HEAD\nkeep 1\nnew\nkeep 2\nkeep 3\nTAIL" }]).text, "HEAD\r\nkeep 1\nnew\nkeep 2\r\nkeep 3\nTAIL\r\n", "a line put in: the ending of the line before it");
  assert.equal(units("a\r\nb\nc\r\nd\ne\r\n", [{ from: 2, to: 8, text: "b\nc\nd\n" }]).units.length, 0, "a deletion taken back before it was saved: nothing to write");
  assert.equal(units("a\r\nb\nc\r\nd", [{ from: 0, to: 3, text: "A\nB" }, { from: 3, to: 3, text: "!" }]).text, "A\r\nB!\nc\r\nd", "the next change on the line: not taken to its end");
  assert.equal(units("a\r\nb\nc\r\nd", [{ from: 0, to: 3, text: "A\nB" }, { from: 4, to: 5, text: "C" }]).text, "A\r\nB\nC\r\nd");
  // Random files of lines alike none (each its own text) with random endings, edited line by line (kept, changed, taken away, put
  // in), sent as the whole text replaced and as the least change (changeBetween, 保留我的's and 找回's): each line kept keeps its
  // ending; a file of one ending writes no other.
  {
    let seed = 0x5eed5;
    const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
    const ENDINGS = ["\n", "\r\n", "\r"];
    let serial = 0;
    for (let round = 0; round < 600; round++) {
      const kinds = random() < 0.25 ? [ENDINGS[Math.floor(random() * 3)]] : ENDINGS;
      const lines = Array.from({ length: 1 + Math.floor(random() * 30) }, () => ({ text: `line ${serial++}`, ending: kinds[Math.floor(random() * kinds.length)] }));
      const closed = random() < 0.7;
      if (!closed) lines[lines.length - 1].ending = "";
      const original = lines.map((line) => line.text + line.ending).join("");
      const next = [];
      if (random() < 0.15) next.push({ text: `put ${serial++}` });
      for (const line of lines) {
        const roll = random();
        if (roll >= 0.15) next.push(roll < 0.3 ? { text: `changed ${serial++}` } : { text: line.text, kept: line });
        if (random() < 0.15) next.push({ text: `put ${serial++}` });
      }
      const layoutOf = textLayout(original);
      const after = next.map((line) => line.text).join("\n") + (closed && next.length ? "\n" : "");
      const least = changeBetween(layoutOf.shown, after);
      for (const [form, changes] of [["whole", [{ from: 0, to: layoutOf.shown.length, text: after }]], ["least", least ? [{ from: least.from, to: least.to, text: least.insert }] : []]]) {
        const made = unitsOfChanges(layoutOf, changes);
        const parts = made.text.split(/(\r\n|\r|\n)/);
        const written = [];
        for (let at = 0; at < parts.length; at += 2) if (at < parts.length - 1 || parts[at]) written.push({ text: parts[at], ending: parts[at + 1] ?? "" });
        const label = `${form} ${JSON.stringify(original)} -> ${JSON.stringify(after)}: ${JSON.stringify(made.text)}`;
        assert.deepEqual(written.map((line) => line.text), next.map((line) => line.text), label);
        next.forEach((line, at) => {
          const last = at === next.length - 1 && !closed;
          if (line.kept && line.kept.ending && !last) assert.equal(written[at].ending, line.kept.ending, `${label}: ${line.text} keeps its ending`);
          if (kinds.length === 1 && !last) assert.equal(written[at].ending, kinds[0], `${label}: one ending`);
        });
      }
    }
    // A long file, a few lines changed, the whole text replaced: the lines between keep theirs.
    const long = Array.from({ length: 5000 }, (_, at) => `row ${at}${at % 3 ? "\n" : "\r\n"}`).join("");
    const edited = textLayout(long).shown.replace("row 10\n", "ROW 10\n").replace("row 4000\n", "row 4000\nnew\n");
    const made = unitsOfChanges(textLayout(long), [{ from: 0, to: textLayout(long).shown.length, text: edited }]);
    assert.equal(made.text, long.replace("row 10\n", "ROW 10\n").replace("row 4000\n", "row 4000\nnew\n"));
  }
  // The editor's own changes at random (the recheck of MF-3, its eighth and eleventh): short files of few letters (lines alike
  // often) with LF, CRLF and lone CR endings, one to three of CodeMirror's transactions composed as the saver composes them, each
  // a deletion, an insertion or a replacement anywhere. What is mapped reads back as the editor's text; a file of one ending writes
  // no other; and every line break no change took away keeps its ending (the bytes outside the selection as they were), but where
  // the line it ends is alike a line a change replaced and takes that line's, or it follows a CR it must not read as one with.
  // Refused (UNFIT) never, but where the editor's text begins with U+FEFF in a file with no mark.
  {
    const random = rngOf(83);
    const pick = (list) => list[Math.floor(random() * list.length)];
    const LETTERS = ["a", "b", "a", " ", "é", "中", "😀"];
    const PUTS = ["a", "b", "\n", "\n", "\n\n", "a\nb", "\r\n", "😁"];
    const counts = { mapped: 0, refused: 0 };
    for (let round = 0; round < 4000; round++) {
      const endings = random() < 0.3 ? [pick(["\n", "\r\n", "\r"])] : ["\n", "\r\n", "\r"];
      let original = random() < 0.1 ? BOM : "";
      for (let at = 0, size = Math.floor(random() * 24); at < size; at++) original += random() < 0.3 ? pick(endings) : pick(LETTERS);
      const layout = textLayout(original);
      let editor = EditorState.create({ doc: layout.shown });
      let composed = ChangeSet.empty(editor.doc.length);
      const place = (doc) => {
        let at = Math.floor(random() * (doc.length + 1));
        while (at > 0 && at < doc.length && /[\uDC00-\uDFFF]/.test(doc.sliceString(at, at + 1))) at--;
        return at;
      };
      for (let step = 0, steps = 1 + Math.floor(random() * 3); step < steps; step++) {
        const [a, b] = [place(editor.doc), place(editor.doc)].sort((x, y) => x - y);
        const roll = random();
        const spec = roll < 0.3 ? { from: a, to: b } : roll < 0.6 ? { from: a, insert: pick(PUTS) } : { from: a, to: b, insert: pick(PUTS) + (random() < 0.5 ? pick(PUTS) : "") };
        const transaction = editor.update({ changes: spec });
        composed = composed.compose(transaction.changes);
        editor = transaction.state;
      }
      const shown = editor.doc.toString();
      const changes = [];
      composed.iterChanges((fromA, toA, _fromB, _toB, inserted) => changes.push({ from: fromA, to: toA, text: inserted.toString() }));
      if (!changes.length) continue;
      const label = `${JSON.stringify(original)} ${JSON.stringify(changes)}`;
      let made;
      try {
        made = unitsOfChanges(layout, changes);
      } catch (error) {
        assert.equal(error.code, "UNFIT", label);
        assert.ok(!layout.bom && shown.startsWith(BOM), `refused: ${label}: ${error.message}`);
        counts.refused++;
        continue;
      }
      counts.mapped++;
      assert.deepEqual([made.shown, shownText(made.text), made.text.startsWith(BOM)], [shown, shown, layout.bom], label);
      const after = textLayout(made.text);
      if (["lf", "crlf", "cr"].includes(layout.eol) && after.eol !== "none") assert.equal(after.eol, layout.eol, `one ending: ${label} -> ${JSON.stringify(made.text)}`);
      const oldLines = layout.shown.split("\n");
      const newLines = shown.split("\n");
      const replaced = new Set();
      for (const { from, to } of changes) for (let line = layout.lineAt(from); line <= layout.lineAt(to); line++) replaced.add(`${oldLines[line]}\u0000${layout.endingOf(line)}`);
      for (let line = 0, at = 0; line < oldLines.length - 1; at += oldLines[line].length + 1, line++) {
        const lineBreak = at + oldLines[line].length;
        if (changes.some(({ from, to }) => from <= lineBreak && lineBreak < to)) continue; // taken away
        const now = editor.doc.lineAt(composed.mapPos(lineBreak, 1)).number - 1;
        const ending = after.endingOf(now);
        if (ending === layout.endingOf(line)) continue;
        const crBefore = ending === "\r\n" && layout.endingOf(line) === "\n" && made.text[after.originOf(editor.doc.line(now + 1).to) - 1] === "\r";
        const alike = replaced.has(`${newLines[now]}\u0000${ending}`);
        assert.ok(crBefore || alike, `the ending of line ${line} (outside every change) kept: ${label} -> ${JSON.stringify(made.text)}`);
      }
    }
    assert.ok(counts.mapped > 3000, JSON.stringify(counts));
  }
  // Time (the recheck of MF-3, its seventh): a megabyte of lines pasted, and a whole text of twenty thousand lines put over it as
  // 保留我的 does, each mapped in well under 200 ms (the pieces were grown into one string read at its end, seconds of the page).
  {
    const pasted = Array.from({ length: 22_000 }, (_, at) => `2026-12-11 10:00:${String(at % 60).padStart(2, "0")} INFO request ${at} handled in ${at % 97} ms`).join("\n").slice(0, 1_000_001);
    assert.equal(pasted.length, 1_000_001);
    let started = performance.now();
    const made = unitsOfChanges(textLayout("first line\r\n"), [{ from: 11, to: 11, text: pasted }]);
    const pasteMs = performance.now() - started;
    assert.equal(made.text, `first line\r\n${pasted.replace(/\n/g, "\r\n")}`);
    const lines = Array.from({ length: 20_000 }, (_, at) => `row ${at} ${"x".repeat(40)}`);
    const file = lines.map((line, at) => line + (at % 3 ? "\n" : "\r\n")).join("");
    const reader = lines.map((line, at) => (at % 997 ? line : line.toUpperCase())).join("\n") + "\n";
    started = performance.now();
    unitsOfChanges(textLayout(file), [{ from: 0, to: textLayout(file).shown.length, text: reader }]);
    const wholeMs = performance.now() - started;
    assert.ok(pasteMs < 200 && wholeMs < 200, `a megabyte pasted ${Math.round(pasteMs)} ms, a whole text ${Math.round(wholeMs)} ms`);
  }
  // A U+FEFF an edit puts first in the text of a file with no mark (the review of MF-3, its ninth: read back it is a mark, the map
  // refuses it and every edit after waited behind it): the surface takes it away in the same step (unmarkedText); elsewhere, in a
  // file with a mark, or the file's own text, as it is.
  {
    const surface = await import("../../src/editor/surface/index.mjs");
    const stateOf = (doc, bomless) => surface.EditorState.create({ doc, extensions: [surface.unmarkedText(() => bomless)] });
    const made = (doc, bomless, spec) => stateOf(doc, bomless).update(spec);
    assert.equal(made("abc\ndef\n", true, { changes: { from: 0, to: 0, insert: `${BOM}hello ` } }).state.doc.toString(), "hello abc\ndef\n", "pasted first");
    assert.equal(made(`a${BOM}bc\n`, true, { changes: { from: 0, to: 1 } }).state.doc.toString(), "bc\n", "the character before it deleted");
    assert.equal(made("abc", true, { changes: { from: 1, to: 1, insert: BOM } }).state.doc.toString(), `a${BOM}bc`, "not first: as typed");
    assert.equal(made("abc", false, { changes: { from: 0, to: 0, insert: BOM } }).state.doc.toString(), `${BOM}abc`, "a file with a mark");
    assert.equal(made("abc", true, { changes: { from: 0, to: 0, insert: BOM }, annotations: surface.fromFile.of(true) }).state.doc.toString(), `${BOM}abc`, "the file's own text");
    const list = [];
    made("abc\ndef\n", true, { changes: { from: 0, to: 0, insert: `${BOM}hello ` } }).changes.iterChanges((from, to, _fromB, _toB, inserted) => list.push({ from, to, text: inserted.toString() }));
    assert.equal(unitsOfChanges(textLayout("abc\ndef\n"), list).text, "hello abc\ndef\n", "its units written, none refused");
  }
  // The server's check of units (unitsProblem): out of order, out of range, inside a pair, the mark, inside CRLF.
  assert.equal(unitsProblem("abc", [{ start: 0, end: 1, text: "x" }]), null);
  for (const [text, list] of [["abc", []], ["abc", [{ start: 2, end: 1, text: "" }]], ["abc", [{ start: 0, end: 9, text: "" }]], ["abc", [{ start: 2, end: 2, text: "" }, { start: 1, end: 1, text: "x" }]],
    ["a😀", [{ start: 2, end: 2, text: "x" }]], [`${BOM}a`, [{ start: 0, end: 1, text: "" }]], ["a", [{ start: 0, end: 0, text: BOM }]], ["a\r\nb", [{ start: 2, end: 2, text: "x" }]],
    ["a\rb", [{ start: 2, end: 2, text: "\nx" }]], ["a", [{ start: 0, end: 0, text: "\uD800" }]]]) {
    assert.ok(unitsProblem(text, list), `refused: ${JSON.stringify(text)} ${JSON.stringify(list)}`);
  }
  assert.equal(await textDigest(`${BOM}ab😀\r\n`), createHash("sha256").update(`${BOM}ab😀\r\n`).digest("hex").slice(0, 16), "the page's hash the server's (its UTF-8 bytes')");
  assert.deepEqual([longestLine("ab\r\ncde\rf"), longestLine("一二\n😀a"), longestLine("é".repeat(10))], [3, 6, 20], "in UTF-8 bytes");
  assert.deepEqual(changeBetween("abc", "abc"), null);
  assert.deepEqual(changeBetween("a😀c", "a😁c"), { from: 1, to: 3, insert: "😁" }, "never half a pair");
  assert.deepEqual(Object.keys(TEXT_PLUGINS), ["text", "json", "yaml", "latex", "code"], "a LaTeX source and a code file are text files of the surface (their language by their name: tests/unit/format-describe.mjs)");
  assert.deepEqual([TEXT_PLUGINS.text.edit, TEXT_PLUGINS.json.edit, TEXT_PLUGINS.yaml.edit], [true, true, true], "MF-7: a JSON edits; MF-8: a YAML edits");
  assert.deepEqual([TEXT_PLUGINS.text.tree, TEXT_PLUGINS.json.tree, TEXT_PLUGINS.yaml.tree], [undefined, true, undefined], "a .json's tree (MF-7)");
  assert.equal(SURFACE_ENTRY, "surface/surface.js");
  assert.deepEqual(SURFACE_LANGUAGES, TEXT_LANGUAGE_NAMES, "the language chunks: the table's (src/shared/surface-languages.mjs; tests/unit/format-describe.mjs holds the rows and the loaders to it)");
  assert.deepEqual(SURFACE_LANGUAGES.slice(0, 2), ["lang-json", "lang-yaml"], "JSON's and YAML's among them");
  assert.deepEqual([TEXT_PLUGINS.text.language, TEXT_PLUGINS.json.language, TEXT_PLUGINS.yaml.language], [null, "lang-json", "lang-yaml"], "each its row's language");
}

// ---------- the saver, against a server in memory ----------
// A server of one file: its bytes, its version's source, the requests it answered (their receipts), and holds (an answer waits).
// Each read and each edit is of one text, as the route's are (src/server/folder-text.mjs state(): the text, its hash and its version
// of one read of the bytes; an edit checked and written under the file's lock): a read's text, version and hash taken at one moment
// (they were taken an await apart, and a line the test appended between gave the page the hash of a text with it and the text
// without it: the page took that hash for its own, the line's report then for the bytes it held, and the editor ended without the
// line: round 46 of the random round below, once under load, 2026-12-15; tests/probes/text-append-race.mjs); an edit checked
// again when the text changed while its hashes were worked out (no write between its check and its write, as the core checks the
// file again right before it renames: it was written into a text it never checked).
function memoryServer(original) {
  // `gate`: what the server answers a batch of the text it has instead of writing it (the route's 409 held, busy), or null.
  const server = { text: original, n: 1, receipts: new Map(), held: null, sends: 0, lost: 0, writes: 0, gate: null };
  const versionOf = async (text) => ({ source: `h:${await textDigest(text)}`, interpretation: "i", location: "l", grant: "g" });
  server.version = () => versionOf(server.text);
  server.send = async ({ version, request, base, units }) => {
    server.sends++;
    if (server.held) await server.held;
    const kept = server.receipts.get(request);
    if (kept) return { ...kept, again: true };
    let text;
    let now;
    do {
      text = server.text;
      now = await versionOf(text);
    } while (server.text !== text);
    let answer;
    let gated;
    if (version.source !== now.source || `h:${base}` !== now.source) answer = { ok: true, wrote: false, version: now, conflicts: [{ status: "conflict", reason: "changed" }] };
    else if (unitsProblem(text, units)) answer = { ok: true, wrote: false, version: now, conflicts: [{ status: "conflict", reason: "units" }] };
    else if ((gated = server.gate?.({ units }) ?? null)) return gated; // no receipt kept (the route keeps none of a held write)
    else {
      const written = withUnits(text, units);
      server.text = written;
      server.writes++;
      answer = { ok: true, wrote: true, version: await versionOf(written), conflicts: [] }; // the version of the bytes it wrote
      if (server.afterWrite) await server.afterWrite(); // written, its answer on its way (another write may come between)
    }
    server.receipts.set(request, answer);
    if (server.lost > 0) {
      server.lost--;
      return { ok: false, reason: "offline" };
    }
    return answer;
  };
  server.read = async () => {
    // Read now, answered once `readHeld` lets it (a slow answer: the page's main thread busy, a large file).
    const text = server.text;
    const version = await versionOf(text);
    const answer = { ok: true, text, version, sse: version.source.slice(2), editable: true, why: null, problem: null };
    if (server.readHeld) await server.readHeld;
    return answer;
  };
  return server;
}
// An editor of `original`'s shown text and its saver: { doc (the editor's text now), type(from, to, text), saver, adopted, paused }.
async function editorOf(server, { composing = () => false, ...options } = {}) {
  const state = { doc: Text.of(textLayout(server.text).shown.split("\n")), adopted: 0, appended: 0, paused: null, pauses: 0 };
  const saver = createTextSaver({
    original: server.text, hash: await textDigest(server.text), version: await server.version(), ChangeSet,
    send: (body) => server.send(body), read: () => server.read(), docText: () => state.doc.toString(), composing,
    onAdopt(shown) {
      const changes = followChanges(state.doc.toString(), shown); // as the page takes a write in
      if (changes.length) state.doc = ChangeSet.of(changes, state.doc.length).apply(state.doc);
      state.adopted++;
    },
    onAppend(changes) {
      state.doc = ChangeSet.of(changes, state.doc.length).apply(state.doc);
      state.appended++;
    },
    onPause: (paused) => { state.paused = paused; state.pauses += paused ? 1 : 0; },
    delay: 2, longest: 10, retry: [2, 4], ...options,
  });
  state.saver = saver;
  state.type = (from, to, text) => {
    const changes = ChangeSet.of([{ from, to, insert: text }], state.doc.length);
    state.doc = changes.apply(state.doc);
    saver.local(changes);
  };
  return state;
}
// Waits up to `ms` for editor `editor` to show server `server`'s file (a read still out once nothing is left to send); true once it does.
async function caughtUp(editor, server, ms = 2000) {
  const until = Date.now() + ms;
  const same = () => server.text.replace(/\r\n/g, "\n") === editor.doc.toString();
  while (!same() && Date.now() < until) await sleep(5);
  return same();
}
{
  // A read out when another program appends (round 46 of the random round below, seen once under load, its times fixed): the read's
  // text, version and hash of the bytes before the append (one read, as the route's), the append's report coming as its answer is
  // taken: the page reads again, the editor the file; the reader's word typed then written over the appended line, kept.
  const server = memoryServer("linea\nzz\n");
  const editor = await editorOf(server);
  editor.type(editor.doc.length, editor.doc.length, "253");
  assert.equal(await editor.saver.settled(2000), true);
  let release;
  server.readHeld = new Promise((resolve) => { release = resolve; });
  editor.saver.external("0000000000000000"); // a report of bytes the page does not hold (one out of order): read
  await sleep(5);
  server.text += "xxx\n";
  server.readHeld = null;
  release();
  await sleep(20);
  editor.saver.external(await textDigest(server.text));
  await sleep(20);
  editor.type(0, 0, "715");
  assert.equal(await editor.saver.settled(2000), true);
  assert.equal(await caughtUp(editor, server), true, `the editor the file: ${JSON.stringify([server.text, editor.doc.toString()])}`);
  assert.deepEqual([server.text, editor.doc.toString(), editor.pauses], ["715linea\nzz\n253xxx\n", "715linea\nzz\n253xxx\n", 0], "the appended line in the editor, the reader's word over it");
  assert.equal(editor.saver.state.hash, await textDigest(server.text), "the page knows the bytes the file holds");
  // The server in memory reads one text at a time: a line appended while a read works its hash out is none of that read's.
  const slow = memoryServer("a\n");
  const reading = slow.read();
  slow.text += "b\n";
  const fresh = await reading;
  assert.deepEqual([fresh.text, fresh.sse, fresh.version.source], ["a\n", await textDigest("a\n"), `h:${await textDigest("a\n")}`], "a read's text, hash and version of one moment");
}
{
  // Batches one at a time: typing on while one is out composes into the next; the file ends as the editor's text, its mark and CRLF kept.
  const server = memoryServer(`${BOM}一\r\n二\r\n`);
  const editor = await editorOf(server);
  let release;
  server.held = new Promise((resolve) => { release = resolve; });
  editor.type(1, 1, "A");
  await sleep(20);
  assert.equal(server.sends, 1, "the first batch out");
  for (const letter of "BCD") {
    editor.type(editor.doc.length, editor.doc.length, letter);
    await sleep(5);
  }
  assert.equal(server.sends, 1, "no second batch while one is out (D3)");
  server.held = null;
  release();
  assert.equal(await editor.saver.settled(2000), true);
  assert.equal(server.text, `${BOM}一A\r\n二\r\nBCD`, "the file the editor's text, its mark and CRLF kept");
  assert.equal(server.writes, 2, "two batches: the one out, then what was typed meanwhile");
  assert.equal(editor.saver.state.pending, false);

  // Another program's write while the reader has unsent words, on the line they changed too (and on others): never taken into the
  // editor as it is (D11), a conflict saying the line both changed; keepMine: the reader's line over the file's, what the other
  // program changed elsewhere kept (the LaTeX acceptance's third finding: its line elsewhere was gone from the file).
  editor.type(0, 0, "X");
  server.text = `${BOM}壹A\r\n二\r\nBCD外部`;
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.equal(editor.paused?.reason, "changed", "a conflict");
  assert.deepEqual(editor.paused?.lines, [[1, 1]], "the card says the line both changed, as the editor numbers it");
  assert.equal(editor.doc.toString(), "X一A\n二\nBCD", "the reader's text not reset");
  assert.equal(server.text, `${BOM}壹A\r\n二\r\nBCD外部`, "the other write not written over");
  await editor.saver.keepMine();
  await editor.saver.settled(2000);
  assert.equal(server.text, `${BOM}X一A\r\n二\r\nBCD外部`, "keepMine: the reader's line over the file's, the other program's changes elsewhere kept (the mark, the CRLF kept)");
  assert.equal(editor.doc.toString(), "X一A\n二\nBCD外部", "the editor the file");
  assert.equal(editor.paused, null);
  // keepMine when both changed every line: the reader's whole text over the file's, the least change.
  editor.type(0, 0, "Q");
  server.text = `${BOM}全换了\r\n`;
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.equal(editor.paused?.reason, "changed");
  await editor.saver.keepMine();
  await editor.saver.settled(2000);
  assert.equal(server.text, `${BOM}QX一A\r\n二\r\nBCD外部`, "the reader's text over the file's");
  assert.equal(editor.paused, null);
  // takeTheirs: the file's text in the editor, nothing written.
  editor.type(0, 0, "Y");
  server.text = `${BOM}全新\r\n`;
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.equal(editor.paused?.reason, "changed");
  const writes = server.writes;
  await editor.saver.takeTheirs();
  assert.deepEqual([editor.doc.toString(), server.text, server.writes, editor.paused], ["全新\n", `${BOM}全新\r\n`, writes, null], "takeTheirs: the file's text shown, nothing written");
  // Nothing unsent: another program's write taken in at once.
  server.text = `${BOM}全新\r\n又一行\r\n`;
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.equal(editor.doc.toString(), "全新\n又一行\n", "taken into the editor");
  // An answer lost on its way (the server wrote it): sent again under the same request, answered from its receipt, written once.
  server.lost = 1;
  const before = server.writes;
  editor.type(editor.doc.length, editor.doc.length, "尾");
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([server.text, server.writes - before], [`${BOM}全新\r\n又一行\r\n尾`, 1], "written once");
}
{
  // A batch's answer that says whether the text it left edits (MF-7's second recheck: a line past 100 KB typed or pasted): handed
  // to the page as it comes (onWritten), never held till the next read; an answer that says nothing of it handed nothing.
  const server = memoryServer("一\n");
  const send = server.send;
  let says = null;
  server.send = async (body) => ({ ...(await send(body)), ...(says ?? {}) });
  const written = [];
  const editor = await editorOf(server, { onWritten: (answer) => written.push(answer) });
  editor.type(1, 1, "a");
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual(written, [], "an answer that says nothing of it: nothing handed");
  says = { editable: false, why: "long-line", size: 120_004, tier: "edit", view: false };
  editor.type(2, 2, "b");
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual(written.map((answer) => [answer.editable, answer.why, answer.size]), [[false, "long-line", 120_004]], "handed at once, with its reason and size");
  assert.equal(server.text, "一ab\n");
}
{
  // An input method composing: another program's write waits for it; it ends with nothing unsent: taken in then.
  let composing = true;
  const server = memoryServer("一\n二\n");
  const editor = await editorOf(server, { composing: () => composing });
  server.text = "一\n二\n三\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(30);
  assert.deepEqual([editor.doc.toString(), editor.adopted], ["一\n二\n", 0], "not while composing");
  composing = false;
  editor.saver.composed();
  await sleep(30);
  assert.deepEqual([editor.doc.toString(), editor.adopted], ["一\n二\n三\n", 1], "taken once it ended");
  // Composing with words of its own: they never go while it composes; when it ends, the batch meets the write, on the line the
  // composition was on: a conflict.
  composing = true;
  editor.type(1, 1, "zh");
  await sleep(30);
  assert.equal(server.sends, 0, "nothing sent while composing");
  server.text = "壹\n二\n叁\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(30);
  assert.equal(editor.doc.toString(), "一zh\n二\n三\n", "not reset under the composition");
  editor.type(1, 3, "中");
  composing = false;
  editor.saver.composed();
  await sleep(40);
  assert.deepEqual([editor.paused?.reason, editor.doc.toString(), server.text], ["changed", "一中\n二\n三\n", "壹\n二\n叁\n"], "a conflict, the composed word kept, nothing written over");
  const left = editor.saver.unsaved();
  assert.deepEqual({ ...left, changes: null }, { base: await textDigest("一\n二\n三\n"), after: null, text: "一中\n二\n三\n", changes: null, sent: null, typed: null, first: left.first }, "what the page keeps in the browser when it goes (at once, no wait)");
  assert.equal(typeof left.first, "boolean", "where their words at the very end go over an append, as decided (the second round's #6)");
  assert.equal(withChanges(ChangeSet.fromJSON(left.changes), "一\n二\n三\n"), "一中\n二\n三\n", "its changes of the text it was of, kept with it (the recheck's #1)");
}
{
  // An append while an input method composes with words of its own: nothing put in the editor under the composition (D11); when it
  // ends, the batch meets the append and is put over it: no card, both written.
  let composing = true;
  const server = memoryServer("一\n二\n");
  const editor = await editorOf(server, { composing: () => composing });
  editor.type(1, 1, "zh");
  server.text = "一\n二\n三\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(30);
  assert.deepEqual([editor.doc.toString(), server.sends], ["一zh\n二\n", 0], "not while composing, nothing sent");
  editor.type(1, 3, "中");
  composing = false;
  editor.saver.composed();
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([editor.paused, editor.pauses, editor.doc.toString(), server.text, editor.appended], [null, 0, "一中\n二\n三\n", "一中\n二\n三\n", 1], "the append merged: no card, the composed word and the other program's line both in");
}
{
  // Another program appends while the reader's words wait (a log, an Agent's line at the end): no conflict. The appended text goes
  // into the editor where the file ended (before what the reader typed at the very end), their batch put over the file's new text
  // and written; every byte of the append and every line ending kept.
  const server = memoryServer(`${BOM}一\r\n二\r\n`);
  const editor = await editorOf(server);
  editor.type(1, 1, "改");
  editor.type(editor.doc.length, editor.doc.length, "尾");
  server.text += "追加1\r\n";
  editor.saver.external(await textDigest(server.text));
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([editor.paused, editor.pauses, editor.appended], [null, 0, 1], "no card: merged");
  assert.equal(server.text, `${BOM}一改\r\n二\r\n追加1\r\n尾`, "the reader's words in the middle and at the end, the appended line whole between");
  assert.equal(editor.doc.toString(), "一改\n二\n追加1\n尾", "the editor shows the file");
  assert.equal(editor.saver.state.hash, await textDigest(server.text), "the page knows the bytes it left");
  // A batch out when the append comes: refused as made of another text, put over it, sent again; what was typed meanwhile follows.
  let release;
  server.held = new Promise((resolve) => { release = resolve; });
  editor.type(0, 0, "A");
  await sleep(20);
  assert.equal(server.sends > 0 && editor.saver.state.saving, true, "a batch out");
  server.text += "追加2\r\n"; // written while the batch waits for its answer: the batch is of the text before it
  editor.type(1, 1, "B");
  server.held = null;
  release();
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([editor.paused, editor.pauses], [null, 0], "no card");
  assert.equal(server.text, `${BOM}AB一改\r\n二\r\n追加1\r\n尾追加2\r\n`, "both batches over the append (it continued the last line: no line ending of the reader's made up)");
  assert.equal(editor.doc.toString(), "AB一改\n二\n追加1\n尾追加2\n");
  // A line changed above the end, one the reader did not change: merged too (the next block). The line they typed on: the conflict.
  editor.type(0, 0, "C");
  server.text = server.text.replace("一", "壹");
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.equal(editor.paused?.reason, "changed", "no append, the reader's line: the conflict");
  assert.equal(server.text.startsWith(`${BOM}AB壹改\r\n二`), true, "nothing written over it");
}
{
  // Held (another program appended a moment ago: the route's 409 held for an edit of another length) and busy: no card, the batch
  // sent again after longer and longer waits (RETRY: 400 ms up to 5 s, never faster), the state saying what it waits for; written
  // once it is over. The waits counted on timers that run at once (settled()'s own limit, 9 s, as it is).
  const delays = [];
  const timers = { setTimeout: (run, ms) => { delays.push(ms); return setTimeout(run, ms > 5000 ? ms : 0); }, clearTimeout: (handle) => clearTimeout(handle) };
  for (const reason of ["held", "busy"]) {
    const server = memoryServer("一\n二\n");
    const editor = await editorOf(server, { timers, retry: undefined, delay: 1, longest: 1 });
    let holds = 8;
    const said = [];
    server.gate = () => (holds > 0 ? (holds--, said.push(editor.saver.state.waiting), { ok: false, reason }) : null);
    delays.length = 0;
    editor.type(1, 1, "改");
    assert.equal(await editor.saver.settled(9000), true);
    assert.deepEqual([server.text, server.writes, editor.paused, editor.pauses], ["一改\n二\n", 1, null, 0], `${reason}: written once it is over, no card`);
    assert.deepEqual(delays.filter((ms) => ms >= 400 && ms <= 5000), [400, 800, 1600, 3200, 5000, 5000, 5000, 5000], `${reason}: waits longer each time, at most 5 s`);
    assert.equal(said.slice(1).every((each) => each === reason), true, `${reason}: the state says what it waits for (${said})`);
    assert.deepEqual([editor.saver.state.waiting, editor.saver.state.retrying], [null, false], "over: nothing waited for");
  }
}
{
  // A log appended to all the while (a line every few ms) and held while it is: the reader's word in the middle never a card, never
  // lost; a read and a send at most once a wait (never a loop); once the appends stop and the hold is over, the word and every
  // appended line in the file, in order.
  const server = memoryServer("开头\n中间\n");
  const editor = await editorOf(server, { retry: [10, 20, 40] });
  let appending = true;
  let lines = 0;
  let quietAt = Infinity;
  const reads = server.read;
  let readCount = 0;
  server.read = async () => (readCount++, reads());
  server.gate = () => (Date.now() < quietAt + 60 ? { ok: false, reason: "held" } : null);
  const appender = (async () => {
    while (appending) {
      server.text += `行 ${++lines}\n`;
      editor.saver.external(await textDigest(server.text));
      await sleep(3);
    }
    quietAt = Date.now();
  })();
  await sleep(20);
  editor.type(1, 1, "改");
  await sleep(300);
  const during = { sends: server.sends, reads: readCount, pauses: editor.pauses, waiting: editor.saver.state.waiting, text: server.text };
  appending = false;
  await appender;
  assert.equal(await editor.saver.settled(4000), true);
  assert.deepEqual([during.pauses, editor.pauses, editor.paused], [0, 0, null], "never a card");
  assert.equal(during.text.includes("开改头"), false, "nothing written while it is appended to");
  assert.ok(during.sends <= 2 * (300 / 10) + 4 && during.reads <= 2 * (300 / 10) + 4, `sends and reads one a wait at most (${JSON.stringify(during)})`);
  const expected = `开改头\n中间\n${Array.from({ length: lines }, (_, at) => `行 ${at + 1}\n`).join("")}`;
  assert.equal(server.text, expected, "the word and every appended line, in order");
  assert.equal(editor.doc.toString(), expected, "the editor shows the file");
}
{
  // A file appended to faster than the page's round trip (a line before every answer): refused as made of another text twice
  // running, the page waits before it reads again (never a loop of reads and sends); once it stops, written, every line kept.
  const server = memoryServer("头\n");
  const editor = await editorOf(server, { retry: [10, 20, 40] });
  const send = server.send;
  let racing = true;
  let lines = 0;
  server.send = async (body) => {
    if (racing) server.text += `快 ${++lines}\n`;
    return send(body);
  };
  editor.type(0, 0, "改");
  // While it waits (refused so twice running): stuck as a hold is (the page keeps the reader's words in the browser, the top bar
  // says it waits: the recheck's #3), never a card.
  const seen = new Set();
  for (let at = 0; at < 40; at++) {
    await sleep(5);
    const { retrying, waiting } = editor.saver.state;
    if (retrying) seen.add(waiting);
  }
  const sends = server.sends;
  racing = false;
  assert.deepEqual([...seen], ["held"], "refused so twice running: retrying, waiting on a hold");
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([editor.saver.state.retrying, editor.saver.state.waiting], [false, null], "over: nothing waited for");
  assert.ok(sends <= 30, `a wait between refusals twice running (${sends} sends in 200 ms)`);
  const expected = `改头\n${Array.from({ length: lines }, (_, at) => `快 ${at + 1}\n`).join("")}`;
  assert.deepEqual([server.text, editor.doc.toString(), editor.pauses], [expected, expected, 0], "written once it stopped, every line kept, no card");
}
{
  // At random: another program appends lines (letters) while the reader types digits anywhere, the end included, now and then held.
  // Once quiet: the file the editor's text; its letters (the digits taken out) the first text and every append in order, nothing
  // lost or twice; as many digits as were typed; never a card.
  const random = rngOf(31);
  let merged = 0;
  for (let round = 0; round < 60; round++) {
    const eol = random() < 0.5 ? "\r\n" : "\n";
    const original = Array.from({ length: 1 + Math.floor(random() * 4) }, (_, at) => `line${"abc"[at % 3]}${eol}`).join("");
    const server = memoryServer(original);
    let holding = random() < 0.5;
    const gateRandom = rngOf(1000 + round); // its own: the steps' numbers the same whenever the server is asked
    server.gate = () => (holding && gateRandom() < 0.7 ? { ok: false, reason: "held" } : null);
    const editor = await editorOf(server);
    let appended = "";
    let typed = 0;
    for (let step = 0; step < 25; step++) {
      if (random() < 0.4) {
        const line = `${"xyz"[Math.floor(random() * 3)].repeat(1 + Math.floor(random() * 4))}${eol}`;
        appended += line;
        server.text += line;
        editor.saver.external(await textDigest(server.text));
      } else {
        const at = random() < 0.25 ? editor.doc.length : Math.floor(random() * (editor.doc.length + 1));
        const digits = String(Math.floor(random() * 1000));
        editor.type(at, at, digits);
        typed += digits.length;
      }
      await sleep(Math.floor(random() * 4));
    }
    holding = false;
    assert.equal(await editor.saver.settled(4000), true, `round ${round}: settled`);
    // settled() says no batch is out and nothing unsent; a read the last report asked may still be out (a confirmed batch's
    // report of the line appended meanwhile, read once it is confirmed): the editor the file once it is back, as the page does.
    // A report never read (a page that holds the hash of bytes it does not show) stays as it is: the assertion below says so.
    await caughtUp(editor, server);
    const label = `round ${round}: ${JSON.stringify({ original, appended, file: server.text, editor: editor.doc.toString() })}`;
    assert.deepEqual([editor.paused, editor.pauses], [null, 0], `never a card (${label})`);
    assert.equal(server.text.replace(/\r\n/g, "\n"), editor.doc.toString(), `the file the editor's text (${label})`);
    assert.equal(server.text.replace(/\d/g, ""), original + appended, `every byte of the first text and the appends, in order (${label})`);
    assert.equal((server.text.match(/\d/g) ?? []).length, typed, `every digit typed, once (${label})`);
    if (eol === "\r\n") assert.equal(/\r(?!\n)|(?<!\r)\n/.test(server.text), false, `CRLF alone (${label})`);
    merged += editor.appended;
  }
  assert.ok(merged >= 30, `appends merged under unsent words: ${merged}`);
}
{
  // A card waits while another program appends (the recheck's #0): the append goes into the editor under the card (the card stays,
  // what it waits on still the reader's alone); 再试一次 sends the reader's changes again over it, never the editor's whole text
  // written over the file's (S1: a refusal of another kind, a log appended to meanwhile; the lines appended all kept).
  const server = memoryServer("启动 服务\n读取 配置\n");
  const editor = await editorOf(server);
  let refusals = 1;
  server.gate = () => (refusals > 0 ? (refusals--, { ok: false, reason: "format", message: "不能改" }) : null);
  editor.type(8, 8, "X");
  await sleep(40);
  assert.equal(editor.paused?.reason, "format", "a refusal's card");
  for (const line of ["追加 1 中\n", "追加 2\n", "追加 3\n"]) {
    server.text += line;
    editor.saver.external(await textDigest(server.text));
    await sleep(15);
  }
  assert.deepEqual([editor.doc.toString(), editor.paused?.reason, editor.appended], ["启动 服务\n读取X 配置\n追加 1 中\n追加 2\n追加 3\n", "format", 3], "the appends in the editor, the card still there");
  assert.equal(server.text, "启动 服务\n读取 配置\n追加 1 中\n追加 2\n追加 3\n", "nothing written meanwhile");
  assert.equal(await editor.saver.retry(), true);
  assert.equal(await editor.saver.settled(2000), true);
  server.text += "追加 4\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(30);
  assert.deepEqual([server.text, editor.doc.toString(), editor.paused], ["启动 服务\n读取X 配置\n追加 1 中\n追加 2\n追加 3\n追加 4\n", "启动 服务\n读取X 配置\n追加 1 中\n追加 2\n追加 3\n追加 4\n", null], "再试一次: the reader's X over the appends, every appended line kept");
  // 再试一次 while the file was written otherwise (a line changed above the end): never written over, the conflict's card.
  refusals = 1;
  editor.type(0, 0, "Y");
  await sleep(40);
  assert.equal(editor.paused?.reason, "format");
  server.text = server.text.replace("服务", "服務");
  editor.saver.external(await textDigest(server.text));
  await sleep(20);
  const before = server.writes;
  assert.equal(await editor.saver.retry(), true);
  await sleep(20);
  assert.deepEqual([editor.paused?.reason, server.writes - before, server.text.startsWith("启动 服務")], ["changed", 0, true], "再试一次 never writes over another's change: the conflict's card");
  assert.equal(editor.doc.toString().startsWith("Y启动 服务"), true, "the reader's text not reset");
}
{
  // Truncated and written again longer, the same beginning (an append in the end: the recheck's #0, b8's Q5): the conflict's card
  // while the file is empty, the text it came back as put into the editor under the card; 保留我的 sends the reader's changes over
  // it, every appended line kept.
  const server = memoryServer("一\n二\n");
  const editor = await editorOf(server);
  editor.type(1, 1, "改");
  server.text = "";
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.equal(editor.paused?.reason, "changed", "the file emptied: the conflict");
  server.text = "一\n二\n三\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(30);
  assert.deepEqual([editor.doc.toString(), editor.paused?.reason], ["一改\n二\n三\n", "changed"], "written back longer: the rest in the editor, the card stays");
  await editor.saver.keepMine();
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([server.text, editor.paused], ["一改\n二\n三\n", null], "保留我的: the reader's word over it, the line appended kept");
}
{
  // Text made another by runs of whole lines (lineRuns), the least change of each (followChanges), the runs a reader's changes
  // touch (runsTouched): the pure parts of the merge and of a write taken in (the LaTeX acceptance of 2026-12-15, its first and
  // third findings).
  assert.deepEqual(lineRuns("a\nb\nc\n", "a\nB\nc\n"), [{ from: 2, to: 4, insert: "B\n", first: 1, last: 1 }], "a line changed: that line, its break with it");
  assert.deepEqual(lineRuns("a\nb\n", "a\nX\nb\n"), [{ from: 2, to: 2, insert: "X\n", first: 1, last: 0 }], "a line put in: before line 1, none replaced");
  assert.deepEqual(lineRuns("a\nb", "a\nb\nc"), [{ from: 2, to: 3, insert: "b\nc", first: 1, last: 1 }], "a last line with no break is alike only another last line");
  assert.deepEqual(lineRuns("same", "same"), [], "the same text: none");
  const lines = Array.from({ length: 120 }, (_, at) => (at % 10 === 0 ? `\\section{第 ${at / 10} 节}` : `第 ${at} 行的正文，含公式 $x_${at}$。`));
  const a = `${lines.join("\n")}\n`;
  const b = a.replace(`${lines[5]}\n`, "第 5 行被别的程序改了。\n").replace(`${lines[109]}\n`, "第 109 行也被改了。\n");
  const changes = followChanges(a, b);
  assert.equal(changes.length, 2, "two places far apart: two changes");
  assert.equal(ChangeSet.of(changes, a.length).apply(Text.of(a.split("\n"))).toString(), b, "they make the file's text");
  // The caret on line 62, column 8 (the reader typing there): over the two changes it stays on that line and column; over the
  // least change across both (what the page did before), it went to line 6, and the next key into the other program's line.
  const at = a.indexOf(lines[61]) + 8;
  const where = (state) => {
    const line = state.doc.lineAt(state.selection.main.head);
    return [line.number, state.selection.main.head - line.from];
  };
  const start = EditorState.create({ doc: a, selection: { anchor: at } });
  assert.deepEqual(where(start.update({ changes }).state), [62, 8], "followChanges: the caret where the reader left it");
  assert.notDeepEqual(where(start.update({ changes: changeBetween(a, b) }).state), [62, 8], "the least change across both moved it (the finding)");
  assert.deepEqual(followChanges("abc", "abc"), [], "the same text: none");
  assert.deepEqual(followChanges("one\ntwo\n", "one\ntwo!\n"), [{ from: 7, to: 7, insert: "!" }], "cut down to what differs in its line");
  // What a reader's changes touch: the lines they are on (a line break taken away joins two), lines put in between two lines of
  // one change; lines put in right before the line one begins in, and lines next to theirs, touch nothing.
  const base = "l0\nl1\nl2\nl3\n";
  const runsOf = (text) => lineRuns(base, text);
  const typed = (from, to, insert) => ChangeSet.of([{ from, to, insert }], base.length);
  const touched = (text, mine) => runsTouched(base, runsOf(text), mine).map(({ first, last }) => [first, last]);
  assert.deepEqual(touched("l0\nL1\nl2\nl3\n", typed(2, 2, "x")), [], "typed at the end of line 0, theirs line 1: none");
  assert.deepEqual(touched("l0\nL1\nl2\nl3\n", typed(4, 4, "x")), [[1, 1]], "typed on line 1, theirs line 1: touched");
  assert.deepEqual(touched("l0\nnew\nl1\nl2\nl3\n", typed(3, 3, "x")), [], "lines put in right before the line the reader typed at the start of: none (theirs go first)");
  assert.deepEqual(touched("l0\nnew\nl1\nl2\nl3\n", typed(2, 3, "")), [[1, 0]], "the reader joined lines 0 and 1, theirs put a line between: touched");
  assert.deepEqual(touched("l0\nl1\nL2\nl3\n", typed(3, 6, "")), [[2, 2]], "the reader took line 1 away with its break (to the start of line 2), theirs line 2: touched (more, never fewer)");
  assert.deepEqual(touched("l0\nL1\nl2\nl3\n", null), [], "no changes of the reader's: none");
  assert.equal(LINES_SAID >= 3, true);
}
{
  // The merge (the LaTeX acceptance's third finding, 2026-12-15: two places changed far apart, a card every time, and 保留我的
  // wrote the other program's line out of the file): another program changes lines the reader did not change while their words
  // wait: no card, theirs put into the editor where it goes (no step of the reader's undo), the reader's batch made again of the
  // file's new text and written; a CRLF file's endings kept, the byte-order mark too.
  const lines = Array.from({ length: 20 }, (_, at) => `line ${at}`);
  const server = memoryServer(`${BOM}${lines.join("\r\n")}\r\n`);
  const editor = await editorOf(server);
  const end10 = editor.doc.toString().indexOf("line 10") + "line 10".length;
  editor.type(end10, end10, "（读者）");
  server.text = server.text.replace("line 2\r\n", "line two\r\n").replace("line 17\r\n", "line 17 also\r\nline 17b\r\n");
  editor.saver.external(await textDigest(server.text));
  assert.equal(await editor.saver.settled(2000), true);
  const merged = `${BOM}${lines.join("\r\n").replace("line 2\r\n", "line two\r\n").replace("line 10", "line 10（读者）").replace("line 17\r\n", "line 17 also\r\nline 17b\r\n")}\r\n`;
  assert.deepEqual([server.text, editor.doc.toString(), editor.pauses, editor.appended], [merged, textLayout(merged).shown, 0, 1], "merged: no card, both in the file and the editor, the CRLF and the mark kept");
  assert.equal(editor.saver.state.hash, await textDigest(server.text), "the page knows the bytes it left");
  // A batch out when the write comes (refused as made of another text): put over it, sent again; what was typed meanwhile follows.
  let release;
  server.held = new Promise((resolve) => { release = resolve; });
  const end5 = editor.doc.toString().indexOf("line 5") + "line 5".length;
  editor.type(end5, end5, "A");
  await sleep(20);
  assert.equal(editor.saver.state.saving, true, "a batch out");
  server.text = server.text.replace("line 0\r\n", "line zero\r\n");
  editor.type(end5 + 1, end5 + 1, "B");
  server.held = null;
  release();
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([editor.pauses, server.text.startsWith(`${BOM}line zero\r\n`), server.text.includes("line 5AB\r\n"), editor.doc.toString() === textLayout(server.text).shown], [0, true, true, true], "the batch and what followed over the other write, no card");
  // Lines next to each other: the reader's line 4, theirs line 3 (no line between): merged.
  const end4 = editor.doc.toString().indexOf("line 4") + "line 4".length;
  editor.type(end4, end4, "C");
  server.text = server.text.replace("line 3\r\n", "line three\r\n");
  editor.saver.external(await textDigest(server.text));
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([editor.pauses, server.text.includes("line three\r\nline 4C\r\n")], [0, true], "lines next to each other: merged");
  // Lines put in right before the line the reader typed at the start of: merged, theirs before it (the reader's words stay on their line).
  const start7 = editor.doc.toString().indexOf("line 7");
  editor.type(start7, start7, "D");
  server.text = server.text.replace("line 7\r\n", "inserted\r\nline 7\r\n");
  editor.saver.external(await textDigest(server.text));
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([editor.pauses, server.text.includes("inserted\r\nDline 7\r\n")], [0, true], "theirs first, the reader's words on their own line");
  // The same line: the conflict, its card saying the line as the editor numbers it; nothing written over; Ctrl+Z still the reader's alone.
  const line9 = editor.doc.toString().split("\n").findIndex((line) => line === "line 9");
  const start9 = editor.doc.line(line9 + 1).from;
  editor.type(start9, start9, "E");
  const before = server.text;
  server.text = server.text.replace("line 9\r\n", "line nine\r\n");
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.deepEqual([editor.paused?.reason, editor.paused?.lines, server.text !== before && server.text.includes("line nine\r\n")], ["changed", [[line9 + 1, line9 + 1]], true], "the same line: the conflict, its line said");
  // 保留我的: the reader's line over theirs; theirs elsewhere (a line changed meanwhile, line 12) kept.
  server.text = server.text.replace("line 12\r\n", "line twelve\r\n");
  editor.saver.external(await textDigest(server.text));
  await sleep(30);
  await editor.saver.keepMine();
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([server.text.includes("Eline 9\r\n"), server.text.includes("line nine"), server.text.includes("line twelve\r\n"), editor.paused, editor.doc.toString() === textLayout(server.text).shown], [true, false, true, null, true], "保留我的: the line both changed the reader's, theirs elsewhere kept");
}
{
  // The review of the merge (2026-12-15): what another program changed told apart line by line (lineEdits: lines alike, alike
  // but for their indentation, most like each other, as many either side one for one), past the alignment's most differences too
  // (text-units.mjs linesAnchored); 保留我的 keeps every line of theirs the reader did not touch; a card says the lines whose
  // other program's changes go; the caret stays on its own line. Each case below was wrong before (keep.mjs, caret.mjs of the review).
  assert.deepEqual(lineEdits("a\npara\nc\n", "a\npara by agent\n\nnew paragraph 1\nnew paragraph 2\nc\n"), [
    { from: 6, to: 6, insert: " by agent", first: 1, last: 1 },
    { from: 7, to: 7, insert: "\nnew paragraph 1\nnew paragraph 2\n", first: 2, last: 1 },
  ], "a line reworded and lines put in after it: the line's least change, the lines put in apart");
  assert.deepEqual(lineEdits("a\nb\nc", "A\nb\nc\nappended"), [{ from: 0, to: 1, insert: "A", first: 0, last: 0 }, { from: 5, to: 5, insert: "\nappended", first: 3, last: 2, after: true }], "a last line with no break, lines put after it: that line no part of it");
  assert.deepEqual(lineEdits("{\n\"c\": 3\n}\n", "{\n  \"c\": 30\n}\n"), [{ from: 2, to: 2, insert: "  ", first: 1, last: 1 }, { from: 8, to: 8, insert: "0", first: 1, last: 1 }], "indented again and changed: two changes of the line");
  assert.deepEqual(lineEdits("same", "same"), []);
  {
    // Random texts of few lines, changed at random line by line: the edits make the other text, in order and apart.
    const random = rngOf(20261215);
    const pick = (list) => list[Math.floor(random() * list.length)];
    for (let round = 0; round < 400; round++) {
      const words = ["alpha", "beta", "  gamma", "delta x", "", "\\section{x}", "epsilon", "beta"];
      const a = Array.from({ length: 1 + Math.floor(random() * 8) }, () => pick(words));
      const b = [];
      for (const line of a) {
        const roll = random();
        if (roll < 0.15) continue;
        if (roll < 0.3) b.push(pick(words));
        else if (roll < 0.4) b.push(`  ${line}!`);
        else b.push(line);
        if (random() < 0.15) b.push(pick(words));
      }
      const [x, y] = [a.join("\n") + (random() < 0.5 ? "\n" : ""), b.join("\n") + (random() < 0.5 ? "\n" : "")];
      const edits = lineEdits(x, y);
      let at = 0;
      for (const edit of edits) {
        assert.ok(edit.from >= at && edit.to >= edit.from, `in order and apart: ${JSON.stringify([x, y, edits])}`);
        at = edit.to;
      }
      assert.equal(ChangeSet.of(edits.map(({ from, to, insert }) => ({ from, to, insert })), x.length).apply(Text.of(x.split("\n"))).toString(), y, JSON.stringify([x, y]));
    }
  }
  // Past the alignment's most differences (256): cut at the lines that stand once on either side, each part aligned by itself.
  const many = Array.from({ length: 1000 }, (_, at) => (at % 7 === 0 ? `see \\cite{k${at}} here` : `line ${at}`));
  const cited = `${many.join("\n")}\n`;
  const citep = cited.replaceAll("\\cite{", "\\citep{");
  assert.equal(linesAlike(cited.split("\n"), citep.split("\n")).length, 6, "linesAlike past 256: the lines after the last change alone (none between told)");
  assert.equal(linesAnchored(cited.split("\n"), citep.split("\n")).length, 1001 - 143, "linesAnchored: every line alike paired");
  const edits143 = lineEdits(cited, citep);
  assert.deepEqual([edits143.length, edits143.some((edit) => edit.whole)], [143, false], "143 lines changed: 143 changes, none whole");
  // The caret, followed (nothing unsent): on a line none changed among 130 changed it stays (it went to line 1 from 129 on); on a
  // line indented again it stays on its word.
  const caretOver = (a, b, at) => {
    const state = EditorState.create({ doc: a, selection: { anchor: at } });
    const next = state.update({ changes: followChanges(a, b) }).state;
    const line = next.doc.lineAt(next.selection.main.head);
    return [line.number, next.selection.main.head - line.from];
  };
  assert.deepEqual(caretOver(cited, citep, cited.indexOf("line 501") + 4), [502, 4], "130 lines changed elsewhere: the caret where it was");
  assert.deepEqual(caretOver("{\n\"a\": 1,\n\"b\": 2,\n\"c\": 3\n}\n", "{\n  \"a\": 1,\n  \"b\": 2,\n  \"c\": 30\n}\n", 22), [4, 6], "three lines next to each other indented again: the caret on its line and word");
  // At a line's start, lines put in right there: the caret after them, on its own line (surface followSelection); on the empty
  // last line, a line appended: on the new last line; going on with a last line with no break, an append after it: where it was.
  const { followSelection } = await import("../../src/editor/surface/index.mjs");
  const caretAfter = (a, b, at) => {
    const state = EditorState.create({ doc: a, selection: { anchor: at } });
    const set = state.changes(followChanges(a, b));
    const selection = followSelection(state, set);
    const next = state.update({ changes: set, ...(selection ? { selection } : {}) }).state;
    const line = next.doc.lineAt(next.selection.main.head);
    return [line.number, next.selection.main.head - line.from, line.text];
  };
  assert.deepEqual(caretAfter("one\ntwo\nthree\nfour\n", "one\ntwo\nAGENT LINE\nthree\nfour\n", 8), [4, 0, "three"], "a line put in before the caret's: the caret on its own line");
  assert.deepEqual(caretAfter("one\ntwo\n", "one\ntwo\nAGENT LINE\n", 8), [4, 0, ""], "the empty last line, a line appended: the caret on the empty last line still");
  assert.deepEqual(caretAfter("one\ntwo", "one\ntwo\nAGENT", 7), [2, 3, "two"], "the end of a last line with no break: where it was");
  assert.deepEqual(caretAfter("one\ntwo\nthree\n", "one\ntwo\nthree!\n", 9), [3, 1, "three!"], "nothing put in at the caret: CodeMirror's mapping");
  {
    const state = EditorState.create({ doc: "one\ntwo\n", selection: { anchor: 4, head: 7 } });
    assert.equal(followSelection(state, state.changes({ from: 4, insert: "X\n" })), null, "a selection: CodeMirror's mapping (its start after what is put in at it)");
  }

  // The saver: the same through 保留我的 (the review's keep.mjs).
  const settle = async (base, edit, theirs) => {
    const server = memoryServer(base);
    const editor = await editorOf(server, { delay: 5 });
    edit(editor);
    server.text = theirs;
    editor.saver.external(await textDigest(theirs));
    await sleep(60);
    const card = editor.paused;
    if (card) {
      await editor.saver.keepMine();
      await editor.saver.settled(2000);
    }
    return { card, file: server.text, editor };
  };
  // K1: the reader's line reworded by the other program too, a paragraph put in after it: the card says that line alone; 保留我的
  // the reader's line, the paragraph kept (it was gone, the card saying what the other program changed elsewhere stays).
  let got = await settle("a\npara\nc\n", (editor) => editor.type(6, 6, "X"), "a\npara by agent\n\nnew paragraph 1\nnew paragraph 2\nc\n");
  assert.deepEqual([got.card?.lines, got.file, got.editor.paused], [[[2, 2]], "a\nparaX\n\nnew paragraph 1\nnew paragraph 2\nc\n", null], "K1");
  // K2: theirs lines 2, 3 and 4, the reader's line 3: the card line 3; 保留我的 keeps their 2 and 4.
  got = await settle("a\nb\nc\nd\ne\n", (editor) => editor.type(5, 5, "X"), "a\nB2\nC2\nD2\ne\n");
  assert.deepEqual([got.card?.lines, got.file], [[[3, 3]], "a\nB2\ncX\nD2\ne\n"], "K2");
  // K3: a last line with no break the reader goes on with, theirs line 1 and a line appended: merged, no card, the reader's words
  // on their line before the appended one.
  got = await settle("a\nb\nc", (editor) => editor.type(5, 5, "X"), "A\nb\nc\nappended");
  assert.deepEqual([got.card, got.file, got.editor.doc.toString()], [null, "A\nb\ncX\nappended", "A\nb\ncX\nappended"], "K3");
  // K4: the reader took the last line break away, theirs appended two lines: the card; 保留我的 keeps them (the line break back).
  got = await settle("a\nb\n", (editor) => editor.type(3, 4, ""), "a\nb\nappended 1\nappended 2\n");
  assert.deepEqual([got.card?.reason, got.file, got.editor.doc.toString()], ["changed", "a\nb\nappended 1\nappended 2\n", "a\nb\nappended 1\nappended 2\n"], "K4");
  // K5: theirs 143 lines, none the reader's: merged, no card (a card of lines 1–995, 保留我的 taking back all 143).
  const at501 = cited.indexOf("line 501") + 8;
  got = await settle(cited, (editor) => editor.type(at501, at501, "X"), citep);
  assert.deepEqual([got.card, got.file === citep.replace("line 501\n", "line 501X\n")], [null, true], "K5");
  // And one of the 143 the reader's: the card says it alone; 保留我的 keeps the other 142.
  const at504 = cited.indexOf("see \\cite{k504}");
  got = await settle(cited, (editor) => editor.type(at504, at504, "Y"), citep);
  assert.deepEqual([got.card?.lines, got.file.split("\\citep{").length - 1, got.file.includes("Ysee \\cite{k504} here\n")], [[[505, 505]], 142, true], "K5, the reader's line one of theirs");
  // More lines both changed than a card says: the first LINES_SAID, and how many more.
  const eight = Array.from({ length: 30 }, (_, at) => `l${at}`);
  const spread = `${eight.join("\n")}\n`;
  const server = memoryServer(spread);
  const editor = await editorOf(server, { delay: 60, longest: 60 });
  for (let line = 0; line < LINES_SAID + 2; line++) {
    const end = editor.doc.line(3 * line + 1).to;
    editor.type(end, end, "r");
  }
  server.text = eight.map((line, at) => (at % 3 === 0 ? `${line}T` : line)).join("\n") + "\n"; // every third line: the reader's eight and two more
  editor.saver.external(await textDigest(server.text));
  await sleep(150);
  assert.deepEqual([editor.paused?.reason, editor.paused?.lines?.length, editor.paused?.more], ["changed", LINES_SAID, 2], "the first LINES_SAID lines said, two more counted");
  assert.deepEqual(editor.paused.lines[0], [1, 1]);
}
{
  // A card waits (a refusal: format) and another program changes a line the reader did not: put under their changes, the card
  // stays; 再试一次 writes theirs over it. Written on the line they changed meanwhile: 再试一次 never writes over it, the conflict's card.
  const server = memoryServer("一\n二\n三\n");
  let refusals = 1;
  const send = server.send;
  server.send = async (body) => (refusals > 0 ? (refusals--, { ok: false, reason: "format", message: "格式" }) : send(body));
  const editor = await editorOf(server);
  editor.type(1, 1, "X");
  await sleep(40);
  assert.equal(editor.paused?.reason, "format");
  server.text = "一\n二\n叁\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(30);
  assert.deepEqual([editor.doc.toString(), editor.paused?.reason, server.text], ["一X\n二\n叁\n", "format", "一\n二\n叁\n"], "theirs in the editor, the card still there, nothing written");
  assert.equal(await editor.saver.retry(), true);
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([server.text, editor.paused], ["一X\n二\n叁\n", null], "再试一次: both");
  refusals = 1;
  editor.type(0, 0, "Y");
  await sleep(40);
  server.text = "壹X\n二\n叁\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(20);
  assert.equal(await editor.saver.retry(), true);
  await sleep(20);
  assert.deepEqual([editor.paused?.reason, editor.paused?.lines, server.text], ["changed", [[1, 1]], "壹X\n二\n叁\n"], "再试一次 never writes over theirs on the reader's line: the conflict's card");
}
{
  // A file ending in a lone CR appended to with an LF first (the two one CRLF now: the recheck's #0): no conflict, the reader's
  // words put over it; their changes taking that line break away: the conflict (their break would take the append's).
  const server = memoryServer("a\r");
  const editor = await editorOf(server);
  editor.type(0, 0, "X");
  server.text = "a\r\nb\r\n";
  editor.saver.external(await textDigest(server.text));
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([server.text, editor.doc.toString(), editor.pauses], ["Xa\r\nb\r\n", "Xa\nb\n", 0], "merged: no card");
  const cut = memoryServer("a\r");
  const other = await editorOf(cut);
  other.type(1, 2, "");
  cut.text = "a\r\nb";
  other.saver.external(await textDigest(cut.text));
  await sleep(40);
  assert.deepEqual([other.paused?.reason, cut.text, other.doc.toString()], ["changed", "a\r\nb", "a"], "the line break taken away: the conflict, nothing written over");
}
{
  // The reader going on with the last line of a text that does not end with a line break when a log appends there: their words
  // before the append (the recheck's #5 (b)); a text that ends with one: theirs after it (a new line, the log's line first).
  assert.deepEqual([readerFirst("abc"), readerFirst("abc\n"), readerFirst("")], [true, false, false]);
  for (const [original, at, tail, expected] of [["abc", 3, "\nlog\n", "abcZ\nlog\n"], ["abc\n", 4, "log\n", "abc\nlog\nZ"]]) {
    const server = memoryServer(original);
    const editor = await editorOf(server);
    editor.type(at, at, "Z");
    server.text += tail;
    editor.saver.external(await textDigest(server.text));
    assert.equal(await editor.saver.settled(2000), true);
    assert.deepEqual([server.text, editor.doc.toString(), editor.pauses], [expected, expected, 0], JSON.stringify(original));
  }
}
{
  // The second round's #3: the reader took away the line break an append comes after (an LF file): the conflict, never their
  // deletion joining their last line with the appended one.
  const server = memoryServer("a\nb\n");
  const editor = await editorOf(server);
  editor.type(3, 4, "");
  server.text = "a\nb\nc\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.deepEqual([editor.paused?.reason, server.text, editor.doc.toString()], ["changed", "a\nb\nc\n", "a\nb"], "#3: the conflict, nothing written over");
}
{
  // #6: where the reader's words at the very end go is decided once, as they begin them (a line of their own begun on an empty last
  // line: after an append), kept over every append until they are confirmed: an Agent's block cut mid-line, appended in two
  // writes, never split by them.
  const server = memoryServer("a\n");
  const editor = await editorOf(server);
  let release = null;
  const hold = () => (server.held = new Promise((resolve) => { release = resolve; }));
  hold();
  editor.type(2, 2, "R");
  await sleep(20);
  assert.equal(server.sends, 1, "the batch out, its answer held");
  server.text += "BLO";
  editor.saver.external(await textDigest(server.text));
  let open = release;
  hold();
  open(); // refused (another text): put over the append, sent again, held again
  await sleep(40);
  assert.deepEqual([server.sends, editor.doc.toString()], [2, "a\nBLOR"], "#6: the first half of the block, the reader's R after it");
  server.text += "CK\n";
  editor.saver.external(await textDigest(server.text));
  open = release;
  server.held = null;
  open();
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([server.text, editor.doc.toString(), editor.pauses], ["a\nBLOCK\nR", "a\nBLOCK\nR", 0], "#6: the block whole, the reader's line after it");
}
{
  // #9: a card's choice that finds the file busy (an append cut inside a character, the server away) says so on the card and is
  // made again by itself once the file reads.
  const server = memoryServer("one\ntwo\n");
  const editor = await editorOf(server, { retry: [5, 10] });
  editor.type(0, 0, "X");
  server.text = "ONE\ntwo\n"; // the line the reader typed on: the conflict
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.equal(editor.paused?.reason, "changed");
  const read = server.read;
  let busy = true;
  server.read = async () => (busy ? { ok: false, reason: "busy" } : read());
  assert.equal(await editor.saver.choose(() => editor.saver.keepMine()), "busy");
  assert.deepEqual([editor.paused?.reason, editor.paused?.waiting], ["changed", "busy"], "#9: the card says the file is being written");
  await sleep(40);
  assert.deepEqual([editor.paused?.waiting, server.text], ["busy", "ONE\ntwo\n"], "#9: asked again, still busy, nothing written");
  busy = false;
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([server.text, editor.paused], ["Xone\ntwo\n", null], "#9: done by itself once the file reads");
  // Another choice made meanwhile: the first asks no more.
  editor.type(0, 0, "Y");
  server.text = "XONE\ntwo\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  busy = true;
  assert.equal(await editor.saver.choose(() => editor.saver.keepMine()), "busy");
  const reads = { n: 0 };
  server.read = async () => (reads.n++, busy ? { ok: false, reason: "busy" } : read());
  assert.equal(await editor.saver.choose(() => editor.saver.retry()), "busy");
  busy = false;
  await sleep(60);
  assert.deepEqual([editor.paused?.reason, server.text], ["changed", "XONE\ntwo\n"], "#9: 再试一次 the last choice: the conflict's card again, never 保留我的");
}
{
  // Kept words over the file as it is now (keptOver, the recheck's #1): the same text, their whole text; that text appended to,
  // their changes put over it (the append kept); anything else, or no changes kept, their whole text over the file's (the card says so).
  const base = "一\r\n二\r\n";
  const was = textLayout(base);
  const reader = ChangeSet.of([{ from: 1, insert: "改" }, { from: was.shown.length, insert: "尾" }], was.shown.length);
  const entry = { base: await textDigest(base), text: withChanges(reader, was.shown), changes: reader.toJSON() };
  const over = async (text) => {
    const layout = textLayout(text);
    const fit = await keptOver(entry, layout, await textDigest(text), ChangeSet);
    return [fit.mode, fit.changes ? withChanges(fit.changes, layout.shown) : null];
  };
  assert.deepEqual(await over(base), ["same", null]);
  assert.deepEqual(await over(`${base}追加\r\n`), ["append", "一改\n二\n追加\n尾"], "their changes over the append (the line appended kept; typed at the end of a text ending in a break: after it)");
  assert.deepEqual(await over("一\r\n贰\r\n"), ["changed", null]);
  assert.deepEqual(await over("一\r\n"), ["changed", null]);
  assert.deepEqual((await keptOver({ ...entry, changes: undefined }, textLayout(`${base}x`), await textDigest(`${base}x`), ChangeSet)).mode, "changed", "no changes kept: changed");
  assert.deepEqual((await keptOver({ ...entry, text: "别的" }, textLayout(`${base}x`), await textDigest(`${base}x`), ChangeSet)).mode, "changed", "its changes not its text: changed");
  // A lone CR the text ended with, made a CRLF by the append; the reader going on with a last line that has no break.
  const cr = textLayout("a\r");
  const crReader = ChangeSet.of([{ from: 0, insert: "X" }], cr.shown.length);
  const crFit = await keptOver({ base: await textDigest("a\r"), text: "Xa\n", changes: crReader.toJSON() }, textLayout("a\r\nb"), await textDigest("a\r\nb"), ChangeSet);
  assert.deepEqual([crFit.mode, withChanges(crFit.changes, "a\nb")], ["append", "Xa\nb"]);
  const tailReader = ChangeSet.of([{ from: 3, insert: "Z" }], 3);
  const tailFit = await keptOver({ base: await textDigest("abc"), text: "abcZ", changes: tailReader.toJSON() }, textLayout("abc\nlog"), await textDigest("abc\nlog"), ChangeSet);
  assert.deepEqual([tailFit.mode, withChanges(tailFit.changes, "abc\nlog")], ["append", "abcZ\nlog"]);
  assert.deepEqual(appendedTo(textLayout("a\r"), "a\r\nb")?.fused, true);
}
{
  // The second round of the recheck, its #2: a batch out as the page went, kept apart (`sent` of `base`, `typed` of `after`). The
  // file holding the batch, appended to since: what was typed after it alone over the append, never the batch's words twice.
  const base = "line1\nline2\n";
  const after = "line1\nline2\nNOTE\n";
  const sent = ChangeSet.of([{ from: 12, insert: "NOTE\n" }], 12);
  const typed = ChangeSet.of([{ from: 14, to: 16 }], 17);
  const entry = { base: await textDigest(base), after: await textDigest(after), text: "line1\nline2\nNO\n", sent: sent.toJSON(), typed: typed.toJSON() };
  const fitOver = async (file, kept = entry) => {
    const layout = textLayout(file);
    const fit = await keptOver(kept, layout, await textDigest(file), ChangeSet);
    return [fit.mode, fit.changes ? withChanges(fit.changes, layout.shown) : null];
  };
  assert.deepEqual(await fitOver(`${after}app1\n`), ["append", "line1\nline2\nNO\napp1\n"], "#2: landed and appended to, the typed words alone over it");
  assert.deepEqual(await fitOver(`${after}app1\n`, { ...entry, after: null }), ["append", "line1\nline2\nNO\napp1\n"], "#2: the bytes it leaves not known as the page went: made of base by the batch");
  assert.deepEqual(await fitOver(after), ["same", null], "#2: the file the batch's bytes: their whole text");
  assert.deepEqual(await fitOver(`${base}app1\n`), ["append", "line1\nline2\napp1\nNO\n"], "#2: not landed: the batch and the typed words over the append");
  assert.deepEqual(await fitOver("line0\nline2\nNOTE\napp1\n"), ["changed", null], "#2: neither");
  const top = ChangeSet.of([{ from: 0, insert: "TOP " }], 17);
  assert.deepEqual(await fitOver(`${after}app1\n`, { ...entry, text: "TOP line1\nline2\nNOTE\n", typed: top.toJSON() }), ["append", "TOP line1\nline2\nNOTE\napp1\n"], "#2: a word typed at the top after it: the batch's line never twice");
  // #3: the reader took away the line break the appended text comes after: changed (their change would take the append's break).
  const cut = ChangeSet.of([{ from: 3, to: 4 }], 4);
  assert.deepEqual(await fitOver("a\nb\nc\n", { base: await textDigest("a\nb\n"), text: "a\nb", changes: cut.toJSON() }), ["changed", null], "#3: the break before the append taken away");
  // #6: where the reader's words at the very end go, as decided when they began them (`first`), else as the text they were of says.
  const mid = ChangeSet.of([{ from: 5, insert: "R" }], 5);
  const midEntry = { base: await textDigest("a\nBLO"), text: "a\nBLOR", changes: mid.toJSON() };
  assert.deepEqual(await fitOver("a\nBLOCK\n", { ...midEntry, first: false }), ["append", "a\nBLOCK\nR"], "#6: as decided (a line of their own begun on an empty last line)");
  assert.deepEqual(await fitOver("a\nBLOCK\n", midEntry), ["append", "a\nBLORCK\n"], "#6: none decided: going on with the last line");
}
{
  // The reader's whole text over another (保留我的, 找回, the put-back as a page opens): a line they never touched keeps its own
  // ending, lines deleted around it (linewise, the recheck's #10): changes of whole lines, the lines alike none of them (linesAlike).
  const putOver = (file, editor) => {
    const layout = textLayout(file);
    const changes = linewise(layout.shown, editor, layout);
    assert.equal(ChangeSet.of(changes, layout.shown.length).apply(Text.of(layout.shown.split("\n"))).toString(), editor, JSON.stringify([file, editor]));
    return unitsOfChanges(layout, changes.map(({ from, to, insert }) => ({ from, to, text: insert }))).text;
  };
  const file = "L0-中文\r\nL1-same\r\nL2-same\nL3-中文\r\nL4-same";
  const layout = textLayout(file);
  const editor = "L1-same\nL3-中文\nL4-same";
  assert.equal(putOver(file, editor), "L1-same\r\nL3-中文\r\nL4-same", "L1 keeps its CRLF");
  const plain = changeBetween(layout.shown, editor);
  assert.equal(unitsOfChanges(layout, [{ from: plain.from, to: plain.to, text: plain.insert }]).text, "L1-same\nL3-中文\r\nL4-same", "the least change alone: L1 given L2's LF (the review's example)");
  // 保留我的 over a file a line was appended to ("more", LF) since: the least change ends before more's break and gave TAIL its LF
  // (the recheck's eighth, text-units' own case); cut into whole lines, TAIL keeps tail's CRLF and more goes with its break.
  const F = "head\r\nkeep 1\nkeep 2\r\nkeep 3\ntail\r\n";
  assert.equal(putOver(`${F}more\n`, "HEAD\nkeep 1\nkeep 2\nkeep 3\nTAIL\n"), "HEAD\r\nkeep 1\nkeep 2\r\nkeep 3\nTAIL\r\n", "保留我的: TAIL keeps tail's CRLF");
  assert.equal(putOver(F, "HEAD\nkeep 1\nkeep 2\nkeep 3\nTAIL\n"), "HEAD\r\nkeep 1\nkeep 2\r\nkeep 3\nTAIL\r\n");
  assert.equal(putOver("a\r\nL\nL\r\nb\n", "a\nL\nb\n"), "a\r\nL\nb\n", "two lines alike, one deleted: one of them kept whole");
  assert.equal(putOver("a\r\nb\r\nc", "X\nY\nc"), "X\r\nY\r\nc", "a last line alike: its bytes as they are");
  assert.equal(putOver("x\r\ny\n", "x\ny"), "x\r\ny", "a last line no longer ending in a break");
  assert.equal(putOver("x\r\ny\nz", "x\ny\nz\n"), "x\r\ny\nz\n", "a last line given a break: the line before its ending");
  assert.deepEqual(linewise("a\nb\n", "ab\n"), [changeBetween("a\nb\n", "ab\n")], "one line break taken (two lines joined): as it is");
  assert.deepEqual(linewise("a\nb\nc\nd", "ad"), [{ from: 0, to: 7, insert: "ad" }], "no line alike: the lines all replaced");
  assert.deepEqual(linewise("a\nb\nc\nd\n", "a\nd\n"), [{ from: 2, to: 6, insert: "" }], "lines deleted: whole lines");
  assert.equal(linewise("x", "x"), null);
}
{
  // The second round's #0: a hundred and fifty thousand lines alike between two that differ (the first and the last): Myers' path
  // kept a pair at a time, no stack overflow (linesAlike, linewise, unitsOfChanges' endings).
  const middle = Array.from({ length: 150_000 }, (_, k) => `line ${k % 7}`);
  const a = ["first", ...middle, "last"];
  const b = ["FIRST", ...middle, "LAST"];
  const pairs = linesAlike(a, b);
  assert.deepEqual([pairs.length, pairs[0], pairs.at(-1)], [150_000, [1, 1], [150_000, 150_000]], "#0: linesAlike");
  const [aText, bText] = [a.join("\n"), b.join("\n")];
  const changes = linewise(aText, bText);
  assert.equal(changes.length, 2, "#0: linewise, two whole lines");
  assert.equal(ChangeSet.of(changes, aText.length).apply(Text.of(a)).toString(), bText);
  assert.equal(unitsOfChanges(textLayout(a.join("\r\n")), [{ from: 0, to: aText.length, text: bText }]).text, b.join("\r\n"), "#0: unitsOfChanges, every line's CRLF kept");
}
{
  // #0: 保留我的 whose changes cannot be made (a throw): nothing taken half way, pressed again the same; the page's changes always
  // of the text it holds (own() of state.layout.shown); the whole lines not made, the least change taken, 再试一次 makes them.
  let throwing = 0;
  const Stub = {
    of: (...args) => {
      if (throwing > 0) {
        throwing--;
        throw new RangeError("Maximum call stack size exceeded");
      }
      return ChangeSet.of(...args);
    },
    empty: (length) => ChangeSet.empty(length),
    fromJSON: (json) => ChangeSet.fromJSON(json),
  };
  const server = memoryServer("one\ntwo\n");
  const editor = await editorOf(server, { ChangeSet: Stub });
  const agree = () => {
    const own = editor.saver.own();
    return !own || own.length === editor.saver.state.layout.shown.length;
  };
  editor.type(0, 0, "X");
  server.text = "ONE\ntwo\n"; // the line the reader typed on: the conflict
  editor.saver.external(await textDigest(server.text));
  await sleep(40);
  assert.equal(editor.paused?.reason, "changed");
  for (const press of [1, 2]) {
    throwing = 2;
    assert.equal(await editor.saver.keepMine(), true);
    assert.deepEqual([editor.paused?.reason, agree(), server.text, editor.saver.state.hash], ["unfit", true, "ONE\ntwo\n", await textDigest("one\ntwo\n")], `#0: not made (${press}): paused, the page's state as it was`);
  }
  throwing = 1;
  assert.equal(await editor.saver.keepMine(), true);
  assert.deepEqual([editor.paused?.reason, agree(), editor.saver.state.hash], ["unfit", true, await textDigest("ONE\ntwo\n")], "#0: the least change made: taken with the file's text");
  assert.equal(await editor.saver.retry(), true);
  assert.equal(await editor.saver.settled(2000), true);
  assert.deepEqual([server.text, editor.doc.toString(), editor.paused], ["Xone\ntwo\n", "Xone\ntwo\n", null], "#0: 再试一次 writes the reader's text");
  // Changes of another length than the text the page holds (never expected): never sent, paused unfit.
  const other = memoryServer("abc");
  const lone = await editorOf(other);
  lone.saver.local(ChangeSet.of([{ from: 0, insert: "x" }], 9));
  await sleep(30);
  assert.deepEqual([lone.paused?.reason, other.sends], ["unfit", 0], "#0: flush never maps changes of another text");
}
{
  // A read answered late (MF-3's review #8): never taken once something happened since it was asked.
  // C: another program writes W and then the file back as it was; W's read comes back after the second report: dropped.
  const server = memoryServer("one\ntwo\n");
  const editor = await editorOf(server);
  const original = server.text;
  let release;
  server.readHeld = new Promise((resolve) => { release = resolve; });
  server.text = "one\ntwo\nW\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(10);
  server.text = original;
  editor.saver.external(await textDigest(server.text)); // the bytes the page holds: nothing to take, but W's read is stale now
  server.readHeld = null;
  release();
  await sleep(30);
  assert.deepEqual([editor.doc.toString(), editor.adopted, editor.saver.state.hash], [original, 0, await textDigest(original)], "C: W's late read never taken");
  // A: the same, and the reader types and saves before W's read comes back: their words stay, the page knows its own bytes.
  server.readHeld = new Promise((resolve) => { release = resolve; });
  server.text = "one\ntwo\nW\n";
  editor.saver.external(await textDigest(server.text));
  await sleep(10);
  server.text = original;
  editor.saver.external(await textDigest(server.text));
  editor.type(3, 3, " MINE");
  assert.equal(await editor.saver.settled(2000), true);
  assert.equal(server.text, "one MINE\ntwo\n");
  server.readHeld = null;
  release();
  await sleep(30);
  assert.deepEqual([editor.doc.toString(), editor.saver.state.hash], ["one MINE\ntwo\n", await textDigest("one MINE\ntwo\n")], "A: the reader's saved words kept, W's late read dropped");
  // Reports out of order while a batch is out (another write's first, the page's own last): the file read once confirmed.
  server.afterWrite = async () => {
    server.afterWrite = null;
    const own = await textDigest(server.text);
    server.text = `${server.text}外部\n`;
    editor.saver.external(await textDigest(server.text));
    editor.saver.external(own);
  };
  editor.type(0, 0, ">");
  assert.equal(await editor.saver.settled(2000), true);
  await sleep(40);
  assert.deepEqual([editor.doc.toString(), server.text], [">one MINE\ntwo\n外部\n", ">one MINE\ntwo\n外部\n"], "the other write taken in though its report came before the page's own");
}
{
  // The reader's undo across the file's text taken in (MF-3's review #12; src/editor/surface/index.mjs stepRanges).
  const { EditorState, Compartment, Transaction: Tr, fromFile, undoSteps, stepRanges, touchesSteps, slidRange, forgetting, undo, undoDepth } = await import("../../src/editor/surface/index.mjs");
  const steps = new Compartment();
  let state = EditorState.create({ doc: "a\nL\nb\n", extensions: [undoSteps(steps)] });
  const run = (spec) => { state = state.update(spec).state; };
  const undoNow = () => undo({ state, dispatch: (transaction) => { state = transaction.state; } });
  const fileChange = (change) => {
    const touched = touchesSteps(state, change.from, change.to ?? change.from, change.insert ?? "");
    run({ changes: change, annotations: [fromFile.of(true), Tr.addToHistory.of(false)] });
    return touched;
  };
  // The reader deletes "L\n"; another program writes it back where it was: their step touches it, so the steps go.
  run({ changes: { from: 2, to: 4 }, userEvent: "delete" });
  assert.equal(state.doc.toString(), "a\nb\n");
  assert.equal(fileChange({ from: 2, to: 2, insert: "L\n" }), true, "the file's change touches the reader's step");
  for (const spec of forgetting(steps)) run(spec);
  assert.deepEqual([undoDepth(state), undoNow(), state.doc.toString()], [0, false, "a\nL\nb\n"], "their undo starts again: no line twice");
  // Elsewhere: the reader types at the top, a line appended at the end: mapped, Ctrl+Z takes their word alone.
  run({ changes: { from: 0, insert: "X" }, userEvent: "input.type" });
  assert.equal(fileChange({ from: state.doc.length, insert: "c\n" }), false, "an append far from the reader's step");
  assert.deepEqual([undoNow(), state.doc.toString()], [true, "a\nL\nb\nc\n"], "the reader's word undone, the file's line kept");
  // The reader chose the file's text (载入磁盘上的版本): their steps go whatever it touched.
  run({ changes: { from: 0, insert: "Y" }, userEvent: "input.type" });
  for (const spec of forgetting(steps)) run(spec);
  assert.deepEqual([undoDepth(state), state.field(stepRanges).length], [0, 0], "forgotten, and where their steps stood");

  // The recheck of MF-3, its fourth and ninth. `reader(doc, specs)`: a fresh editor of `doc`, the reader's own changes made (each
  // its own step); `external(change)` the file's change taken in as replace() takes it (forgotten when it touches their steps);
  // `undoAll()` every Ctrl+Z, the texts it gives.
  const reader = (doc, specs) => {
    state = EditorState.create({ doc, extensions: [undoSteps(steps)] });
    for (const spec of specs) run({ ...spec, annotations: [Tr.time.of((clock += 1000))] });
  };
  let clock = 1;
  const external = (change) => {
    const touched = fileChange(change);
    if (touched) for (const spec of forgetting(steps)) run(spec);
    return touched;
  };
  const undoAll = () => {
    const texts = [];
    while (undoNow()) texts.push(state.doc.toString());
    return texts;
  };
  // #4 A: the reader's X saved at the top, Y typed at the end not yet sent; a line appended where the file ended, before Y (the
  // saver's rebase): no touch, Ctrl+Z takes Y, then X, the appended line kept.
  reader("line1\nline2\n", [{ changes: { from: 0, insert: "X" }, userEvent: "input.type" }, { changes: { from: 13, insert: "Y" }, userEvent: "input.type" }]);
  assert.equal(external({ from: 13, insert: "app1\n" }), false, "#4 A: text put right before what the reader typed touches nothing");
  assert.deepEqual(undoAll(), ["Xline1\nline2\napp1\n", "line1\nline2\napp1\n"], "#4 A: their words undone one by one, the appended line kept");
  // #4 B: "Y\n" saved, then appended after (onAdopt's least change, right at the end of their words): no touch either.
  reader("line1\nline2\n", [{ changes: { from: 0, insert: "X" }, userEvent: "input.type" }, { changes: { from: 13, insert: "Y\n" }, userEvent: "input.type" }]);
  assert.equal(external(changeBetween(state.doc.toString(), `${state.doc}app1\n`)), false, "#4 B: text put right after what the reader typed touches nothing");
  assert.deepEqual(undoAll(), ["Xline1\nline2\napp1\n", "line1\nline2\napp1\n"], "#4 B");
  // Text put strictly inside what they typed: CodeMirror's undo takes out their characters alone.
  reader("xx", [{ changes: { from: 2, insert: "abc" }, userEvent: "input.type" }]);
  assert.equal(external({ from: 3, insert: "ZZ" }), false, "text put inside what they typed touches nothing");
  assert.deepEqual(undoAll(), ["xxZZ"], "their characters taken out, the file's kept");
  // A line appended where the reader took a word away at the end (a place their undo puts it back at: CodeMirror would put it
  // after the line): touched, and so is one put a line away when it slides onto that place (the line break alike).
  reader("one\nnote", [{ changes: { from: 7, to: 8 }, userEvent: "delete.backward" }]);
  assert.equal(external({ from: 7, insert: "\napp1" }), true, "text put where the reader took text away");
  reader("one\nnot\n", [{ changes: { from: 4, to: 7, insert: "NOT" }, userEvent: "input.type" }]);
  assert.equal(external({ from: 8, insert: "app1\n" }), false, "a line appended that slides onto the end of a selection typed over: not what it replaced (the second round's #1)");
  assert.deepEqual(undoAll(), ["one\nnot\napp1\n"], "its undo kept: the word put back, the line appended kept");
  // The second round's #1: a change slid onto a place the reader took text away at from elsewhere touches it only where it puts
  // back there what they took away. B: a word taken out of a line of a log that repeats one line, the line appended at its end
  // (slid up to that word's line): their undo kept. A, C: the line itself (a blank one) taken out and appended alike: that line
  // written back to the letter, touched (docs/folders.md says so).
  const L = "INFO heartbeat\n";
  reader(L.repeat(20), [{ changes: { from: 35, to: 44 }, userEvent: "delete" }]);
  assert.equal(external(changeBetween(state.doc.toString(), `${state.doc}${L}`)), false, "B: a word taken away, a line alike appended: untouched");
  assert.deepEqual(undoAll(), [L.repeat(21)], "B: the word back, the appended line kept");
  reader(L.repeat(20), [{ changes: { from: 30, to: 45 }, userEvent: "delete" }]);
  assert.equal(external(changeBetween(state.doc.toString(), `${state.doc}${L}`)), true, "A: the line taken away, the same line appended: touched");
  reader(`title\n${"\n".repeat(10)}`, [{ changes: { from: 8, to: 9 }, userEvent: "delete" }]);
  assert.equal(external(changeBetween(state.doc.toString(), `${state.doc}\n`)), true, "C: a blank line taken away, one appended: touched");
  // Keys taken away one after another at one place (Backspace) are one place, their text in order: the line taken so is that line.
  reader(L.repeat(20), Array.from({ length: 15 }, (_, k) => ({ changes: { from: 44 - k, to: 45 - k }, userEvent: "delete.backward" })));
  assert.deepEqual(state.field(stepRanges).map(([from, to, cut, taken]) => [from, to, cut, taken]), [[30, 30, true, L]]);
  assert.equal(external(changeBetween(state.doc.toString(), `${state.doc}${L}`)), true, "A by Backspace: touched");
  reader(L.repeat(20), Array.from({ length: 9 }, () => ({ changes: { from: 35, to: 36 }, userEvent: "delete.forward" })));
  assert.deepEqual(state.field(stepRanges)[0][3], "heartbeat", "Delete: the text in order");
  // Two places merged into one: what was taken away not known, touched as before.
  reader(L.repeat(20), [{ changes: { from: 35, to: 44 }, userEvent: "delete" }, { changes: { from: 30, to: 36 }, userEvent: "delete" }]);
  assert.equal(state.field(stepRanges)[0][3], null, "merged: not known");
  assert.equal(external(changeBetween(state.doc.toString(), `${state.doc}${L}`)), true, "merged: touched");
  // A selection typed over (a replacement): what it replaced written back at either end of it touches; a line appended far away not.
  reader("line1\nline2\nline3\n", [{ changes: { from: 6, to: 11, insert: "Y" }, userEvent: "input.type" }]);
  assert.equal(touchesSteps(state, 6, 6, "line2"), true, "replaced text written back before what was typed over it");
  assert.equal(touchesSteps(state, 7, 7, "line2"), true, "and after it");
  assert.equal(external({ from: state.doc.length, insert: "app1\n" }), false, "a line appended two lines further");
  assert.deepEqual(undoAll(), ["line1\nline2\nline3\napp1\n"], "the replacement undone, the appended line kept");
  // #9: a line deleted next to a line alike, written back by another program (the least change puts it after the line alike):
  // slid, it is where the reader deleted, so their steps go; the same with a blank line deleted between blank lines.
  reader("a\nL\nL\nb\n", [{ changes: { from: 2, to: 4 }, userEvent: "delete" }]);
  assert.deepEqual(changeBetween(state.doc.toString(), "a\nL\nL\nb\n"), { from: 4, to: 4, insert: "L\n" });
  assert.equal(external(changeBetween(state.doc.toString(), "a\nL\nL\nb\n")), true, "#9: a line alike written back touches the deletion");
  assert.deepEqual([undoAll(), state.doc.toString()], [[], "a\nL\nL\nb\n"], "#9: Ctrl+Z puts no third line");
  reader("head\n\n\ntail\n", [{ changes: { from: 5, to: 6 }, userEvent: "delete.backward" }]);
  assert.equal(external(changeBetween(state.doc.toString(), "head\n\n\ntail\n")), true, "#9: a blank line written back");
  assert.deepEqual([undoAll(), state.doc.toString()], [[], "head\n\n\ntail\n"], "#9: no fourth blank line");
  // The other way: the reader puts in a line alike its neighbour, another program writes the file back without it (its least change
  // takes the line after): slid, it takes away what the reader typed.
  reader("a\nL\nb\n", [{ changes: { from: 2, insert: "L\n" }, userEvent: "input.type" }]);
  assert.equal(external(changeBetween(state.doc.toString(), "a\nL\nb\n")), true, "a line alike taken away by the file");
  assert.deepEqual([undoAll(), state.doc.toString()], [[], "a\nL\nb\n"], "no line lost to Ctrl+Z");
  // slidRange: the places a change may stand among letters alike.
  assert.deepEqual(slidRange("a\nL\nb\n", 4, 4, "L\n"), [1, 4]);
  assert.deepEqual(slidRange("a\nL\nL\nb\n", 4, 6, ""), [1, 6]);
  assert.deepEqual(slidRange("abc", 1, 2, "x"), [1, 2], "a least replacement does not slide");
  assert.deepEqual(slidRange("Xline1\nline2\nY", 13, 13, "app1\n"), [12, 13]);
}
{
  // What the page keeps in the browser (src/editor/page/text-view/kept.mjs; MF-3's review #2, #7, #11, #13, #14), on a storage
  // of `quota` characters (keys and values, as the browser counts them) that refuses a write past it, as localStorage does.
  const { createKeptStore, KEPT_FOR, KEPT_PREFIX } = await import("../../src/editor/page/text-view/kept.mjs");
  const storageOf = (quota = 5_240_000) => {
    const map = new Map();
    const used = () => [...map].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    return {
      map,
      off: false,
      get: (key) => map.get(key) ?? null,
      set(key, value) {
        if (this.off) return false;
        const before = map.get(key);
        if (used() - (before === undefined ? 0 : key.length + before.length) + key.length + value.length > quota) return false;
        map.set(key, value);
        return true;
      },
      remove: (key) => void map.delete(key),
      keys: () => [...map.keys()],
    };
  };
  let clock = 1_000_000;
  const tick = () => { clock += 5000; };
  // A page's store, the open pages asked (its own and those of `open`), as a page does when it opens.
  const storeOf = async (storage, slug, page, open = []) => {
    const store = createKeptStore({ storage, slug, page, now: () => clock, liveness: async () => [page, ...open] });
    await store.refreshAlive();
    return store;
  };
  const texts = (store) => store.visible().map((item) => item.entry.text);

  // #2, #11: a large ASCII log three times over a quota of about 5.24 million: the newest kept, the oldest going for it (the
  // browser refusing it: only then), and the file's page told when it opens next (the recheck's #6).
  {
    const storage = storageOf();
    const big = (round) => `R${round}-${"x".repeat(1_900_000)}`;
    for (const round of [1, 2, 3]) {
      tick();
      const page = await storeOf(storage, "log", `p${round}`);
      assert.ok(page.keep("left", { text: big(round) }), `round ${round} stored: room made for the newest`);
    }
    const reader = await storeOf(storage, "log", "reader");
    assert.deepEqual(texts(reader).map((text) => text.slice(0, 3)), ["R3-", "R2-"], "the oldest gone for the newest, the one it left room for kept");
    assert.deepEqual(reader.goneNote(), { n: 1, at: clock }, "what went told to the file's page (为腾地方…)");
    reader.dismissGone();
    assert.equal(reader.goneNote(), null, "知道了: no more");
  }
  // #7: what may not go (another file's crash buffer) fills the quota: the newest refused (null), the older one never thrown away for it.
  {
    const storage = storageOf(100_000);
    const page = await storeOf(storage, "a", "p1");
    tick();
    assert.ok(page.keep("taken", { text: "older words" }));
    storage.set("gallery-edit:other:pending:tab", "z".repeat(99_000));
    tick();
    const refused = page.keep("taken", { text: "n".repeat(5000) });
    assert.equal(refused, null, "the browser would not keep it: said (null)");
    assert.deepEqual(texts(page), ["older words"], "the older one not thrown away in vain");
    storage.off = true;
    assert.equal(page.keep("taken", { text: "x" }), null, "storage off: nothing");
    storage.off = false;
    tick();
    const kept = page.keep("taken", { text: "fits" });
    assert.ok(kept, "room again: kept");
  }
  {
    // Storage that refuses every write (off): nothing taken away for it.
    const storage = storageOf();
    const other = await storeOf(storage, "b", "gone");
    assert.ok(other.keep("left", { text: "B's words" }));
    tick();
    storage.off = true;
    assert.equal((await storeOf(storage, "a", "p")).keep("taken", { text: "A".repeat(50) }), null);
    assert.equal(storage.map.size, 1, "the other file's entry kept");
  }
  {
    // Full to the last character (not even an empty probe fits), one entry of a closed page among it: it goes, the words kept.
    const storage = storageOf(20_000);
    const gone = await storeOf(storage, "b", "gone");
    assert.ok(gone.keep("left", { text: "b".repeat(3000) }));
    const used = () => [...storage.map].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    storage.set("gallery-edit:other:pending:tab", "z".repeat(20_000 - used() - "gallery-edit:other:pending:tab".length));
    assert.equal(used(), 20_000);
    tick();
    const page = await storeOf(storage, "a", "p");
    const kept = page.keep("left", { text: "the reader's words" });
    assert.ok(kept, "stored, room made");
    assert.deepEqual(kept.gone, ["gallery-text-kept:b:gone:left"]);
  }
  // #13: a page's "left" entry is its own until it closes: never shown to it, taken away once its words are in the file.
  {
    const storage = storageOf();
    const page = await storeOf(storage, "a", "p1");
    page.keep("left", { base: "h0", text: "一\n二乙\n" });
    assert.deepEqual(texts(page), [], "the page's own left words: not its card's");
    assert.equal(page.hasLeft(), true);
    page.forgetLeft();
    assert.equal(page.hasLeft(), false, "taken away once saved");
    page.keep("left", { base: "h0", text: "一\n二乙\n" });
    page.keep("left", { base: "h0", text: "一\n二乙丙\n" });
    assert.equal([...storage.map.keys()].filter((key) => key.startsWith(KEPT_PREFIX)).length, 1, "one left entry a page, written over");
    // Another page opening while it is open sees nothing of it; once it closed, its words.
    const next = await storeOf(storage, "a", "p2", ["p1"]);
    assert.deepEqual(texts(next), [], "another open page's words: not shown");
    const after = await storeOf(storage, "a", "p3");
    assert.deepEqual(texts(after), ["一\n二乙丙\n"], "closed: shown");
  }
  // MF-7's recheck #4: a JSON page's text's "left" and its tree's, each its own (both kept when both wait), the tree's a moment
  // older (the text's comes first once the page is gone), neither going to make room for the other, each taken away alone.
  {
    const storage = storageOf(40_000);
    const page = await storeOf(storage, "j", "p1");
    tick();
    assert.ok(page.keep("left", { base: "h0", text: "the text's mending" }));
    assert.ok(page.keep("left", { base: "h0", text: '{"a": "the tree words"}' }, { part: "tree" }));
    assert.equal([...storage.map.keys()].filter((key) => key.startsWith(KEPT_PREFIX)).length, 2, "two entries: the text's and the tree's");
    assert.deepEqual(texts(page), [], "neither the page's card's while it is open");
    assert.equal(page.keep("left", { base: "h0", text: "x".repeat(39_900) }, { part: "tree" }), null, "no room but the text's own: refused, the text's kept");
    assert.ok(storage.map.has("gallery-text-kept:j:p1:left"), "the text's left still there");
    tick();
    const after = await storeOf(storage, "j", "p2");
    assert.deepEqual(texts(after), ["the text's mending", '{"a": "the tree words"}'], "once gone: the text's first, then the tree's");
    page.forgetLeft("tree");
    assert.deepEqual(texts(await storeOf(storage, "j", "p3")), ["the text's mending"], "the tree's taken away alone");
    page.keep("left", { base: "h0", text: "tree again" }, { part: "tree" });
    page.forgetLeft();
    assert.deepEqual(texts(await storeOf(storage, "j", "p4")), ["tree again"], "the text's taken away alone");
  }
  // #14: put back or dropped by its key; another open page's entry never taken away to make room.
  {
    const storage = storageOf(60_000);
    tick();
    const a = await storeOf(storage, "a", "tabA", ["tabB"]);
    const b = await storeOf(storage, "a", "tabB", ["tabA"]);
    const x = a.keep("taken", { text: "XXX" });
    tick();
    const y = b.keep("taken", { text: "Y".repeat(20_000) });
    assert.deepEqual(texts(a), ["XXX"], "A shows its own, not B's (B is open)");
    a.drop(x.key);
    assert.ok(a.read(y.key), "A's 丢掉 drops its own alone");
    tick();
    assert.equal(a.keep("taken", { text: "A".repeat(45_000) }), null, "no room but B's: refused, B's kept");
    assert.ok(a.read(y.key));
  }
  // keptMost, softLimit (the recheck's #6): while the browser has room nothing is taken away, however many a file keeps and however
  // large they are together (no bound of Gallery's own: a closed page's words may be nowhere else); past KEPT_FOR swept.
  {
    const storage = storageOf();
    const page = await storeOf(storage, "a", "p1");
    for (const word of ["1", "2", "3", "4", "5"]) {
      tick();
      assert.deepEqual(page.keep("taken", { text: word }).gone, [], `${word}: stored, nothing gone`);
    }
    assert.deepEqual(texts(page), ["5", "4", "3", "2", "1"], "keptMost: every one of a file kept while there is room");
    for (let at = 0; at < 3; at++) {
      tick();
      assert.deepEqual((await storeOf(storage, "a", `closed${at}`)).keep("left", { text: `${at}`.repeat(10) }).gone, []);
    }
    tick();
    assert.deepEqual(page.keep("left", { text: "L".repeat(1_200_000) }).gone, [], "a large one: nothing gone for it");
    for (let at = 0; at < 3; at++) {
      tick();
      assert.deepEqual((await storeOf(storage, "c", `old${at}`)).keep("left", { text: "o".repeat(900_000) }).gone, []);
    }
    tick();
    const other = await storeOf(storage, "b", "q1");
    assert.deepEqual(other.keep("left", { text: "b".repeat(900_000) }).gone, [], "softLimit: past 2.5 million together, nothing gone while it fits");
    const keptKeys = () => [...storage.map.keys()].filter((key) => key.startsWith(KEPT_PREFIX)).length;
    assert.equal(keptKeys(), 5 + 3 + 1 + 3 + 1, "every entry kept");
    assert.equal((await storeOf(storage, "a", "p2")).goneNote(), null, "nothing to tell");
    // Now full: the oldest of the pages no longer open go first, whatever file; never an open page's, never this page's set aside
    // words before them; the files whose words went told, each its count.
    tick();
    const full = await storeOf(storage, "d", "p3", ["q1"]);
    const order = [...storage.map.keys()].filter((key) => key.startsWith(KEPT_PREFIX) && !key.includes(":q1:")).sort((x, y) => JSON.parse(storage.get(x)).at - JSON.parse(storage.get(y)).at);
    const made = full.keep("left", { text: "d".repeat(1_500_000) });
    assert.ok(made, "stored once room is made");
    // p1's five set aside texts, the three closed pages' words, then p1's large left words: room enough (about 1.06 million short).
    assert.deepEqual(made.gone, order.slice(0, 9), "the oldest of the pages no longer open, one after another as long as it refuses");
    assert.equal(made.gone.includes("gallery-text-kept:a:p1:left"), true);
    assert.ok(full.read("gallery-text-kept:b:q1:left"), "another open page's words kept");
    assert.equal(["old0", "old1", "old2"].every((name) => full.read(`gallery-text-kept:c:${name}:left`)), true, "the newer closed pages' words kept: room enough without them");
    assert.deepEqual([(await storeOf(storage, "a", "p5")).goneNote()?.n, (await storeOf(storage, "c", "p6")).goneNote(), (await storeOf(storage, "d", "p7")).goneNote()], [9, null, null], "the file whose words went told its count");
    clock += KEPT_FOR + 10_000;
    const later = await storeOf(storage, "b", "p9");
    later.sweep();
    assert.equal(keptKeys(), 0, "past thirty days: swept, every document's");
  }
  {
    // Past their time, and the page's own "left" words it now sets aside: gone first, not told (nowhere else they were not).
    const storage = storageOf(40_000);
    const old = await storeOf(storage, "e", "ancient");
    old.keep("left", { text: "e".repeat(10_000) });
    clock += KEPT_FOR + 10_000;
    const page = await storeOf(storage, "a", "p1");
    page.keep("left", { text: "l".repeat(10_000) });
    tick();
    const closed = await storeOf(storage, "f", "closed");
    closed.keep("left", { text: "f".repeat(10_000) });
    tick();
    await page.refreshAlive(); // as the page does before it sets the reader's text aside (takeTheirs)
    const made = page.keep("taken", { text: "t".repeat(20_000) });
    assert.deepEqual(made?.gone, ["gallery-text-kept:e:ancient:left", "gallery-text-kept:a:p1:left"], "past its time first, then the page's own left words (the same words it sets aside)");
    assert.deepEqual([(await storeOf(storage, "e", "x")).goneNote(), (await storeOf(storage, "a", "y")).goneNote(), (await storeOf(storage, "f", "z")).goneNote()], [null, null, null], "none of them told");
    assert.ok(page.read("gallery-text-kept:f:closed:left"), "the closed page's words kept: room enough without them");
  }
  {
    // The second round's #2, #6: a batch out kept apart from what was typed after it, and where the words at the end go.
    const storage = storageOf();
    const page = await storeOf(storage, "g", "p1");
    const made = page.keep("left", { base: "b", after: "a", text: "t", sent: [1, [0, "x"]], typed: null, first: false });
    assert.deepEqual(JSON.parse(storage.get(made.key)), { v: 1, slug: "g", page: "p1", kind: "left", at: clock, base: "b", after: "a", text: "t", sent: [1, [0, "x"]], first: false });
  }
  {
    // The second round's #5: the Gallery editor's crash buffer refused by the browser makes room of the text pages' kept words:
    // past their time, then those of pages no longer open (oldest first, told to their files), never an open page's; never in vain.
    const { createKeptRoom, GONE_PREFIX } = await import("../../src/editor/page/text-view/kept.mjs");
    const storage = storageOf(40_000);
    const ancient = await storeOf(storage, "h", "ancient");
    ancient.keep("left", { text: "a".repeat(8_000) });
    clock += KEPT_FOR + 10_000;
    const closed = await storeOf(storage, "h", "closed");
    closed.keep("left", { text: "c".repeat(8_000) });
    tick();
    const newer = await storeOf(storage, "i", "newer");
    newer.keep("left", { text: "n".repeat(8_000) });
    tick();
    const open = await storeOf(storage, "j", "open");
    open.keep("left", { text: "o".repeat(8_000) });
    tick();
    const room = createKeptRoom({ storage, liveness: async () => ["open"], now: () => clock });
    await room.refresh();
    const key = "gallery-edit:doc:pending:tab";
    const value = "z".repeat(20_000);
    assert.equal(storage.set(key, value), false, "refused: full");
    assert.equal(room.make(() => storage.set(key, value), key.length + value.length), true, "#5: room made, written");
    assert.equal(storage.get(key), value);
    assert.deepEqual(["ancient", "closed", "newer", "open"].map((name) => Boolean(storage.keys().find((each) => each.startsWith(KEPT_PREFIX) && each.includes(`:${name}:`)))), [false, false, true, true], "#5: past its time, then the oldest closed page's, room enough without the newer; the open page's kept");
    assert.deepEqual([JSON.parse(storage.get(`${GONE_PREFIX}h`)).n, storage.get(`${GONE_PREFIX}i`)], [1, null], "#5: the closed page's told to its file (the one past its time not)");
    assert.equal(room.make(() => storage.set("other", "q".repeat(30_000)), 30_005), false, "#5: never in vain");
    assert.ok(storage.keys().some((each) => each.includes(":newer:")), "#5: nothing taken away in vain");
    // The note of what went has its room (the second round, suspected): a write that fits once one entry went, its note not, takes
    // one more, both told (the note was written after, its refusal unheard: the words gone, the file's page never told).
    const notes = storageOf(1_000_000);
    (await storeOf(notes, "k", "k1")).keep("left", { text: "1".repeat(3000) });
    tick();
    (await storeOf(notes, "m", "m1")).keep("left", { text: "2".repeat(3000) });
    tick();
    const used = () => [...notes.map].reduce((sum, [each, text]) => sum + each.length + text.length, 0);
    const k1 = notes.keys().find((each) => each.includes(":k1:"));
    const bufferKey = "gallery-edit:doc2:pending:tab";
    const buffer = "y".repeat(3500); // more than k1's words: the quota never below what is stored
    const limit = used() - (k1.length + notes.get(k1).length) + bufferKey.length + buffer.length + 5;
    notes.set = (each, text) => {
      const before = notes.map.get(each);
      if (used() - (before === undefined ? 0 : each.length + before.length) + each.length + text.length > limit) return false;
      notes.map.set(each, text);
      return true;
    };
    const noteRoom = createKeptRoom({ storage: notes, liveness: async () => [], now: () => clock });
    await noteRoom.refresh();
    assert.equal(noteRoom.make(() => notes.set(bufferKey, buffer), bufferKey.length + buffer.length), true);
    assert.deepEqual([notes.keys().some((each) => each.includes(":k1:")), notes.keys().some((each) => each.includes(":m1:")), JSON.parse(notes.get(`${GONE_PREFIX}k`) ?? "null")?.n, JSON.parse(notes.get(`${GONE_PREFIX}m`) ?? "null")?.n], [false, false, 1, 1], "the note's room: one more went, both told");
  }
  {
    // The pages open are the pages' own (exclusive) locks: a shared hold (a page given another's lock as that one went,
    // index.mjs watchKeepers) is no page open (merging MF-9: the page made again as another tier kept taking the one gone for open).
    const { openTextPages, PAGE_LOCK } = await import("../../src/editor/page/text-view/kept.mjs");
    const locks = { query: async () => ({ held: [{ name: `${PAGE_LOCK}gone`, mode: "shared" }, { name: `${PAGE_LOCK}open`, mode: "exclusive" }, { name: "other", mode: "exclusive" }], pending: [] }) };
    assert.deepEqual(await openTextPages(locks), ["open"], "a shared hold of a page's lock is not that page open");
    assert.equal(await openTextPages(null), null, "no Web Locks: not known");
  }
}

// ---------- the routes: the corpus's .txt and .log written through them ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-text-surface-"));
const root = path.join(temporary, "corpus");
const state = path.join(temporary, "state");
const samples = samplesOf(["txt", "log"]);
materialize(root, (sample) => samples.includes(sample));
const TOKEN = "e".repeat(32);
const quiet = { warn() {}, info() {} };
const runtime = createFolderRuntime({ id: "fp-ddd444", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
let requests = 0;
// A run's own request ids: run again on the same GALLERY_DATA_DIR (the same folder id, the same file ids), an id of the last run's
// would be answered from that run's receipt (同一次保存的内容不一致, every write of the corpus refused).
const RUN = Math.random().toString(36).slice(2, 8);
const request = () => `req-${RUN}-${(++requests).toString(36).padStart(8, "0")}`;
const tally = createTally();
const typing = createTally();
const counts = { units: 0, mapped: 0, typed: 0, readOnly: 0 };

try {
  for (const sample of samples) {
    const file = path.join(root, ...sample.file.split("/"));
    const slug = idOf(sample.file);
    assert.ok(slug, `${sample.file}: listed`);
    const original = readSample(sample);
    const reset = () => fs.writeFile(file, original);
    const now = async () => (await post("/__gallery/folder/text-read", { slug })).body;
    const first = await now();
    let text;
    try {
      text = strictText(original);
    } catch {
      text = null;
    }
    // Not UTF-8, a U+0000 in it (a UTF-16 file with no byte-order mark reads as strict UTF-8 so: the review of MF-3, its sixth),
    // or a line past 100 KB: read only. An edit sent anyway refused, the file as it was.
    const binary = text !== null && text.includes("\u0000");
    if (text === null || binary || first.why === "long-line") {
      assert.equal(first.editable, false, `${sample.file}: read only (${first.why})`);
      assert.equal(first.why, text === null ? "encoding" : binary ? "binary" : "long-line");
      const answer = await post("/__gallery/folder/text-edit", { slug, version: first.version ?? { source: "h:0", interpretation: "i", location: "l", grant: "g" }, request: request(), base: first.sse, units: [{ start: 0, end: 0, text: "X" }] });
      const after = await fs.readFile(file);
      assert.deepEqual([answer.status, answer.body?.ok], [400, false], `${sample.file}: an edit sent anyway refused (${JSON.stringify(answer.body)})`);
      tally.add(sample, judgeWrite({ before: original, after, edits: [{ start: 0, end: 0, text: "X" }], units: true, accepted: answer.body?.ok === true && answer.body?.wrote === true }), "read only");
      counts.readOnly++;
      continue;
    }
    assert.equal(first.editable, true, `${sample.file}: edits (${first.why})`);
    // Units straight (the corpus kit's: every awkward place, every kind of text).
    for (const [seed, edits] of unitEdits(text, { seed: 7, count: 10 }).entries()) {
      await reset();
      const fresh = await now();
      const answer = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, units: edits });
      const after = await fs.readFile(file);
      tally.add(sample, judgeWrite({ before: original, after, edits, units: true, accepted: answer.body?.ok === true && answer.body?.wrote === true }), `units ${seed} ${JSON.stringify(edits)}`);
      counts.units++;
    }
    // The editor's changes (of its text: no mark, "\n" breaks), mapped as the page maps them, written; the file shown as the editor.
    const random = rngOf(11);
    const PUTS = ["", "x", "新", "😀", "\n", "a\nb", "\t", "\n\n"];
    for (let round = 0; round < 10; round++) {
      await reset();
      const fresh = await now();
      const layout = textLayout(fresh.text);
      const changes = [];
      let floor = 0;
      for (let each = 0, wanted = 1 + Math.floor(random() * 3); each < wanted && floor <= layout.shown.length; each++) {
        const from = floor + Math.floor(random() * (layout.shown.length - floor + 1));
        const to = Math.min(layout.shown.length, from + (random() < 0.5 ? 0 : Math.floor(random() * 12)));
        changes.push({ from, to, text: PUTS[Math.floor(random() * PUTS.length)] });
        floor = to + 1;
      }
      let made = null;
      try {
        made = unitsOfChanges(layout, changes);
      } catch (error) {
        assert.equal(error.code, "UNFIT");
      }
      const label = `mapped ${round} ${JSON.stringify(changes)}`;
      if (!made || !made.units.length) {
        tally.add(sample, judgeWrite({ before: original, after: await fs.readFile(file), edits: [], units: true, accepted: false }), label);
        continue;
      }
      const answer = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, units: made.units });
      const after = await fs.readFile(file);
      const accepted = answer.body?.ok === true && answer.body?.wrote === true;
      const verdict = judgeWrite({ before: original, after, edits: made.units, units: true, accepted });
      // What the editor shows after it: the file's shown text (no mark, "\n") must be it, byte for byte of the rest kept (above).
      let expectedShown = layout.shown;
      for (const change of [...changes].sort((a, b) => b.from - a.from)) expectedShown = expectedShown.slice(0, change.from) + change.text.replace(/\r\n?/g, "\n") + expectedShown.slice(change.to);
      if (accepted && verdict.outcome === "correct" && shownText(strictText(after)) !== expectedShown) Object.assign(verdict, { outcome: "corrupt", why: "the file's shown text is not the editor's" });
      if (accepted && verdict.outcome === "correct" && strictText(after).startsWith(BOM) !== text.startsWith(BOM)) Object.assign(verdict, { outcome: "corrupt", why: "its byte-order mark lost or added" });
      tally.add(sample, verdict, label);
      counts.mapped++;
    }
    // Typing while batches are out: the page's saver over the route, thirty changes a few ms apart; the file ends as the editor.
    await reset();
    const fresh = await now();
    let doc = Text.of(textLayout(fresh.text).shown.split("\n"));
    const saver = createTextSaver({
      original: fresh.text, hash: fresh.sse, version: fresh.version, ChangeSet,
      send: async (body) => (await post("/__gallery/folder/text-edit", { slug, ...body })).body ?? { ok: false, reason: "busy" },
      read: async () => (await post("/__gallery/folder/text-read", { slug })).body,
      docText: () => doc.toString(), delay: 3, longest: 15, retry: [5, 10],
    });
    const typed = rngOf(23);
    for (let at = 0; at < 30; at++) {
      const from = Math.floor(typed() * (doc.length + 1));
      const to = Math.min(doc.length, from + (typed() < 0.6 ? 0 : Math.floor(typed() * 5)));
      // Never half a pair: CodeMirror places a caret and a selection by characters.
      const whole = (place) => (place > 0 && place < doc.length && /[\uDC00-\uDFFF]/.test(doc.sliceString(place, place + 1)) ? place - 1 : place);
      const changes = ChangeSet.of([{ from: whole(from), to: Math.max(whole(from), whole(to)), insert: PUTS[Math.floor(typed() * PUTS.length)] || "字" }], doc.length);
      doc = changes.apply(doc);
      saver.local(changes);
      await sleep(typed() < 0.5 ? 1 : 6);
    }
    const settled = await saver.settled(15000);
    const after = await fs.readFile(file);
    let afterText = null;
    try {
      afterText = strictText(after);
    } catch {}
    const eolsKept = (() => {
      const layout = textLayout(text);
      if (layout.eol !== "crlf" && layout.eol !== "lf") return true;
      const others = layout.eol === "crlf" ? /\r(?!\n)|(?<!\r)\n/ : /\r/;
      return afterText !== null && !others.test(afterText);
    })();
    const ok = settled && !saver.state.paused && afterText !== null && shownText(afterText) === doc.toString() && afterText.startsWith(BOM) === text.startsWith(BOM) && eolsKept;
    typing.add(sample, ok ? { outcome: "correct", why: "" } : saver.state.paused && afterText !== null && afterText === text ? { outcome: "refused", why: "" } : { outcome: "corrupt", why: `typing: settled ${settled}, paused ${JSON.stringify(saver.state.paused)}, shown ${JSON.stringify(afterText && shownText(afterText)).slice(0, 200)} vs ${JSON.stringify(doc.toString()).slice(0, 200)}, eols ${eolsKept}` }, "typing while out");
    counts.typed++;
    await reset();
  }
  console.log(`The text surface's corpus (txt, log; ${counts.units} units straight, ${counts.mapped} editor changes mapped, ${counts.readOnly} read only):`);
  console.log(tally.line());
  console.log(`Typing while a batch is out (${counts.typed} samples):`);
  console.log(typing.line());
  tally.assertNoSilentCorruption({ minimum: 100 });
  typing.assertNoSilentCorruption({ minimum: 10 });
  assert.equal(typing.counts().refused, 0, "typing: no refusal (the file is no one else's)");
  assert.ok(tally.counts().correct >= tally.counts().total * 0.6, `most writes written: ${tally.report()}`);

  // ---------- receipts, conflicts, refusals, the versions ----------
  const slug = idOf("text/crlf.txt");
  const file = path.join(root, "text", "crlf.txt");
  const original = await fs.readFile(file);
  const page = await fetch(`${origin}/generated/${slug}.html`).then((response) => response.text());
  assert.ok(page.includes("text-view/index.mjs"), "its page served (its first version kept)");
  // The version of the text served (the newest now): the corpus's writes above kept many, the oldest of them thinned by the hour
  // (src/editor/history.mjs thinned: which one is left depends on how many batches the typing made).
  const served = (await post("/__gallery/edit/history", { slug, action: "versions" })).body.versions[0];
  const fresh = (await post("/__gallery/folder/text-read", { slug })).body;
  const body = { slug, version: fresh.version, request: request(), base: fresh.sse, units: [{ start: 0, end: 0, text: "开头" }] };
  const one = await post("/__gallery/folder/text-edit", body);
  const two = await post("/__gallery/folder/text-edit", body);
  assert.deepEqual([one.body.wrote, two.body.again, two.body.version.source], [true, true, one.body.version.source], "sent twice: answered from its receipt, written once");
  assert.equal((await fs.readFile(file, "utf8")).startsWith("开头") && !(await fs.readFile(file, "utf8")).startsWith("开头开头"), true);
  assert.equal(one.body.version.source, `h:${await textDigest(await fs.readFile(file, "utf8"))}`, "its version of the bytes written");
  const stale = await post("/__gallery/folder/text-edit", { ...body, request: request(), units: [{ start: 0, end: 0, text: "再" }] });
  assert.deepEqual([stale.body.ok, stale.body.wrote, stale.body.conflicts?.[0]?.reason], [true, false, "changed"], "of a text that is no more: a conflict, nothing written");
  const now = (await post("/__gallery/folder/text-read", { slug })).body;
  const insideCrlf = now.text.indexOf("\r\n") + 1;
  const bad = await post("/__gallery/folder/text-edit", { slug, version: now.version, request: request(), base: now.sse, units: [{ start: insideCrlf, end: insideCrlf, text: "x" }] });
  assert.equal(bad.body.conflicts?.[0]?.reason, "units", "units inside a CRLF: refused");
  // Past the route's body (8 MiB): refused whole (413); an edit leaving the file past 20 MB refused "large" (./text-tiers.mjs, at the byte).
  const large = await post("/__gallery/folder/text-edit", { slug, version: now.version, request: request(), base: now.sse, units: [{ start: 0, end: 0, text: "x".repeat(9_000_000) }] });
  assert.equal(large.status, 413, "past the route's body: refused");
  assert.equal(await fs.readFile(file, "utf8"), now.text, "neither written");
  for (const malformed of [{ slug }, { slug, version: now.version, request: "x", base: now.sse, units: [{ start: 0, end: 0, text: "x" }] }, { slug, version: now.version, request: request(), base: now.sse, units: [] }]) {
    assert.equal((await post("/__gallery/folder/text-edit", malformed)).status, 400, JSON.stringify(malformed));
  }
  assert.equal((await post("/__gallery/folder/text-edit", { slug: "nosuchdocument", version: now.version, request: request(), base: now.sse, units: [{ start: 0, end: 0, text: "x" }] })).status, 404);
  // The token: none, none taken.
  assert.equal((await fetch(`${origin}/__gallery/folder/text-edit`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) })).status >= 400, true, "no token: refused");
  // The versions: the first served, the commit's; a restore puts the first's bytes back, byte for byte.
  const versions = (await post("/__gallery/edit/history", { slug, action: "versions" })).body;
  assert.ok(versions.ok && versions.versions.length >= 2, JSON.stringify(versions));
  assert.ok(versions.versions.some((each) => each.id === served.id), "the version served still kept");
  const restored = await post("/__gallery/edit/history", { slug, action: "restore", version: served.id, request: request() });
  assert.equal(restored.body.ok, true, JSON.stringify(restored.body));
  assert.deepEqual(await fs.readFile(file), original, "restored: the first version's bytes");
  const undone = await post("/__gallery/edit/history", { slug, action: "undo", undo: restored.body.undo, request: request() });
  assert.equal(undone.body.ok, true, JSON.stringify(undone.body));
  assert.equal((await fs.readFile(file, "utf8")).startsWith("开头"), true, "the restore undone");
  // A JSON (MF-7) edits through the same route: tests/unit/json-edits.mjs.

  // ---------- what the disk refuses: a link on the way, a hard link, a file appended to ----------
  // A folder reached through a junction (its root one: it works), a folder of it swapped for a junction to one outside before
  // the watcher's news (the review of MF-3, its first: read and written through it), a file given a second name (its third: a
  // restore said 文件一再被修改), a log seen appended to (its fourth: an edit of another length replaced the file whole, and a
  // line the logger wrote meanwhile was lost).
  const base = path.join(temporary, "refusals");
  const real = path.join(base, "real");
  const outside = path.join(base, "outside");
  await fs.mkdir(path.join(real, "sub"), { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(real, "sub", "b.txt"), "one\n");
  await fs.writeFile(path.join(outside, "b.txt"), "VICTIM\n");
  await fs.writeFile(path.join(real, "linked.txt"), "linked\n");
  await fs.writeFile(path.join(real, "app.log"), "line 1\n");
  const reached = path.join(base, "reached");
  await fs.symlink(real, reached, "junction");
  const linkRuntime = createFolderRuntime({ id: "fp-eee555", root: reached, state: path.join(base, "state"), watch: false, token: TOKEN, logger: quiet });
  await linkRuntime.ready;
  const linkServer = http.createServer((request, response) => linkRuntime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => linkServer.listen(0, "127.0.0.1", resolve));
  const linkOrigin = `http://127.0.0.1:${linkServer.address().port}`;
  const linkPost = (route, body) => fetch(`${linkOrigin}${route}`, { method: "POST", headers: { Origin: linkOrigin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
  const linkId = (relative) => linkRuntime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  try {
    // Each a version kept (its page served), then one written (the root a junction: written all the same).
    const edited = async (relative, units) => {
      const slug = linkId(relative);
      await fetch(`${linkOrigin}/generated/${slug}.html`).then((response) => response.text());
      const read = (await linkPost("/__gallery/folder/text-read", { slug })).body;
      const answer = await linkPost("/__gallery/folder/text-edit", { slug, version: read.version, request: request(), base: read.sse, units });
      assert.equal(answer.body?.wrote, true, `${relative}: written through a root that is a junction (${JSON.stringify(answer.body)})`);
      return slug;
    };
    const subSlug = await edited("sub/b.txt", [{ start: 0, end: 3, text: "two" }]);
    const linkedSlug = await edited("linked.txt", [{ start: 0, end: 0, text: "x" }]);
    // The folder swapped for a junction to one outside (the watcher's news not taken yet): nothing read or written through it.
    await fs.rename(path.join(real, "sub"), path.join(real, "sub-old"));
    await fs.symlink(outside, path.join(real, "sub"), "junction");
    const throughRead = await linkPost("/__gallery/folder/text-read", { slug: subSlug });
    assert.equal(throughRead.status, 404, `read through a junction: none (${JSON.stringify(throughRead.body)})`);
    // MF-9's stream routes alike (a window of lines, a search: never a line of a file outside the folder).
    const throughWindow = await linkPost("/__gallery/folder/text-window", { slug: subSlug, from: 0, count: 10 });
    const throughSearch = await linkPost("/__gallery/folder/text-search", { slug: subSlug, q: "VICTIM", from: 0 });
    assert.deepEqual([throughWindow.status, throughSearch.status, JSON.stringify(throughWindow.body).includes("VICTIM"), JSON.stringify(throughSearch.body).includes("VICTIM")], [404, 404, false, false], `a window, a search through a junction: none (${JSON.stringify([throughWindow.body, throughSearch.body])})`);
    const versions =(await linkPost("/__gallery/edit/history", { slug: subSlug, action: "versions" })).body;
    const restore = await linkPost("/__gallery/edit/history", { slug: subSlug, action: "restore", version: versions.versions.at(-1).id, request: request() });
    assert.notEqual(restore.body?.ok, true, `a restore through a junction: refused (${JSON.stringify(restore.body)})`);
    assert.equal(await fs.readFile(path.join(outside, "b.txt"), "utf8"), "VICTIM\n", "the file outside the folder as it was");
    assert.equal(await fs.readFile(path.join(real, "sub-old", "b.txt"), "utf8"), "two\n");
    // A hard link made: the page read only (why "link"), a restore said so (400, its words), never 文件一再被修改.
    await fs.link(path.join(real, "linked.txt"), path.join(outside, "linked-other.txt"));
    assert.equal((await linkPost("/__gallery/folder/text-read", { slug: linkedSlug })).body.why, "link");
    const linkedVersions = (await linkPost("/__gallery/edit/history", { slug: linkedSlug, action: "versions" })).body;
    const linkedRestore = await linkPost("/__gallery/edit/history", { slug: linkedSlug, action: "restore", version: linkedVersions.versions.at(-1).id, request: request() });
    assert.deepEqual([linkedRestore.status, linkedRestore.body?.reason, linkedRestore.body?.why, linkedRestore.body?.message], [400, "format", "link", "这个文件还有别的名字（硬链接），Gallery 只能看、不改它"], JSON.stringify(linkedRestore.body));
    assert.equal(await fs.readFile(path.join(real, "linked.txt"), "utf8"), "xlinked\n", "not written");
    // A log appended to while its page is open: live, an edit refused "held" (the line appended kept), one of the same length too
    // (Astra's review of 2026-12-12, High 3: a plain text's edit is never written in place, the page waits the hold out); a version
    // restored (a whole text) is not held by it.
    const logSlug = linkId("app.log");
    await fetch(`${linkOrigin}/generated/${logSlug}.html`).then((response) => response.text());
    const logServed = (await linkPost("/__gallery/edit/history", { slug: logSlug, action: "versions" })).body.versions[0];
    await linkPost("/__gallery/folder/text-read", { slug: logSlug });
    await fs.appendFile(path.join(real, "app.log"), "line 2\n");
    const live = (await linkPost("/__gallery/folder/text-read", { slug: logSlug })).body;
    const longer = await linkPost("/__gallery/folder/text-edit", { slug: logSlug, version: live.version, request: request(), base: live.sse, units: [{ start: 0, end: 0, text: "X" }] });
    assert.deepEqual([longer.status, longer.body?.reason], [409, "held"], JSON.stringify(longer.body));
    assert.equal(await fs.readFile(path.join(real, "app.log"), "utf8"), "line 1\nline 2\n", "the line appended kept");
    const same = await linkPost("/__gallery/folder/text-edit", { slug: logSlug, version: live.version, request: request(), base: live.sse, units: [{ start: 5, end: 6, text: "9" }] });
    assert.deepEqual([same.status, same.body?.reason], [409, "held"], JSON.stringify(same.body));
    assert.equal(await fs.readFile(path.join(real, "app.log"), "utf8"), "line 1\nline 2\n", "nor one of the same length, in place");
    const logRestore = await linkPost("/__gallery/edit/history", { slug: logSlug, action: "restore", version: logServed.id, request: request() });
    assert.equal(logRestore.body?.ok, true, `a version restored while live: written (${JSON.stringify(logRestore.body)})`);
    assert.equal(await fs.readFile(path.join(real, "app.log"), "utf8"), "line 1\n");
    // An append that stopped inside a character (a block-buffered writer's 8 KB cut there: the recheck's #0, #2): busy to a read and
    // an edit of its page (409, waited out), never "not UTF-8"; completed, a text again. A file found so first stays what its bytes
    // are (the corpus's cut UTF-8: read only, above).
    assert.deepEqual([cutTail(Buffer.from("ab")), cutTail(Buffer.from("中").subarray(0, 2)), cutTail(Buffer.from("a中").subarray(0, 2)), cutTail(Buffer.from([0x61, 0xff, 0xe4])), cutTail(Buffer.from([0xe4, 0xb8, 0xad, 0x80])), cutTail(Buffer.from([0x61, 0xc0]))], [0, 2, 1, 0, 0, 0]);
    const logFile = path.join(real, "app.log");
    const wholeRead = (await linkPost("/__gallery/folder/text-read", { slug: logSlug })).body;
    await fs.appendFile(logFile, Buffer.concat([Buffer.from("追加 1 "), Buffer.from("中").subarray(0, 2)]));
    const cutRead = await linkPost("/__gallery/folder/text-read", { slug: logSlug });
    assert.deepEqual([cutRead.status, cutRead.body?.reason], [409, "busy"], `a read: busy (${JSON.stringify(cutRead.body)})`);
    const cutEdit = await linkPost("/__gallery/folder/text-edit", { slug: logSlug, version: wholeRead.version, request: request(), base: wholeRead.sse, units: [{ start: 0, end: 0, text: "X" }] });
    assert.deepEqual([cutEdit.status, cutEdit.body?.reason], [409, "busy"], `an edit: busy (${JSON.stringify(cutEdit.body)})`);
    await fs.appendFile(logFile, Buffer.concat([Buffer.from("中").subarray(2), Buffer.from("\n")]));
    const completed = (await linkPost("/__gallery/folder/text-read", { slug: logSlug })).body;
    assert.deepEqual([completed.ok, completed.problem, completed.text], [true, null, "line 1\n追加 1 中\n"], "completed: a text again");
    // Anything else not UTF-8 (a byte no UTF-8 has, written into it): what it is (MF-9: a .log so shown read only by the encoding
    // found, why "encoding", never MF-1's page that shows nothing).
    await fs.appendFile(logFile, Buffer.from([0xff, 0x0a]));
    const broken = await linkPost("/__gallery/folder/text-read", { slug: logSlug });
    assert.deepEqual([broken.status, broken.body?.problem, broken.body?.why, broken.body?.view, broken.body?.editable], [200, null, "encoding", true, false], JSON.stringify(broken.body));
  } finally {
    linkServer.close();
    await linkRuntime.close?.();
  }

  // ---------- the reader's own write read by the watcher before its answer is back: no append (the review of MF-3, its fourth) ----------
  // Typed at the end of a file, the bytes the write leaves are those read before and more: taken for another program's append,
  // the file would be live for 20 s and the reader's next edit of another length refused "held".
  {
    const hash16 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    const versionOf = (bytes) => ({ source: `h:${hash16(bytes)}`, interpretation: "i:0", location: "t1", grant: "g:0" });
    let disk = Buffer.from("line 1\n");
    let folderText = null;
    folderText = createFolderText({
      service: {
        async commit({ operations }) {
          disk = Buffer.from(withUnits(disk.toString("utf8"), operations.units), "utf8");
          await folderText.taken("t1"); // the watcher's news of the write, read before the answer is back
          return { ok: true, wrote: true, version: versionOf(disk) };
        },
      },
      mount: { version: async () => versionOf(disk) },
      store: { recordOf: () => ({ format: "text" }), fileOf: () => "t1.txt" },
      states: null,
      textOf: async () => ({ text: disk.toString("utf8"), bytes: Buffer.from(disk), problem: null, stat: { size: disk.length, mtimeMs: 1, nlink: 1 } }),
      tell: async () => {},
      told: () => {},
      token: TOKEN,
      base: "",
      logger: { warn() {} },
    });
    const ownRead = (await folderText.read({ slug: "t1" }))[1];
    const [ownStatus, ownAnswer] = await folderText.edit({ slug: "t1", version: ownRead.version, request: request(), base: ownRead.sse, units: [{ start: 7, end: 7, text: "more\n" }] });
    assert.deepEqual([ownStatus, ownAnswer.wrote], [200, true], JSON.stringify(ownAnswer));
    assert.equal(disk.toString("utf8"), "line 1\nmore\n");
    assert.equal(folderText.live("t1"), false, "the reader's own write at the end, read by the watcher in flight: no append");
    // Another program's append after it: live.
    disk = Buffer.concat([disk, Buffer.from("line 3\n")]);
    await folderText.taken("t1");
    assert.equal(folderText.live("t1"), true, "another program's append after it: live");
  }
  // ---------- an append cut inside a character, waited for CUT_WAIT at most; the service's own read cut so (the second round, #7, #8) ----------
  {
    const hash16 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    const versionOf = (bytes) => ({ source: `h:${hash16(bytes)}`, interpretation: "i:0", location: "t2", grant: "g:0" });
    let disk = Buffer.from("line 1\n");
    let at = 1_000_000;
    let commitError = null;
    const folderText = createFolderText({
      service: {
        async commit({ operations }) {
          if (commitError) throw commitError;
          disk = Buffer.from(withUnits(disk.toString("utf8"), operations.units), "utf8");
          return { ok: true, wrote: true, version: versionOf(disk) };
        },
      },
      mount: { version: async () => versionOf(disk) },
      store: { recordOf: () => ({ format: "text" }), fileOf: () => "t2.txt" },
      states: null,
      textOf: async () => {
        let text = null;
        try {
          text = strictText(disk);
        } catch {}
        return { text: text ?? "", bytes: Buffer.from(disk), problem: text === null ? "encoding" : null, stat: { size: disk.length, mtimeMs: 1, nlink: 1 } };
      },
      tell: async () => {},
      told: () => {},
      token: TOKEN,
      base: "",
      now: () => at,
      logger: { warn() {} },
    });
    const pageOf = async () => (await folderText.page("t2", { surface: "s.js", module: "m.js", lang: "zh-CN", name: "t2.txt", path: "t2.txt" })) ?? "";
    const whole = (await folderText.read({ slug: "t2" }))[1];
    // #8: the service's own read under the file's lock finds it cut (ENCODING): busy, never a 500; nothing written.
    commitError = Object.assign(new Error("not UTF-8"), { code: "ENCODING" });
    const [encStatus, encAnswer] = await folderText.edit({ slug: "t2", version: whole.version, request: request(), base: whole.sse, units: [{ start: 0, end: 0, text: "X" }] });
    assert.deepEqual([encStatus, encAnswer.reason, disk.toString("utf8")], [409, "busy", "line 1\n"], "#8: the service's read cut inside a character: busy");
    commitError = null;
    // #7: the same bytes cut so: busy, and its page says so (problem "cut"), for CUT_WAIT; then what they are (not UTF-8), alike.
    disk = Buffer.concat([disk, Buffer.from("追加 "), Buffer.from("中").subarray(0, 2)]);
    assert.deepEqual((await folderText.read({ slug: "t2" }))[1].reason, "busy");
    assert.ok((await pageOf()).includes('"problem":"cut"'), "#7: its page while it is waited for says so");
    at += 6000;
    assert.deepEqual((await folderText.read({ slug: "t2" }))[1].reason, "busy", "#7: within CUT_WAIT: busy");
    at += 5000;
    // What they are, to a .txt (MF-9's tiers): UTF-8 with its half character left out, shown read only (why "encoding", `partial`).
    const after = await folderText.read({ slug: "t2" });
    assert.deepEqual([after[0], after[1].problem, after[1].why, after[1].view, after[1].editable, after[1].encoding?.id, after[1].encoding?.partial, after[1].text], [200, null, "encoding", true, false, "utf-8", 2, "line 1\n追加 "], "#7: the same bytes past CUT_WAIT: what they are");
    const latePage = await pageOf();
    assert.ok(latePage.includes('"problem":null') && latePage.includes('"why":"encoding"') && latePage.includes('"view":true'), "#7: its page alike");
    const [lateStatus, lateAnswer] = await folderText.edit({ slug: "t2", version: whole.version, request: request(), base: whole.sse, units: [{ start: 0, end: 0, text: "X" }] });
    assert.deepEqual([lateStatus, lateAnswer.reason], [400, "format"], `#7: an edit alike (${JSON.stringify(lateAnswer)})`);
    // Other bytes cut so (the writer's next block): waited for anew.
    disk = Buffer.concat([disk, Buffer.from("中").subarray(2), Buffer.from("\n追加 2 "), Buffer.from("文").subarray(0, 1)]);
    assert.deepEqual((await folderText.read({ slug: "t2" }))[1].reason, "busy", "#7: other bytes cut so: busy again");
  }
  // ---------- U+0000: read only as "binary" on every tier of a .txt (MF-3's review #6, MF-9's tiers alike) ----------
  {
    const hash16 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    let disk = Buffer.alloc(0);
    const folderText = createFolderText({
      service: { async commit() { throw new Error("never written"); } },
      mount: { version: async () => ({ source: `h:${hash16(disk)}`, interpretation: "i:0", location: "t3", grant: "g:0" }) },
      store: { recordOf: () => ({ format: "text" }), fileOf: () => "t3.txt" },
      states: null,
      textOf: async () => {
        let text = null;
        try {
          text = strictText(disk);
        } catch {}
        return { text: text ?? "", bytes: Buffer.from(disk), problem: text === null ? "encoding" : null, stat: { size: disk.length, mtimeMs: 1, nlink: 1 } };
      },
      tell: async () => {},
      told: () => {},
      token: TOKEN,
      base: "",
      logger: { warn() {} },
    });
    const readOf = async () => (await folderText.read({ slug: "t3" }))[1];
    // UTF-8 with a NUL (a UTF-16 file with no byte-order mark): the edited tier's page, read only.
    disk = Buffer.from("a\u0000b\u0000\n");
    let now = await readOf();
    assert.deepEqual([now.why, now.editable, now.view, now.tier], ["binary", false, false, "edit"], JSON.stringify(now));
    // Not UTF-8 (Windows-1252 guessed) with a NUL: shown by its encoding, why "binary" all the same, the encoding still said.
    disk = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x00, 0x0a]);
    now = await readOf();
    assert.deepEqual([now.why, now.editable, now.view, now.encoding?.id, now.text], ["binary", false, true, "windows-1252", "café\u0000\n"], JSON.stringify(now));
    // A line past 1 MB holding a NUL: the limited tier (its line cut), why "binary".
    disk = Buffer.from(`a\u0000${"x".repeat(1_000_010)}\nend\n`);
    now = await readOf();
    assert.deepEqual([now.why, now.editable, now.view, now.tier, now.cut], ["binary", false, true, "limited", 1], JSON.stringify({ ...now, text: now.text.length }));
    // Not UTF-8 with no NUL: "encoding" as before.
    disk = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
    assert.equal((await readOf()).why, "encoding");
  }
  // ---------- the version of the very bytes read (the review of the size tiers, its first) ----------
  // The mount is asked for the version of the bytes state() read (`bytes`), the file never read a second time. One that reads it
  // again and finds other bytes (another program's append between): the page and its read show the text read only (why "read"),
  // never "missing" or "busy"; an edit is busy (its page sends it again), nothing written.
  {
    const hash16 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    const versionOf = (bytes) => ({ source: `h:${hash16(bytes)}`, interpretation: "i:0", location: "t4", grant: "g:0" });
    const disk = Buffer.from("line 1\nline 2\n");
    const asked = [];
    let ignore = false;
    const folderText = createFolderText({
      service: { async commit() { throw new Error("never written"); } },
      mount: { version: async (_docId, options) => (asked.push(options?.bytes ?? null), versionOf(ignore ? Buffer.concat([disk, Buffer.from("line 3\n")]) : options.bytes)) },
      store: { recordOf: () => ({ format: "text" }), fileOf: () => "t4.log" },
      states: null,
      textOf: async () => ({ text: disk.toString("utf8"), bytes: Buffer.from(disk), problem: null, stat: { size: disk.length, mtimeMs: 1, nlink: 1 } }),
      tell: async () => {},
      told: () => {},
      token: TOKEN,
      base: "",
      logger: { warn() {} },
    });
    const pageOf = async () => (await folderText.page("t4", { surface: "s.js", module: "m.js", lang: "zh-CN", name: "t4.log", path: "t4.log" })) ?? "";
    let [status, now] = await folderText.read({ slug: "t4" });
    assert.deepEqual([status, now.editable, now.version.source, asked.length, Buffer.isBuffer(asked[0]) && asked[0].equals(disk)], [200, true, `h:${hash16(disk)}`, 1, true], "the version of the bytes read, given to the mount");
    ignore = true;
    [status, now] = await folderText.read({ slug: "t4" });
    assert.deepEqual([status, now.editable, now.view, now.why, now.version, now.text], [200, false, true, "read", null, "line 1\nline 2\n"], `a version of other bytes: shown read only ${JSON.stringify(now)}`);
    const page = await pageOf();
    assert.ok(page.includes('"why":"read"') && page.includes('"view":true'), "its page alike, never 404");
    const [editStatus, editAnswer] = await folderText.edit({ slug: "t4", version: versionOf(disk), request: request(), base: hash16(disk), units: [{ start: 0, end: 0, text: "X" }] });
    assert.deepEqual([editStatus, editAnswer.reason, disk.toString("utf8")], [409, "busy", "line 1\nline 2\n"], "an edit: busy, nothing written");
  }

  // ---------- the surface's build: reused only whole and of the same inputs; the dev server's watch of its sources ----------
  // (the review of MF-3, its fifteenth: a chunk taken away or cut off, a package bundled but not stamped, were never built again;
  // its sixteenth: a source of src/editor/surface/ saved built nothing, a kit file saved built the surface whole.)
  const kit = path.join(temporary, "kit");
  assert.equal((await writeSurface(kit, { fresh: true })).built, true);
  const surfaceFolder = path.join(kit, "surface");
  const manifestFile = path.join(surfaceFolder, "manifest.json");
  const manifest = JSON.parse(await fs.readFile(manifestFile, "utf8"));
  assert.ok(["@lezer/lr", "style-mod", "w3c-keyname"].every((name) => manifest.packages.includes(name)), "the packages bundled, those of the packages too");
  const chunk = Object.keys(manifest.files).find((name) => name.startsWith("chunk-"));
  assert.ok(chunk && manifest.files[chunk].size > 0 && /^[a-f0-9]{64}$/.test(manifest.files[chunk].sha256), "each file written named with its size and hash");
  assert.equal((await writeSurface(kit)).built, false, "the same inputs, every file whole: kept");
  await fs.rm(path.join(surfaceFolder, chunk));
  assert.equal((await writeSurface(kit)).built, true, "a chunk taken away: built again");
  assert.equal((await fs.stat(path.join(surfaceFolder, chunk))).size, manifest.files[chunk].size);
  await fs.truncate(path.join(surfaceFolder, chunk), 1000);
  assert.equal((await writeSurface(kit)).built, true, "a chunk cut off: built again");
  await fs.rm(manifestFile);
  assert.equal((await writeSurface(kit)).built, true, "no manifest (a build cut off before its end): built again");
  await fs.writeFile(manifestFile, JSON.stringify({ ...manifest, packages: [...manifest.packages, "@gallery-test/not-there"] }));
  assert.equal((await writeSurface(kit)).built, true, "a package the last build bundled of another version now: built again");
  const stampBefore = (await fs.stat(path.join(surfaceFolder, "surface.js"))).mtimeMs;
  await writeSharedAssets({ fresh: true, surfaceFresh: false, kit, vendor: path.join(temporary, "vendor") });
  assert.equal((await fs.stat(path.join(surfaceFolder, "surface.js"))).mtimeMs, stampBefore, "the kit built fresh, the surface by its stamp: kept");
  const routesSource = await fs.readFile(new URL("../../src/server/app-routes.mjs", import.meta.url), "utf8");
  assert.ok(routesSource.includes("writeSharedAssets({ fresh: true, surfaceFresh: false })"), "the dev server's kit watch builds the surface by its stamp");
  assert.ok(sourceWatched.includes(surfaceSources), "the dev server watches src/editor/surface/");
  // A source of the surface saved (its folder's manifest gone: built again), its pages told.
  await writeSurface(kitPublicDirectory);
  await fs.rm(path.join(kitPublicDirectory, "surface", "manifest.json"), { force: true });
  await createPage("surface-told", "文本面", { root: internalWorkspace() });
  const routes = createAppRoutes({ token: TOKEN, logger: { warn() {}, error() {}, info() {} }, announceServer: false });
  try {
    const heard = [];
    routes.handle({ url: "/__gallery/events?page=surface-told", method: "GET", headers: { host: "127.0.0.1:4996" }, socket: { localPort: 4996 }, on() {} }, { writeHead() {}, write: (text) => heard.push(text), end() {} }, () => {});
    routes.changed("change", path.join(surfaceSources, "index.mjs"));
    const until = Date.now() + 30000;
    while (Date.now() < until && !heard.some((text) => text.startsWith("data: assets"))) await sleep(100);
    assert.ok(heard.some((text) => text.startsWith("data: assets")), "its pages told");
    assert.ok(JSON.parse(await fs.readFile(path.join(kitPublicDirectory, "surface", "manifest.json"), "utf8")).files, "built again");
  } finally {
    await routes.close();
  }
} finally {
  server.close();
  await runtime.close?.();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked the text surface (MF-3): the map between a file's text and the editor's (a byte-order mark, LF, CRLF, a lone CR, mixed endings, none at the end, characters beyond the BMP; a new line taking its line's ending; units the server refuses: out of order, inside a pair or a CRLF, the mark); the page's saver (one batch at a time, what was typed meanwhile the next; another program's write never resetting unsent words or a composition, merged under them when it changed other lines (no card), a conflict on a line both changed (its card saying the line), keepMine keeping theirs elsewhere and takeTheirs, taken in at once when nothing waits as the least change of each run of lines (the caret between two stays); an answer lost sent again and written once); the corpus's .txt and .log through the routes (units straight, the editor's changes mapped, typing while batches are out: no silent corruption; not UTF-8 and a line past 1 MB of UTF-8 read only); a request sent twice answered from its receipt, a stale one a conflict, units inside a CRLF and past the route's body refused, malformed and tokenless requests refused; its versions kept, a restore putting the first version's bytes back and its undo.");
