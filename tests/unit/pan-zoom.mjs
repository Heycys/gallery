import assert from "node:assert/strict";

// Zooming and moving a picture in a box (src/shared/pan-zoom.mjs; docs/workbench.md "File views", the picture view, and the page
// editor's viewer, docs/editor.md): a view { scale, x, y }, its middle x, y off the box's middle. Held here:
//   1. fit: the picture in the box less its gaps, never past the cap (the workbench's 1∶1, the editor's 1), a picture of no size 1;
//   2. zoomTo, zoomAround: the scale held to the range (and rounded where the editor asks), the pixel under the pointer the same
//      pixel after (checked on many points and factors), no point keeping the move;
//   3. clampPan: a picture smaller than the box in the middle that way, a larger one never past its edges; movable;
//      with a foot (a bar over the box's bottom): fitted above it, a small one still in the box's middle, a large one's last row above
//      it, no step from one to the other;
//   4. wheelFactor: down zooms out, up in, a line 16 pixels, a page 800, the editor's e^(−deltaY × 0.0015);
//   5. toggleScale: a double-click between fitted and 1∶1, a picture smaller than the box between 1∶1 and twice it.

const { WHEEL, clampPan, clampScale, fit, movable, toggleScale, wheelFactor, zoomAround, zoomTo } = await import("../../src/shared/pan-zoom.mjs");

const close = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-9, `${message}: ${a} is not ${b}`);
const box = { width: 800, height: 600 };

// ---------- 1. fit ----------
assert.equal(fit(box, { width: 1600, height: 600 }), 0.5, "the wider way decides");
assert.equal(fit(box, { width: 400, height: 1200 }), 0.5, "the higher way decides");
assert.equal(fit(box, { width: 1600, height: 1200 }, { gap: 24 }), Math.min(752 / 1600, 552 / 1200), "the gap on each side");
assert.equal(fit(box, { width: 100, height: 50 }, { gap: 24, cap: 1 }), 1, "never past the cap: a small picture at its size");
assert.equal(fit(box, { width: 100, height: 50 }, { cap: 0.8 }), 0.8, "the cap the workbench's 1∶1 is on a screen of 1.25");
assert.equal(fit(box, { width: 0, height: 0 }), 1, "a picture of no size");
assert.equal(fit({ width: 10, height: 10 }, { width: 100, height: 100 }, { gap: 24 }), 0.01, "a box smaller than its gaps: a pixel each way");
// The editor's viewer: the window, 32px around it from 1020px, never larger than the picture.
assert.equal(fit({ width: 1280, height: 800 }, { width: 2000, height: 1000 }, { gap: 32, cap: 1 }), Math.min((1280 - 64) / 2000, (800 - 64) / 1000));

// ---------- 2. zoomTo, zoomAround ----------
const range = { min: 0.1, max: 32 };
// The pixel under the pointer stays: a point p of the picture shows at x + scale × p, so p = (at − x) / scale is the same after.
const under = (view, at) => ({ x: (at.x - view.x) / view.scale, y: (at.y - view.y) / view.scale });
for (const start of [{ scale: 1, x: 0, y: 0 }, { scale: 0.37, x: -120, y: 44 }, { scale: 4, x: 900, y: -700 }]) {
  for (const at of [{ x: 0, y: 0 }, { x: 250, y: -180 }, { x: -399, y: 299 }]) {
    for (const factor of [1.25, 0.8, 3, 1 / 7]) {
      const next = zoomAround(start, factor, at, range);
      close(next.scale, Math.min(32, Math.max(0.1, start.scale * factor)), "the scale times the factor, within the range");
      const before = under(start, at);
      const after = under(next, at);
      close(after.x, before.x, "the pixel under the pointer, across");
      close(after.y, before.y, "the pixel under the pointer, down");
    }
  }
}
assert.deepEqual(zoomTo({ scale: 1, x: 30, y: -20 }, 2), { scale: 2, x: 30, y: -20 }, "no point: the move kept (the editor's buttons)");
assert.deepEqual(zoomTo({ scale: 1, x: 30, y: -20 }, 2, { x: 0, y: 0 }), { scale: 2, x: 60, y: -40 }, "about the box's middle: the middle stays");
assert.equal(zoomTo({ scale: 1, x: 0, y: 0 }, 100, null, range).scale, 32, "at most the range's max");
assert.equal(zoomTo({ scale: 1, x: 0, y: 0 }, 0.001, null, range).scale, 0.1, "at least its min");
assert.equal(zoomTo({ scale: 1, x: 0, y: 0 }, 1.23456, null, { places: 3 }).scale, 1.235, "the editor's three places");
assert.equal(clampScale(1.0004, { places: 3, min: 0.25, max: 4 }), 1, "rounded, then held");
assert.equal(clampScale(7, { min: 0.25, max: 4 }), 4);
// The editor's viewer: its zoom about the pointer, as before (25% to 400%, three places).
{
  const editor = { min: 0.25, max: 4, places: 3 };
  const at = { x: 120, y: -40 };
  const next = zoomTo({ scale: 1, x: 0, y: 0 }, 1 * wheelFactor(-100), at, editor);
  const zoom = Math.max(0.25, Math.min(4, Math.round(Math.exp(100 * 0.0015) * 1000) / 1000));
  const k = zoom / 1;
  assert.deepEqual(next, { scale: zoom, x: at.x - at.x * k, y: at.y - at.y * k }, "the editor's own sum");
}
assert.equal(Object.is(zoomTo({ scale: 1, x: 0, y: 0 }, 2, { x: 0, y: 0 }).x, -0), false, "no -0");

// ---------- 3. clampPan, movable ----------
const size = { width: 400, height: 300 };
assert.deepEqual(clampPan({ scale: 1, x: 200, y: -90 }, box, size), { scale: 1, x: 0, y: 0 }, "smaller than the box: in the middle");
assert.deepEqual(clampPan({ scale: 4, x: 5000, y: -5000 }, box, size), { scale: 4, x: 400, y: -300 }, "larger: its edge at the box's (1600 − 800) / 2, (1200 − 600) / 2");
assert.deepEqual(clampPan({ scale: 4, x: 120, y: 33 }, box, size), { scale: 4, x: 120, y: 33 }, "within: as it was");
assert.deepEqual(clampPan({ scale: 2.5, x: 300, y: 300 }, box, size), { scale: 2.5, x: 100, y: 75 }, "1000 × 750 in 800 × 600");
assert.deepEqual(clampPan({ scale: 2, x: 300, y: 300 }, box, size), { scale: 2, x: 0, y: 0 }, "800 × 600 exactly: nowhere to move");
assert.equal(Object.is(clampPan({ scale: 1, x: -5, y: -5 }, box, size).x, -0), false, "no -0");
assert.equal(movable({ scale: 1, x: 0, y: 0 }, box, size), false);
assert.equal(movable({ scale: 2, x: 0, y: 0 }, box, size), false, "exactly the box");
assert.equal(movable({ scale: 2.1, x: 0, y: 0 }, box, size), true);
assert.equal(movable({ scale: 1, x: 0, y: 0 }, box, { width: 100, height: 900 }), true, "higher than the box");

// A foot of 68 (the workbench's bar over the bottom), a gap of 24.
{
  const [foot, gap] = [68, 24];
  const top = (view, of) => box.height / 2 + view.y - (of.height * view.scale) / 2;
  assert.equal(fit(box, { width: 1000, height: 5080 }, { gap, foot }), (600 - 24 - 68) / 5080, "a tall one between the gap and the foot");
  assert.equal(fit(box, { width: 7520, height: 100 }, { gap, foot }), 0.1, "a wide one: the gaps at its sides");
  assert.equal(fit(box, { width: 10, height: 508 }, { gap, foot: 10 }), 552 / 508, "a foot lower than the gap: the gap");
  const tall = { width: 1000, height: 5080 };
  const at = clampPan({ scale: 0.1, x: 0, y: 0 }, box, tall, { foot });
  close(top(at, tall), 24, "fitted: the gap above it");
  assert.deepEqual(clampPan({ scale: 1, x: 9, y: 9 }, box, size, { foot }), { scale: 1, x: 0, y: 0 }, "a small one: the box's very middle, not the middle of what is above the bar");
  assert.equal(movable({ scale: 1, x: 0, y: 0 }, box, { width: 10, height: 500 }, { foot }), false);
  assert.equal(movable({ scale: 1, x: 0, y: 0 }, box, { width: 10, height: 550 }, { foot }), true, "its last rows under the bar: it can be moved from there");
  const large = { width: 100, height: 1000 };
  close(top(clampPan({ scale: 1, x: 0, y: -5000 }, box, large, { foot }), large) + 1000, 600 - foot, "a large one up: its last row right above the bar");
  close(top(clampPan({ scale: 1, x: 0, y: 5000 }, box, large, { foot }), large), 0, "and down: its first at the box's top");
  // No step as it is zoomed: the middle's clamp from one kind to the next.
  let last = null;
  for (let height = 400; height <= 700; height += 0.5) {
    const y = clampPan({ scale: 1, x: 0, y: 0 }, box, { width: 10, height }, { foot }).y;
    if (last !== null) assert.ok(Math.abs(y - last) <= 0.5 + 1e-9, `${height}: ${last} then ${y}`);
    last = y;
  }
}

// ---------- 4. wheelFactor ----------
assert.equal(WHEEL, 0.0015);
close(wheelFactor(100), Math.exp(-0.15), "the editor's e^(−deltaY × 0.0015)");
assert.ok(wheelFactor(100) < 1 && wheelFactor(-100) > 1, "down zooms out, up in");
close(wheelFactor(100) * wheelFactor(-100), 1, "and back");
close(wheelFactor(3, 1), wheelFactor(48), "a line is 16 pixels");
close(wheelFactor(1, 2), wheelFactor(800), "a page 800");
assert.equal(wheelFactor(0), 1);

// ---------- 5. toggleScale ----------
// A picture larger than the box: fitted ↔ 1∶1.
assert.equal(toggleScale(0.3, 0.3, 0.8), 0.8, "fitted: to 1∶1");
assert.equal(toggleScale(0.8, 0.3, 0.8), 0.3, "1∶1: back to fitted");
assert.equal(toggleScale(2.4, 0.3, 0.8), 0.3, "anywhere else: fitted");
assert.equal(toggleScale(0.3005, 0.3, 0.8), 0.8, "about fitted is fitted");
// One smaller than the box (it fits at 1∶1): 1∶1 ↔ 2×.
assert.equal(toggleScale(1, 1, 1), 2, "1∶1: twice");
assert.equal(toggleScale(2, 1, 1), 1, "twice: 1∶1");
assert.equal(toggleScale(5, 1, 1), 1, "anywhere else: 1∶1");
assert.equal(toggleScale(0.5, 0.5, 0.5), 1, "a screen of 2: its 1∶1 is 0.5, twice that 1");

console.log("pan-zoom: ok");
