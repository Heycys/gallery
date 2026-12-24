// Zooming and moving a picture in a box: one way of doing it for the workbench's picture view (src/workbench/app/features/preview/
// ImageView.tsx, a file of 全部文件 shown as it is) and the page editor's viewer (src/editor/components/image/viewer.mjs, a picture
// of the page opened large). A view is { scale, x, y }: the picture drawn `scale` times its size (the workbench's: CSS pixels to one
// pixel of the picture; the editor's: times the size it fits the window at), its middle `x`, `y` CSS pixels off the box's middle (a
// translate, then a scale about the picture's middle). A box and a size are { width, height } in CSS pixels. Numbers alone: no
// element, no window, so a unit holds each (tests/unit/pan-zoom.mjs).
//
// `foot` (0: none, the editor's): how much of the box's bottom is taken by a bar floating over it (the workbench's picture bar). A picture
// is fitted above it, and one that fits there stands clear of it; a small one keeps the box's exact middle, and one larger than the
// room above the bar can be moved until its last row is above it. There is no step between the three.

/** @typedef {{ scale: number, x: number, y: number }} View */
/** @typedef {{ width: number, height: number }} Size */
/** @typedef {{ x: number, y: number }} Point */
/** @typedef {{ min?: number, max?: number, places?: number | null }} Range */

/** How fast the wheel zooms: e^(−deltaY × WHEEL) for a delta in pixels (the editor's viewer had it before the workbench's). */
export const WHEEL = 0.0015;
/** A line of the wheel (deltaMode 1, Firefox's mouse) and a page (deltaMode 2) in pixels. */
export const WHEEL_LINE = 16;
export const WHEEL_PAGE = 800;

const clamp = (value, least, most) => Math.max(least, Math.min(most, value));
// A coordinate as a plain number: -0 is 0 (a view compared whole holds no sign of zero).
const plain = (value) => value + 0;

/**
 * The scale at which a picture of `size` fits in `box` with `gap` CSS pixels left on each side, never past `cap` (the workbench's
 * 1∶1, the editor's 1: a picture is never enlarged to fit). A picture of no size is 1, a box smaller than its gaps 1 pixel each way.
 * @param {Size} box @param {Size} size @param {{ gap?: number, cap?: number, foot?: number }} [options] @returns {number}
 */
export function fit(box, size, { gap = 0, cap = Infinity, foot = 0 } = {}) {
  if (!(size?.width > 0 && size?.height > 0)) return 1;
  const across = Math.max(1, box.width - 2 * gap);
  const down = Math.max(1, box.height - gap - Math.max(gap, foot));
  return Math.min(cap, across / size.width, down / size.height);
}

/** `value` held to `range` ({ min, max }), rounded first to `range.places` decimals when it says (the editor's 3: its percentage). @param {number} value @param {Range} [range] @returns {number} */
export function clampScale(value, { min = 0, max = Infinity, places = null } = {}) {
  const rounded = places === null ? value : Math.round(value * 10 ** places) / 10 ** places;
  return clamp(rounded, min, max);
}

/**
 * `view` at scale `scale` (clampScale by `range`), the point `at` ({ x, y } off the box's middle, the pointer's) staying where it is
 * on the screen: the pixel under it before is the pixel under it after (x' = at − (at − x) × k, k the new scale over the old). With
 * no point the move is kept as it was (the editor's buttons and keys); the workbench passes its box's middle, { x: 0, y: 0 }.
 * @param {View} view @param {number} scale @param {Point | null} [at] @param {Range} [range] @returns {View}
 */
export function zoomTo(view, scale, at = null, range = {}) {
  const next = clampScale(scale, range);
  if (!at || !(view.scale > 0)) return { scale: next, x: view.x, y: view.y };
  const k = next / view.scale;
  return { scale: next, x: plain(at.x - (at.x - view.x) * k), y: plain(at.y - (at.y - view.y) * k) };
}

/** `view` zoomed by `factor` (2: twice as large) about `at`, as zoomTo. @type {(view: View, factor: number, at?: Point | null, range?: Range) => View} */
export const zoomAround = (view, factor, at = null, range = {}) => zoomTo(view, view.scale * factor, at, range);

/** The factor one wheel event zooms by: its delta in pixels (a line's WHEEL_LINE, a page's WHEEL_PAGE), down a smaller picture. @param {number} deltaY @param {number} [deltaMode] @returns {number} */
export function wheelFactor(deltaY, deltaMode = 0) {
  const pixels = deltaY * (deltaMode === 1 ? WHEEL_LINE : deltaMode === 2 ? WHEEL_PAGE : 1);
  return Math.exp(-pixels * WHEEL);
}

/**
 * `view` moved no farther than its picture's edges: a picture narrower than the box (or lower) stays in the middle that way, a wider
 * one never shows the box past its edge (its middle at most half the difference off the box's), but for the `foot` under it.
 * @param {View} view @param {Size} box @param {Size} size @param {{ foot?: number }} [options] @returns {View}
 */
export function clampPan(view, box, size, { foot = 0 } = {}) {
  const across = Math.max(0, (size.width * view.scale - box.width) / 2);
  const over = (size.height * view.scale - box.height) / 2;
  // The highest it may stand (its last row just above the foot), and the lowest (its first row at the box's top).
  const high = -over - foot;
  const y = 2 * over + foot > 0 ? clamp(view.y, high, over) : Math.min(0, high);
  return { scale: view.scale, x: plain(clamp(view.x, -across, across)), y: plain(y) };
}

/** Whether a picture of `size` at `view` is larger than `box` either way (its height, than what is above the `foot`), so that it can be moved. @type {(view: View, box: Size, size: Size, options?: { foot?: number }) => boolean} */
export const movable = (view, box, size, { foot = 0 } = {}) => size.width * view.scale > box.width + 0.5 || size.height * view.scale > box.height - foot + 0.5;

/**
 * Where a double-click takes the workbench's view (the scale; zoomTo about the point clicked): between `fitted` (the picture fitted
 * to the box) and `one` (1∶1, a pixel of the picture to a pixel of the screen), whichever is further from where it is; a picture
 * that fits at 1∶1 already (smaller than the box) between 1∶1 and twice that.
 * @param {number} scale @param {number} fitted @param {number} one @returns {number}
 */
export function toggleScale(scale, fitted, one) {
  const near = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.005;
  if (fitted >= one || near(fitted, one)) return near(scale, one) ? one * 2 : one;
  return near(scale, fitted) ? one : fitted;
}
