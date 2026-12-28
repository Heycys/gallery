import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { COLORS } from "../../src/shared/colors.mjs";
import { SHEET_COLORS } from "../../src/shared/sheet-colors.mjs";
import { columnGround, contrast, dimmed, groundColour, groundIn, inkColour, keepGrounds, legible, putGround, saidOf, tonesOn } from "../../src/editor/page/sheet-view/colours.mjs";
import { lookDrawn, lookOfEmpty, lookOver, lookWith } from "../../src/editor/page/sheet-view/looks.mjs";

// The colours of a workbook as its page draws them (src/editor/page/sheet-view/colours.mjs; docs/folders.md "Excel workbooks", "Colours"): whatever ground a file has and
// whatever colour its words, they read in light and dark (4.5 to 1); a ground on a dark page is as dark as Gallery's own; the grounds the
// windows carry kept and written over as edits answer.

const both = (css) => /light-dark\(#(\w{6}), #(\w{6})\)/.exec(css)?.slice(1) ?? [css.slice(1), css.slice(1)];
const parts = (hex) => [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

// ---------- every colour of a coarse cube, as a ground and as a word's ----------
{
  const steps = ["00", "33", "66", "99", "cc", "ff"];
  const cube = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => r + g + b)));
  for (const ground of cube) {
    const under = both(groundColour(ground));
    assert.equal(under[0], ground, "a light page has it as the file says");
    const words = both(inkColour(ground) ?? "light-dark(#2c2c2b, #f0efed)");
    for (const at of [0, 1]) assert.ok(contrast(words[at], under[at]) >= 4.5, `words with no colour on ${ground}: ${words} on ${under}`);
    for (const tone of tonesOn(ground)) both(tone).forEach((ink, at) => assert.ok(contrast(ink, under[at]) >= 4.5, `a formula's address on ${ground}: ${ink}`));
    for (const said of ["error", "faint"]) both(inkColour(ground, null, said)).forEach((ink, at) => assert.ok(contrast(ink, under[at]) >= 4.5, `${said} on ${ground}`));
    for (const own of cube.filter((_, at) => at % 5 === 0)) both(inkColour(ground, own)).forEach((ink, at) => assert.ok(contrast(ink, under[at]) >= 4.5, `${own} on ${ground}: ${ink} on ${under[at]}`));
  }
  for (const own of cube) both(inkColour(null, own)).forEach((ink, at) => assert.ok(contrast(ink, ["ffffff", "181818"][at]) >= 4.5, `${own} on the page: ${ink}`));
}
// Words of a colour that reads are left alone; one that does not is moved in lightness only (its hue and its saturation stand).
{
  assert.equal(inkColour("fff2cc"), null, "dark words on a pale ground and light ones on it taken down: the page's own");
  assert.equal(inkColour(null), null);
  assert.equal(both(inkColour("ffffff", "c00000"))[0], "c00000");
  assert.equal(both(inkColour(null, "0563c1"))[0], "0563c1");
  assert.equal(inkColour("1f4e78", "ffffff"), "#ffffff", "white on a dark blue, on both pages");
  const [r, g, b] = parts(both(inkColour(null, "ffc000"))[0]);
  assert.ok(b === 0 && Math.abs(g / r - 192 / 255) < 0.02 && r < 200, `an orange on white: a darker one (${r} ${g} ${b})`);
  assert.equal(legible("777777", "888888").length, 6);
  assert.notEqual(both(inkColour(null, "ffffff"))[0], "ffffff", "white words on the page are shown");
}
// ---------- a ground on a dark page: Gallery's own pairs are the measure ----------
{
  const grey = (hex) => parts(hex).reduce((sum, part, at) => sum + part * [0.299, 0.587, 0.114][at], 0);
  for (const { name, fill, mark } of COLORS) {
    for (const [lit, dark] of [fill, mark]) {
      const own = dimmed(lit.slice(1));
      assert.ok(parts(own).every((part, at) => Math.abs(part - parts(dark.slice(1))[at]) <= 20), `${name} ${lit}: ${own} beside Gallery's ${dark}`);
    }
  }
  assert.equal(dimmed("ffffff"), "181818", "white is the page");
  assert.deepEqual(["000000", "203764"].map(dimmed), ["000000", "203764"], "a dark one is as it is");
  assert.ok(grey(dimmed("ffff00")) > grey(dimmed("fff2cc")) && grey(dimmed("d9d9d9")) > grey(dimmed("f2f2f2")), "a strong one stands out from a pale one still");
  const input = parts(dimmed("fff2cc"));
  assert.ok(Math.max(...input) - Math.min(...input) > 40 && grey(dimmed("fff2cc")) - 24 > 20, "an input area's yellow is told from the page");
}
assert.deepEqual([saidOf({ s: "uncalculated", y: "error" }), saidOf({ y: "error" }), saidOf({ y: "number" }), saidOf(null)], ["faint", "error", null, null]);

// ---------- the eight there are to choose from ----------
{
  assert.deepEqual(SHEET_COLORS.map(({ name }) => name), COLORS.map(({ name }) => name).filter((name) => name !== "brown"));
  for (const { name, ink, ground } of SHEET_COLORS) {
    assert.ok(contrast(ink, "ffffff") >= 4.5, `${name}: its words read on Excel's white (${contrast(ink, "ffffff")})`);
    assert.ok(contrast("000000", ground) >= 12 && contrast(ground, "ffffff") > 1.1, `${name}: black words read on its ground, which is told from white`);
    assert.deepEqual([both(inkColour(null, ink))[0], groundColour(ground).includes(`#${ground}`)], [ink, true], `${name}: a light page shows it as it is`);
  }
  assert.equal(tonesOn(null), null, "on the page a formula's addresses keep their tones");
  // A cell with nothing in it: what the server said of it, and what it was given since.
  const known = { bold: true, italic: false, align: "auto", number: "general", ink: "cd4a41", ground: "none" };
  assert.deepEqual([lookWith(null, undefined), lookWith(known, undefined), lookWith(known, lookDrawn({ bold: false, ink: "auto", align: "center", ground: "blue" }))], [null, known, { ...known, bold: false, align: "center", ink: "auto", ground: "cde5fb" }]);
  assert.deepEqual(lookWith(null, lookDrawn({ ink: "red" })), { bold: false, italic: false, align: null, ink: "cd4a41", ground: null });
  assert.deepEqual([lookOfEmpty(known), lookOfEmpty(lookWith(null, { a: "right", k: null }))], [{ b: true, i: false, k: "cd4a41" }, { b: false, i: false, y: "text", a: "right" }]);
  // Drawn before the answer: over what the cell has; none of its own again; over a cell with nothing in it nothing but its ground (./index.mjs).
  assert.deepEqual(lookDrawn({ ink: "red", ground: "blue" }), { k: "cd4a41", g: "cde5fb" });
  assert.deepEqual(lookDrawn({ ink: "auto", ground: "none", bold: true }), { b: true, k: null, g: null });
  const cell = { c: 1, t: "字", y: "text", a: "left", b: 1, k: "aabbcc" };
  assert.deepEqual([lookOver(cell, lookDrawn({ ink: "red" })), lookOver(cell, lookDrawn({ ink: "auto" })), lookOver(cell, lookDrawn({ ground: "blue" })), lookOver(null, lookDrawn({ ink: "red" }))], [{ ...cell, k: "cd4a41" }, { c: 1, t: "字", y: "text", a: "left", b: 1 }, cell, null]);
}

// ---------- the windows' grounds, kept a block at a time ----------
{
  const block = {};
  assert.equal(groundIn(block, 3, 5), undefined, "a row no window has said");
  keepGrounds(block, 3, [0, 5, "aaaaaa", 30, 40, "bbbbbb"], 32, 63);
  assert.deepEqual([31, 32, 40, 41].map((col) => groundIn(block, 3, col)), [null, "bbbbbb", "bbbbbb", null], "what of it is this block's");
  keepGrounds(block, 3, undefined, 32, 63);
  assert.equal(groundIn(block, 3, 32), null, "said again: none");
  keepGrounds(block, 4, [32, 40, "bbbbbb"], 32, 63);
  putGround(block, 4, 35, "cccccc", []);
  assert.deepEqual([34, 35, 36].map((col) => groundIn(block, 4, col)), ["bbbbbb", "cccccc", "bbbbbb"]);
  putGround(block, 4, 40, undefined, []);
  assert.deepEqual([39, 40].map((col) => groundIn(block, 4, col)), ["bbbbbb", null]);
  putGround(block, 9, 33, "cccccc", undefined);
  assert.deepEqual([groundIn(block, 9, 33), groundIn(block, 9, 34)], ["cccccc", null]);
  const cols = [{ min: 2, max: 9, ground: "aaaaaa" }, { min: 5, max: 5 }];
  assert.deepEqual([1, 2, 5, 9, 10].map((col) => columnGround(cols, col)), [null, "aaaaaa", null, "aaaaaa", null]);
  assert.equal(columnGround(undefined, 3), null);
  // A row no window has said: the cells beside the one coloured keep their column's.
  putGround(block, 11, 3, "cccccc", cols);
  assert.deepEqual([1, 2, 3, 4, 5, 9, 10].map((col) => groundIn(block, 11, col)), [null, "aaaaaa", "cccccc", "aaaaaa", null, "aaaaaa", null]);
  putGround(block, 12, 3, "aaaaaa", cols);
  assert.equal(groundIn(block, 12, 3), undefined, "nothing new: the row is known no more than before");
}
console.log("sheet-colours-page: every word reads on every ground, light and dark; a dark page's grounds beside Gallery's own; the windows' grounds kept and written over.");
