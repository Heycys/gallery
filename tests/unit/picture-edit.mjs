import assert from "node:assert/strict";
import { BAR, SHAPES, barHolds, editedSize, movedFrame, settledEdit, shapedFrame, sizedFrame, turnedRect, turnedSize, unturnedRect, wholeFrame } from "../../src/shared/picture-edit.mjs";

// A picture turned and cropped, as numbers (src/shared/picture-edit.mjs; docs/workbench.md "File views", the picture view). Held here:
//   1. turnedRect: each pixel of a part goes where a quarter clockwise takes it, and unturnedRect back (every turn, every place);
//   2. an edit: the size it leaves, a crop of the whole none, a whole turn none;
//   3. the frame: held to a shape about its middle, moved, sized by each of its eight handles, never out of the picture nor below its
//      least, the side across staying; in whole pixels;
//   4. the bar: what a pane has room for, in the order it goes; ‹ ›, the scale and 复制 always there.

const close = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-9, `${message}: ${a} is not ${b}`);

// ---------- 1. turned ----------
const size = { width: 7, height: 4 };
// A pixel (u, v) of a picture of `of`, one quarter clockwise: the left column is the top row then, read from the bottom up.
const quarter = ([u, v], of) => [of.height - 1 - v, u];
for (let turns = 0; turns < 4; turns++) {
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      let [at, of] = [[x, y], size];
      for (let turn = 0; turn < turns; turn++) [at, of] = [quarter(at, of), turnedSize(of, 1)];
      const got = turnedRect({ x, y, width: 1, height: 1 }, size, turns);
      assert.deepEqual([got.x, got.y, got.width, got.height], [...at, 1, 1], `pixel ${x},${y} turned ${turns}`);
      assert.deepEqual(unturnedRect(got, size, turns), { x, y, width: 1, height: 1 }, "and back");
    }
  }
}
assert.deepEqual(turnedRect({ x: 1, y: 0, width: 3, height: 2 }, size, 1), { x: 2, y: 1, width: 2, height: 3 }, "a part, its ways changed over");
assert.deepEqual(turnedSize(size, -1), { width: 4, height: 7 }, "the other way round is a turn too");
assert.deepEqual(turnedSize(size, 6), size);

// ---------- 2. the edit ----------
assert.equal(settledEdit({ turns: 4, crop: null }, size), null, "a whole turn: no edit");
assert.equal(settledEdit({ turns: 0, crop: { x: 0, y: 0, width: 7, height: 4 } }, size), null, "the whole picture kept: no edit");
assert.deepEqual(settledEdit({ turns: 5, crop: { x: 0, y: 0, width: 7, height: 4 } }, size), { turns: 1, crop: null });
assert.deepEqual(settledEdit({ turns: 0, crop: { x: 1, y: 0, width: 6, height: 4 } }, size), { turns: 0, crop: { x: 1, y: 0, width: 6, height: 4 } });
assert.deepEqual(editedSize(size, null), size);
assert.deepEqual(editedSize(size, { turns: 1, crop: { x: 1, y: 1, width: 5, height: 2 } }), { width: 2, height: 5 });

// ---------- 3. the frame ----------
assert.deepEqual(SHAPES.map((shape) => shape.id), ["free", "1:1", "4:3", "3:2", "16:9"], "the image block's shapes");
const picture = { width: 3000, height: 1700 };
const whole = { x: 0, y: 0, ...picture };
const inside = (frame, of = picture) => frame.x >= -1e-9 && frame.y >= -1e-9 && frame.x + frame.width <= of.width + 1e-9 && frame.y + frame.height <= of.height + 1e-9;
assert.deepEqual(shapedFrame(whole, 1, picture), { x: 650, y: 0, width: 1700, height: 1700 }, "a square of the whole: its middle");
assert.deepEqual(shapedFrame(whole, null, picture), whole, "自由: as it is");
{
  // From shape to shape and back: never smaller each time.
  let frame = shapedFrame(whole, 1, picture);
  for (const ratio of [16 / 9, 1, 3 / 2, 1]) frame = shapedFrame(frame, ratio, picture);
  assert.deepEqual(frame, { x: 650, y: 0, width: 1700, height: 1700 });
  const corner = shapedFrame({ x: 2900, y: 1600, width: 100, height: 100 }, 1 / 2, { ...picture });
  assert.ok(inside(corner), "a frame in a corner taken higher: moved back into the picture");
  close(corner.width / corner.height, 1 / 2, "its shape");
}
assert.deepEqual(movedFrame({ x: 100, y: 100, width: 500, height: 400 }, -900, 9000, picture), { x: 0, y: 1300, width: 500, height: 400 }, "moved to the edges at most");
const start = { x: 1000, y: 500, width: 600, height: 400 };
for (const at of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
  for (const ratio of [null, 1, 16 / 9]) {
    const from = shapedFrame(start, ratio, picture);
    for (const [dx, dy] of [[0, 0], [70, 40], [-70, -40], [90, -300], [9000, 9000], [-9000, -9000], [9000, -9000], [-9000, 9000]]) {
      const got = sizedFrame(from, at, dx, dy, picture, { ratio, least: 32 });
      const said = `${at} by ${dx},${dy} at ${ratio}: ${JSON.stringify(got)}`;
      assert.ok(inside(got), `within the picture: ${said}`);
      assert.ok(got.width >= 32 - 1e-9 && got.height >= 32 / (ratio && ratio > 1 ? 1 : 1) - 1e-9, `its least: ${said}`);
      if (ratio) close(got.width / got.height, ratio, `its shape: ${said}`);
      if (at.includes("w")) close(got.x + got.width, from.x + from.width, `its right stays: ${said}`);
      if (at.includes("e")) close(got.x, from.x, `its left stays: ${said}`);
      if (at.includes("n")) close(got.y + got.height, from.y + from.height, `its foot stays: ${said}`);
      if (at.includes("s")) close(got.y, from.y, `its top stays: ${said}`);
      if (!ratio && !/[ew]/.test(at)) assert.deepEqual([got.x, got.width], [from.x, from.width], `one way alone: ${said}`);
      if (!ratio && !/[ns]/.test(at)) assert.deepEqual([got.y, got.height], [from.y, from.height], `one way alone: ${said}`);
      if (dx === 0 && dy === 0) for (const key of ["x", "y", "width", "height"]) close(got[key], from[key], `not dragged, the same: ${said}`);
    }
  }
}
assert.deepEqual(sizedFrame({ x: 0, y: 0, width: 20, height: 10 }, "se", -50, -50, { width: 20, height: 10 }, { least: 32 }), { x: 0, y: 0, width: 20, height: 10 }, "a picture smaller than the least: all of it");
assert.deepEqual(wholeFrame({ x: 0.4, y: 0.6, width: 99.6, height: 99.6 }, { width: 100, height: 100 }), { x: 0, y: 0, width: 100, height: 100 }, "in whole pixels, within");
assert.deepEqual(wholeFrame({ x: 5.5, y: 5.5, width: 0.2, height: 0.2 }, { width: 6, height: 6 }), { x: 5, y: 5, width: 1, height: 1 }, "a pixel at least");

// ---------- 4. the bar ----------
const through = { at: 3, of: 42 };
const all = { backdrop: true, count: true, turn: true, crop: true };
assert.deepEqual(barHolds(1200, { through }), all, "room enough: everything");
const seen = [];
for (let room = 1200; room > 0; room -= 1) {
  const has = barHolds(room, { through });
  const left = Object.keys(has).filter((name) => has[name]).join(" ");
  if (seen.at(-1) !== left) seen.push(left);
}
assert.deepEqual(seen, ["backdrop count turn crop", "count turn crop", "turn crop", "crop", ""], "narrower: 背景 first, then the count, 旋转, 裁剪");
assert.deepEqual(barHolds(1200, {}), { ...all, count: false }, "one picture alone: no count");
{
  const narrowest = (options) => { let room = 1200; while (barHolds(room, options).backdrop) room -= 1; return room; };
  assert.ok(narrowest({ through: { at: 128, of: 1042 } }) > narrowest({ through }), "a longer count takes more room");
  assert.ok(narrowest({ through, full: true }) > narrowest({ through }), "so does 退出全屏");
  assert.ok(narrowest({ through }) < 400, "everything in a pane of 400");
}
assert.ok(BAR.button === 28);

console.log("picture-edit: ok");
