// A picture turned by quarters and cropped, as numbers (the workbench's picture view, docs/workbench.md "File views"): what is kept of
// it, where that is once it is turned, the frame dragged over it, and which of its bar's buttons a pane has room for. An edit is
// { turns, crop }: `crop` the part kept ({ x, y, width, height } in whole pixels of the picture as it is shown before the edit, upright;
// null: all of it), then turned `turns` quarters clockwise. Pure, no element: a unit holds each (tests/unit/picture-edit.mjs).

/** @typedef {{ width: number, height: number }} Size */
/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** @typedef {{ turns: number, crop: Rect | null }} Edit */

const clamp = (value, least, most) => Math.max(least, Math.min(most, value));
const quarters = (turns) => ((turns % 4) + 4) % 4;

/** The shapes a frame can be held to, the image block's own (src/editor/components/image/crop.mjs): width over height, null 自由. @type {ReadonlyArray<{ id: string, ratio: number | null }>} */
export const SHAPES = Object.freeze([{ id: "free", ratio: null }, { id: "1:1", ratio: 1 }, { id: "4:3", ratio: 4 / 3 }, { id: "3:2", ratio: 3 / 2 }, { id: "16:9", ratio: 16 / 9 }]);

/** A picture of `size` turned `turns` quarters: its two ways changed over by an odd one. @type {(size: Size, turns: number) => Size} */
export const turnedSize = (size, turns) => (quarters(turns) % 2 ? { width: size.height, height: size.width } : { width: size.width, height: size.height });

/** Where part `rect` of a picture of `size` is once the picture is turned `turns` quarters clockwise. @type {(rect: Rect, size: Size, turns: number) => Rect} */
export function turnedRect(rect, size, turns) {
  const right = size.width - rect.x - rect.width;
  const under = size.height - rect.y - rect.height;
  switch (quarters(turns)) {
    case 1: return { x: under, y: rect.x, width: rect.height, height: rect.width };
    case 2: return { x: right, y: under, width: rect.width, height: rect.height };
    case 3: return { x: rect.y, y: right, width: rect.height, height: rect.width };
    default: return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }
}
/** The other way: part `rect` of the picture as turned, in the picture of `size` before. @type {(rect: Rect, size: Size, turns: number) => Rect} */
export const unturnedRect = (rect, size, turns) => turnedRect(rect, turnedSize(size, turns), 4 - quarters(turns));

/** The size of what `edit` leaves of a picture of `size`. @type {(size: Size, edit: Edit | null) => Size} */
export const editedSize = (size, edit) => turnedSize(edit?.crop ?? size, edit?.turns ?? 0);

/** `edit` as it is kept: a crop of the whole picture none, no turn and no crop no edit at all (null). @type {(edit: Edit, size: Size) => Edit | null} */
export function settledEdit(edit, size) {
  const turns = quarters(edit.turns);
  const { crop } = edit;
  const whole = !crop || (crop.x <= 0 && crop.y <= 0 && crop.width >= size.width && crop.height >= size.height);
  return whole && turns === 0 ? null : { turns, crop: whole ? null : crop };
}

/** `frame` in whole pixels, within a picture of `size`, a pixel each way at least; one held to a square stays one. @type {(frame: Rect, size: Size) => Rect} */
export function wholeFrame(frame, size) {
  const width = clamp(Math.round(frame.width), 1, size.width);
  const height = clamp(Math.round(frame.height), 1, size.height);
  return { x: clamp(Math.round(frame.x), 0, size.width - width), y: clamp(Math.round(frame.y), 0, size.height - height), width, height };
}

/**
 * `frame` held to shape `ratio` (null: as it is): about its own middle, its width kept where the picture has the height for it, else as
 * large as fits, never out of the picture.
 * @type {(frame: Rect, ratio: number | null, size: Size) => Rect}
 */
export function shapedFrame(frame, ratio, size) {
  if (!ratio) return frame;
  const width = Math.min(frame.width, size.width, size.height * ratio);
  const height = width / ratio;
  return {
    x: clamp(frame.x + (frame.width - width) / 2, 0, size.width - width),
    y: clamp(frame.y + (frame.height - height) / 2, 0, size.height - height),
    width, height,
  };
}

/** `frame` moved by `dx`, `dy`, never out of the picture. @type {(frame: Rect, dx: number, dy: number, size: Size) => Rect} */
export const movedFrame = (frame, dx, dy, size) => ({ ...frame, x: clamp(frame.x + dx, 0, size.width - frame.width), y: clamp(frame.y + dy, 0, size.height - frame.height) });

/**
 * `frame` sized by its handle `at` ("nw", "n", "ne", "e", "se", "s", "sw", "w") dragged by `dx`, `dy`: the side or corner across from it
 * stays, `least` pixels each way at least (or all the room there is), never out of the picture. Held to `ratio`, a corner follows the
 * pointer the way it is farther out, and a side takes the other way with it about its middle.
 * @type {(frame: Rect, at: string, dx: number, dy: number, size: Size, options?: { ratio?: number | null, least?: number }) => Rect}
 */
export function sizedFrame(frame, at, dx, dy, size, { ratio = null, least = 1 } = {}) {
  const [west, east, north, south] = ["w", "e", "n", "s"].map((side) => at.includes(side));
  const right = frame.x + frame.width;
  const under = frame.y + frame.height;
  // The room from the side that stays to the picture's edge, each way.
  const across = west ? right : east ? size.width - frame.x : size.width;
  const down = north ? under : south ? size.height - frame.y : size.height;
  let width = frame.width + (west ? -dx : east ? dx : 0);
  let height = frame.height + (north ? -dy : south ? dy : 0);
  if (!ratio) {
    if (west || east) width = clamp(width, Math.min(least, across), across);
    if (north || south) height = clamp(height, Math.min(least, down), down);
  } else {
    const middle = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
    const wide = west || east ? across : 2 * Math.min(middle.x, size.width - middle.x);
    const high = north || south ? down : 2 * Math.min(middle.y, size.height - middle.y);
    const most = Math.min(wide, high * ratio);
    const wanted = (west || east) && (north || south) ? Math.max(width, height * ratio) : west || east ? width : height * ratio;
    width = clamp(wanted, Math.min(most, Math.max(least, least * ratio)), most);
    height = width / ratio;
    return {
      x: west ? right - width : east ? frame.x : middle.x - width / 2,
      y: north ? under - height : south ? frame.y : middle.y - height / 2,
      width, height,
    };
  }
  return { x: west ? right - width : frame.x, y: north ? under - height : frame.y, width, height };
}

// ---------- the bar at the bottom of the picture ----------
/** The bar's measures (features/preview/image-view.css draws it so): a button, the gap between two, the bar's own edges, how far it stays off the pane's, the scale's button at its widest, a line between two groups (with its room and its gap), a digit of 3 / 42. */
export const BAR = Object.freeze({ button: 28, gap: 2, edge: 6, off: 12, percent: 56, rule: 11, digit: 8 });

/**
 * Which of the bar's buttons a pane of `room` CSS pixels has the width for: { backdrop, count, turn, crop }. In the order the user gave
 * them the bar holds ‹ 3 / 42 ›, the scale, 裁剪, 旋转, 背景, 复制; narrower, 背景 goes first, then the count, then 旋转, then 裁剪; ‹ ›, the
 * scale and 复制 always stay (what went is in the picture's own menu). `through`: { at, of } where its level has more than one picture,
 * `full`: 退出全屏 at its end.
 * @type {(room: number, options?: { through?: { at: number, of: number } | null, full?: boolean }) => { backdrop: boolean, count: boolean, turn: boolean, crop: boolean }}
 */
export function barHolds(room, { through = null, full = false } = {}) {
  const each = BAR.button + BAR.gap;
  const count = through ? `${through.at} / ${through.of}`.length * BAR.digit + BAR.gap : 0;
  const always = 2 * BAR.edge + BAR.percent + BAR.gap + BAR.rule + BAR.button + (through ? 2 * each + BAR.rule : 0) + (full ? BAR.rule + each : 0);
  const has = { backdrop: true, count: Boolean(through), turn: true, crop: true };
  const wide = () => always + (has.backdrop ? each : 0) + (has.count ? count : 0) + (has.turn ? each : 0) + (has.crop ? each : 0);
  for (const name of /** @type {const} */ (["backdrop", "count", "turn", "crop"])) {
    if (wide() <= room - 2 * BAR.off) break;
    has[name] = false;
  }
  return has;
}
