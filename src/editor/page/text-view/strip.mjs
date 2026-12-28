import { el } from "../data-view/tree.mjs";
import { local } from "../storage.mjs";

// The preview strip of a text (docs/folders.md "Plain text" "The preview strip"; the user's 2026-12-27:
// 代码或只要是源码视图里面，右上角应该是像vscode一样有一个可点击滚动预览条): the whole text in tiny down the page's right edge, left of its
// scrollbar, as VS Code's minimap has it: a character a device pixel wide and two high (two and four on a screen of twice the
// pixels), 120 of a line, in the color it has in the text, a line that wraps in as many rows as it takes there; the part the window
// shows marked over it. A press goes to the line under it, a drag of the mark (or on from the press) scrolls, the wheel over it
// scrolls the text. One strip for the text page (./index.mjs, `editorText` below) and the page of a file read in pieces
// (./stream.mjs): what it draws it asks of a `text`, and nothing of it is in the text's own way:
//   - drawn on a canvas for the lines near the window alone (what shows of the strip and SPARE rows over and under it), so 100,000
//     lines cost what 1,000 do; a scroll moves the canvas (a transform) and draws again only past what is drawn;
//   - never while a key is handled: typed, the text is drawn again a pause later, when the page is idle; first when the page is up;
//   - a text longer than the strip slides under the window's mark, the mark going from the strip's top to its bottom as the text
//     goes from its start to its end; the lines beside the mark are those the window shows, whatever the heights far from it are;
//   - its room is kept free beside the text (--tv-strip on the page's root), so it covers no word: from the page's first frame where
//     the text looks taller than the window (expect), never a jump as the strip comes;
//   - not there for a text the window holds whole, in a pane narrower than LEAST (a phone, a narrow half of a split window), where no
//     pointer hovers (a finger is wider than a page of it), turned off (显示 › 预览条, kept in this browser for every text), printed;
//   - no part of the page to a screen reader (aria-hidden), never focused.

const KEY = "gallery-text-strip";
const COLUMNS = 120; // the characters of a line drawn, at most
const LEAST = 600; // px: a pane narrower than this has no strip
const SIDE = 4; // px left and right of its characters
const SPARE = 200; // rows drawn over and under what shows
const LATER = 150; // ms after the last change of the text
const TAB = 4;
const TINTED_MOST = 400_000; // characters whose colors are asked at once, at most
const LINE_PADDING = 28; // px: a line's own, left and right (src/editor/surface/index.mjs LOOK .cm-line)

const STYLE = `
  .tv-strip { position: fixed; z-index: 1; overflow: hidden; background: var(--tv-bg); cursor: default; user-select: none; touch-action: none; contain: strict; }
  .tv-strip[hidden] { display: none; }
  .tv-strip > * { position: absolute; left: 0; top: 0; display: block; will-change: transform; }
  .tv-strip-view { width: 100%; background: var(--ge-hover-row); transition: background-color 120ms ease; }
  .tv-strip:hover > .tv-strip-view { background: var(--ge-press); }
  .tv-strip[data-drag] > .tv-strip-view { background: light-dark(rgb(33 27 23 / 15%), rgb(255 255 255 / 16%)); }
  .tv-editor .cm-scroller { margin-right: var(--tv-strip, 0px); }
  @media print { .tv-strip { display: none; } .tv-editor .cm-scroller { margin-right: 0; } }
`;

// ---------- its size ----------
// The strip in a pane `width` px wide on this screen: { ratio, cell (a character's width in device px; it is twice as high), columns, side
// (device px left and right of them), px (its width, CSS px) }.
function shapeOf(width) {
  const ratio = devicePixelRatio || 1;
  const cell = Math.max(1, Math.floor(ratio));
  // 120 characters from 960px on, fewer in proportion under it (ten at a time: a pane dragged narrower does not wrap its text anew at
  // each px).
  const columns = Math.min(COLUMNS, Math.round(width / 80) * 10);
  const side = Math.round(SIDE * ratio);
  return { ratio, cell, columns, side, px: (columns * cell + 2 * side) / ratio };
}

// ---------- the characters ----------
// How much ink each character has in its cell, a byte a pixel: printed large once and averaged, the densest pixel INK of 255 (a page of
// Chinese is grey, not black). The 94 of ASCII have their own; another narrow one (a letter with an accent, a box's line) takes one of
// theirs, a Chinese one, two cells wide, one of eight.
const WIDE = String.fromCharCode(0x7684, 0x662f, 0x4e2d, 0x56fd, 0x4e8b, 0x66f8, 0x4e00, 0x8b70); // of few strokes and of many
const INK = 210;
const inks = new Map(); // a cell's px -> { narrow, wide }
function inkOf(cell) {
  if (inks.has(cell)) return inks.get(cell);
  const [wide, high] = [10, 16];
  const canvas = document.createElement("canvas");
  canvas.width = wide * (94 + 2 * WIDE.length);
  canvas.height = high;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.font = `bold ${high}px monospace`;
  context.textBaseline = "middle";
  for (let at = 0; at < 94; at++) context.fillText(String.fromCharCode(33 + at), at * wide, high / 2);
  for (let at = 0; at < WIDE.length; at++) context.fillText(WIDE[at], (94 + 2 * at) * wide, high / 2);
  const { data } = context.getImageData(0, 0, canvas.width, high);
  const tall = 2 * cell;
  const all = new Float32Array((94 + 2 * WIDE.length) * cell * tall);
  let most = 0;
  for (let at = 0; at < all.length; at++) {
    const column = Math.floor(at / tall); // a column of cell px after another, each from its top down
    const x = Math.floor((column * wide) / cell);
    const right = Math.max(x + 1, Math.floor(((column + 1) * wide) / cell));
    const y = Math.floor(((at % tall) * high) / tall);
    const bottom = Math.max(y + 1, Math.floor((((at % tall) + 1) * high) / tall));
    let sum = 0;
    for (let row = y; row < bottom; row++) for (let each = x; each < right; each++) sum += data[(row * canvas.width + each) * 4 + 3];
    all[at] = sum / ((bottom - y) * (right - x));
    most = Math.max(most, all[at]);
  }
  const ink = Uint8Array.from(all, (value) => Math.round((value / most) * INK));
  const made = { narrow: ink.subarray(0, 94 * cell * tall), wide: ink.subarray(94 * cell * tall) };
  inks.set(cell, made);
  return made;
}
const isWide = (code) => code >= 0x1100 && (code <= 0x115f || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xdbff) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6));
const isLow = (code) => code >= 0xdc00 && code <= 0xdfff; // a pair's second half: its first drew it
const cellsOf = (code, column) => (code === 9 ? TAB - (column % TAB) : isWide(code) ? 2 : isLow(code) ? 0 : 1);

// Where the rows of line `words` begin (places of it) in a text wrapped at `wrap` columns (0: not wrapped, one row): after a space, a tab
// or a Chinese character, else inside a word.
function rowsOf(words, wrap) {
  if (!wrap || words.length * TAB <= wrap) return [0];
  const rows = [0];
  let column = 0;
  let after = 0; // where the row may be broken, and the column there
  let kept = 0;
  for (let at = 0; at < words.length; at++) {
    const code = words.charCodeAt(at);
    const cells = cellsOf(code, column);
    if (column + cells > wrap && column) {
      const start = after > rows[rows.length - 1] ? after : at;
      column = start === after ? column - kept : 0;
      rows.push(start);
      kept = 0;
    }
    column += cells;
    if (code === 32 || code === 9 || cells === 2) {
      after = at + 1;
      kept = column;
    }
  }
  return rows;
}

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const idle = globalThis.requestIdleCallback ? (run) => requestIdleCallback(run, { timeout: 500 }) : (run) => setTimeout(run, 0);

/**
 * The strip of the page whose text is in `root` (the room it takes is --tv-strip there). `expect(words)`: whether it will be there,
 * guessed of the text before it is laid out, the room taken at once. `start(text)`: drawn from then on, `text` being
 *   watch       the element whose size says that the page's layout changed; `scroller` what scrolls (its scroll event);
 *   frame()     { top, bottom, right, width } of the window onto the text (px of the page's window), `line` px of a line, `wrap` the columns
 *               its long lines wrap at (0: none), `start` where the text's first line is now, `fits` (the window holds it whole),
 *               `at` and `most` the scroll and its end; null while the text is not shown;
 *   count()     its lines; `line(n)` (from 1): { from (its place in the text), words (null: not here yet) };
 *   topLine(y)  { line, share }: the line at `y` px of the window, and how much of it is over that;
 *   colours, tint(from, to, out)  the colors of the characters (surface/strip.mjs stripTints), or none;
 *   marks(from, to, put)  the places marked: put("select" | "note" | "find" | "problem", from, to);
 *   goTo(line, share), scrollTo(at)  the text scrolled;  want(first, last)  the lines the strip shows (a text read in pieces);
 *   wheel(event)  the wheel over the strip, where the browser does not scroll the text by itself (the window does not scroll it).
 * `changed(kind)`: "text" (its words or colors: drawn again a pause later), "marks" (at the next frame), none (its place alone).
 * `fits`: whether the pane has room for one (the 显示 card its switch); `on`, `turn(on)`: the switch, for every text in this browser.
 */
export function createStrip({ root }) {
  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.append(style);

  let on = local.get(KEY) !== "off";
  const touch = matchMedia("(hover: none)");
  const fits = (width) => width >= LEAST && !touch.matches;

  let text = null;
  let node = null;
  let ink = null; // the canvas of the characters, the one of the marks under it, the window's mark over both
  let marks = null;
  let mark = null;
  let room = 0;
  let image = null; // the characters' pixels, made again only for another size
  let sheet = null; // what the canvases hold: { key, lines: [{ number, from, words, rows, row }], rows, first, last }
  let shown = null; // where everything stood when last placed
  let stale = false; // the text changed since it was drawn
  let marked = false; // the marks' canvas holds some
  let marking = 0;
  let tints = null; // the colors as they are in the page's theme now
  let frame = 0;
  let later = 0;
  let drag = null;

  function takeRoom(px) {
    if (px === room) return;
    room = px;
    if (px) root.style.setProperty("--tv-strip", `${px}px`);
    else root.style.removeProperty("--tv-strip");
  }

  // ---------- drawn ----------
  // The colors resolved by the page itself (a variable, light-dark()): each as the canvas reads it back.
  function tintsNow() {
    if (tints) return tints;
    const probe = el("i");
    node.append(probe);
    const dot = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const css = (colour) => {
      probe.style.color = colour;
      return getComputedStyle(probe).color;
    };
    tints = {
      words: (text.colours ?? ["var(--tv-text)"]).map((colour) => {
        dot.clearRect(0, 0, 1, 1);
        dot.fillStyle = css(colour);
        dot.fillRect(0, 0, 1, 1);
        const [red, green, blue, alpha] = dot.getImageData(0, 0, 1, 1).data;
        return { rgb: (blue << 16) | (green << 8) | red, alpha: alpha / 255 };
      }),
      select: css("var(--tv-select)"),
      note: css("var(--ge-note-hot-line)"),
      find: css("var(--tv-find-ring)"),
      problem: css("var(--ge-red)"),
    };
    probe.remove();
    return tints;
  }

  // The lines of the sheet: from the line at the window's top, up and down as far as the sheet goes.
  function layOut(spot) {
    const { shape, pitch, wrap, height, top, here } = spot;
    const count = text.count();
    const read = (number) => {
      const { from, words } = text.line(number);
      return { number, from, words: words ?? "", rows: rowsOf(words ?? "", wrap), row: 0 };
    };
    const lines = [];
    let line = read(here.line);
    const begin = Math.floor(here.share * line.rows.length - top / pitch) - SPARE; // the sheet's first row, counted from that line's first
    const rows = Math.ceil(height / pitch) + 2 * SPARE;
    line.row = -begin;
    lines.push(line);
    for (let number = here.line - 1; number >= 1 && line.row > 0; number--) {
      const before = read(number);
      before.row = line.row - before.rows.length;
      lines.push((line = before));
    }
    lines.reverse();
    line = lines[lines.length - 1];
    for (let number = here.line + 1; number <= count && line.row + line.rows.length < rows; number++) {
      const next = read(number);
      next.row = line.row + line.rows.length;
      lines.push((line = next));
    }
    return { key: keyOf(spot), lines, rows, shape, wrap, first: lines[0].number === 1 && lines[0].row >= 0, last: line.number === count && line.row + line.rows.length <= rows };
  }

  const keyOf = ({ shape, wrap, height }) => `${shape.ratio} ${shape.columns} ${wrap} ${height}`;

  function draw(spot) {
    clearTimeout(later);
    later = 0;
    stale = false;
    sheet = layOut(spot);
    const { shape: { cell, columns, side, ratio }, lines, rows, wrap } = sheet;
    const tall = 2 * cell;
    const width = columns * cell + 2 * side;
    const height = rows * tall;
    for (const canvas of [ink, marks]) {
      if (canvas.width === width && canvas.height === height) continue;
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${width / ratio}px`;
      canvas.style.height = `${height / ratio}px`;
    }
    const context = ink.getContext("2d");
    if (image?.width === width && image.height === height) image.data.fill(0);
    else image = context.createImageData(width, height);
    const pixels = new Uint32Array(image.data.buffer);
    const { words: colours } = tintsNow();
    const { narrow, wide } = inkOf(cell);
    // The characters the sheet holds, from the first line's first row in it to the last's: their colors in one ask.
    const end = (line) => (wrap ? line.rows[rows - line.row] ?? line.words.length : Math.min(line.words.length, columns));
    const from = lines[0].from + (lines[0].rows[-lines[0].row] ?? 0);
    const to = Math.max(from, lines[lines.length - 1].from + end(lines[lines.length - 1]));
    const kinds = text.tint && to - from <= TINTED_MOST ? new Uint8Array(to - from) : null;
    if (kinds) text.tint(from, to, kinds);
    for (const line of lines) {
      const { words } = line;
      for (let at = 0; at < line.rows.length; at++) {
        const y = (line.row + at) * tall;
        if (y < 0) continue;
        if (y >= height) break;
        const stop = line.rows[at + 1] ?? words.length;
        for (let each = line.rows[at], column = 0; each < stop && column < columns; each++) {
          const code = words.charCodeAt(each);
          const cells = cellsOf(code, column);
          if (code > 32 && cells) {
            const { rgb, alpha } = colours[kinds ? kinds[line.from + each - from] ?? 0 : 0];
            const shade = cells === 2 ? wide : narrow;
            let next = (cells === 2 ? (code % WIDE.length) * 2 : (code - 33) % 94) * cell * tall;
            const right = Math.min(columns, column + cells) * cell;
            for (let x = column * cell; x < right; x++) {
              for (let down = 0; down < tall; down++) pixels[(y + down) * width + side + x] = (Math.round(shade[next++] * alpha) << 24) | rgb;
            }
          }
          column += cells;
        }
      }
    }
    context.putImageData(image, 0, 0);
    drawMarks();
    text.want?.(lines[0].number, lines[lines.length - 1].number);
  }

  // The sheet's line that holds place `at` of the text, and the row and the column it stands at there.
  function standsAt(at) {
    const { lines } = sheet;
    let low = 0;
    let high = lines.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lines[middle].from <= at) low = middle;
      else high = middle - 1;
    }
    const line = lines[low];
    const place = clamp(at - line.from, 0, line.words.length);
    let row = line.rows.length - 1;
    while (row > 0 && line.rows[row] > place) row--;
    let column = 0;
    for (let each = line.rows[row]; each < place && column < sheet.shape.columns; each++) column += cellsOf(line.words.charCodeAt(each), column);
    return { row: line.row + row, column: Math.min(column, sheet.shape.columns) };
  }
  // The places marked: a selection as it stands in the text; a match, a note and a problem as wide as their words (a character is a pixel:
  // four at least), over a band of their row; a note with a bar at the strip's left edge, as its dot stands in the line numbers' gutter.
  function drawMarks() {
    const context = marks.getContext("2d");
    if (marked) context.clearRect(0, 0, marks.width, marks.height);
    marked = false;
    if (!text.marks) return;
    const { lines, rows, shape: { cell, side } } = sheet;
    const last = lines[lines.length - 1];
    const tall = 2 * cell;
    const colours = tintsNow();
    text.marks(lines[0].from, last.from + last.words.length, (kind, from, to) => {
      const start = standsAt(from);
      const end = standsAt(to);
      marked = true;
      context.fillStyle = colours[kind];
      for (let row = Math.max(0, start.row); row <= Math.min(rows - 1, end.row); row++) {
        const left = row === start.row ? side + start.column * cell : 0;
        const right = row === end.row ? side + end.column * cell : marks.width;
        if (kind !== "select") {
          context.globalAlpha = 0.25;
          context.fillRect(0, row * tall, marks.width, tall);
          context.globalAlpha = 1;
          if (kind === "note") context.fillRect(0, row * tall, Math.max(2, side >> 1), tall);
        }
        context.fillRect(left, row * tall, kind === "select" ? right - left : Math.max(right - left, 4 * cell), tall);
      }
    });
  }

  // ---------- placed ----------
  // What the canvases' top is moved by, px, for the window's top line to stand level with the window's mark; null when that line is not drawn.
  function shiftOf({ here, top, pitch, shape }) {
    const line = sheet.lines[here.line - sheet.lines[0].number];
    if (line?.number !== here.line) return null;
    return Math.round((top - (line.row + here.share * line.rows.length) * pitch) * shape.ratio) / shape.ratio;
  }
  function place() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!text) return;
    const now = text.frame();
    const shows = Boolean(now) && on && !now.fits && fits(now.width);
    if (now) takeRoom(shows ? shapeOf(now.width).px : 0);
    if (node.hidden === shows) node.hidden = !shows;
    if (!shows) {
      shown = null;
      return;
    }
    const shape = shapeOf(now.width);
    const pitch = (2 * shape.cell) / shape.ratio; // a row of the strip, CSS px
    const height = Math.max(0, now.bottom - now.top);
    const seen = (height / now.line) * pitch; // the window's mark
    const free = Math.max(0, height - seen);
    const over = Math.max(0, ((now.top - now.start) / now.line) * pitch); // the text over the window
    const share = now.most > 0 ? clamp(now.at / now.most, 0, 1) : 0;
    const top = Math.min(over, share * free);
    const next = { now, shape, pitch, height, seen, free, top, wrap: now.wrap, here: text.topLine(now.top) };
    const styles = { right: document.documentElement.clientWidth - now.right, top: now.top, width: shape.px, height };
    for (const [name, value] of Object.entries(styles)) if (shown?.styles[name] !== value) node.style[name] = `${value}px`;
    let shift = sheet && sheet.key === keyOf(next) ? shiftOf(next) : null;
    if (shift === null || (shift > 0 && !sheet.first) || (shift + sheet.rows * pitch < height && !sheet.last)) {
      draw(next);
      shift = shiftOf(next);
    }
    if (shown?.shift !== shift) ink.style.transform = marks.style.transform = `translateY(${shift}px)`;
    if (shown?.seen !== seen) mark.style.height = `${seen}px`;
    if (shown?.top !== top) mark.style.transform = `translateY(${top}px)`;
    shown = { ...next, styles, shift };
  }
  const soon = () => {
    if (!frame) frame = requestAnimationFrame(place);
  };
  function again() {
    if (!text) return;
    sheet = null;
    soon();
  }

  // ---------- the pointer ----------
  function goTo(y) {
    const row = (y - shown.shift) / shown.pitch;
    const { lines } = sheet;
    let at = 0;
    while (at < lines.length - 1 && lines[at + 1].row <= row) at++;
    text.goTo(lines[at].number, clamp((row - lines[at].row) / lines[at].rows.length, 0, 1));
  }
  // The window's mark at `top` px of the strip: the text scrolled to where that is.
  function scrollTo(top) {
    const { now, pitch, free } = shown;
    const whole = (now.most / now.line) * pitch; // the way the mark has in a text the strip holds whole
    text.scrollTo(whole <= free ? (top / pitch) * now.line + now.start + now.at - now.top : (clamp(top, 0, free) / free) * now.most);
  }
  function listen() {
    if (text.wheel) node.addEventListener("wheel", text.wheel, { passive: true });
    const yOf = (event) => event.clientY - shown.now.top;
    node.addEventListener("mousedown", (event) => event.preventDefault()); // the text keeps the focus and the caret
    node.addEventListener("contextmenu", (event) => event.preventDefault());
    node.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !shown || !sheet) return;
      const y = yOf(event);
      const held = y >= shown.top && y <= shown.top + shown.seen;
      drag = { y, grab: held ? y - shown.top : null, to: held ? y : null };
      node.setPointerCapture(event.pointerId);
      node.setAttribute("data-drag", "");
      if (held) return;
      goTo(y);
      // The text goes there within the next frame, and the mark with it: only then is it known how far from the mark the pointer is. Where
      // that has gone meanwhile counts from there.
      const mine = drag;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (drag !== mine) return;
        place();
        if (!shown) return;
        mine.grab = mine.y - shown.top;
        if (mine.to !== null) scrollTo(mine.to - mine.grab);
      }));
    });
    node.addEventListener("pointermove", (event) => {
      if (!drag || !shown) return;
      const y = yOf(event);
      if (drag.grab === null) {
        if (Math.abs(y - drag.y) >= 3) drag.to = y;
        return;
      }
      if (drag.to === null && Math.abs(y - drag.y) < 3) return;
      drag.to = y;
      scrollTo(y - drag.grab);
    });
    const done = () => {
      drag = null;
      node.removeAttribute("data-drag");
    };
    node.addEventListener("pointerup", done);
    node.addEventListener("lostpointercapture", done);
  }

  const switched = (value) => {
    on = value;
    soon();
  };

  return {
    get fits() {
      return fits(root.clientWidth);
    },
    get on() {
      return on;
    },
    turn(value) {
      if (value) local.remove(KEY);
      else local.set(KEY, "off");
      switched(value);
    },
    expect(words) {
      const width = root.clientWidth;
      if (!on || !fits(width)) return;
      const look = getComputedStyle(root);
      const lines = innerHeight / parseFloat(look.getPropertyValue("--tv-line"));
      const columns = (width - shapeOf(width).px - LINE_PADDING - 40) / (0.55 * parseFloat(look.getPropertyValue("--tv-size")));
      let rows = 0;
      for (let from = 0; from <= words.length && rows <= lines;) {
        const end = words.indexOf("\n", from);
        const stop = end < 0 ? words.length : end;
        rows += Math.max(1, Math.ceil((stop - from) / columns));
        from = stop + 1;
      }
      if (rows > lines) takeRoom(shapeOf(width).px);
    },
    start(made) {
      if (text) return;
      idle(() => {
        text = made;
        node = el("div", "tv-strip");
        node.setAttribute("aria-hidden", "true");
        node.hidden = true;
        marks = el("canvas");
        ink = el("canvas");
        mark = el("div", "tv-strip-view");
        node.append(marks, ink, mark);
        root.append(node);
        listen();
        text.scroller.addEventListener("scroll", soon, { passive: true });
        addEventListener("resize", soon);
        new ResizeObserver(soon).observe(text.watch);
        const themed = () => {
          tints = null;
          again();
        };
        new MutationObserver(themed).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
        matchMedia("(prefers-color-scheme: dark)").addEventListener("change", themed);
        touch.addEventListener("change", soon);
        addEventListener("storage", (event) => {
          if (event.key === KEY || event.key === null) switched(local.get(KEY) !== "off");
        });
        soon();
      });
    },
    changed(kind = null) {
      if (!text) return;
      if (kind === "text") {
        stale = true;
        clearTimeout(later);
        later = setTimeout(() => idle(() => stale && again()), LATER);
      } else if (kind === "marks") {
        marking ||= requestAnimationFrame(() => {
          marking = 0;
          if (sheet && shown && !stale) drawMarks(); // stale: drawn with the text
        });
      } else soon();
    },
  };
}

/** The `text` of an editor of the text surface (`surface`: createTextSurface's, `module`: its module) in `host`, scrolled by the window. */
export function editorText({ surface: { view }, module, host }) {
  const page = document.documentElement;
  return {
    watch: host,
    scroller: window,
    colours: module.tints.colours,
    frame() {
      const box = host.getBoundingClientRect();
      if (!box.width) return null;
      const bar = view.dom.querySelector(".cm-panels-top"); // the find bar, which stays at the window's top over the text's whole width
      const start = view.documentTop;
      const end = start + view.lineBlockAt(view.state.doc.length).bottom;
      const bottom = page.clientHeight;
      return {
        top: Math.max(0, bar ? bar.getBoundingClientRect().bottom : box.top),
        bottom,
        right: box.right,
        width: box.width,
        line: view.defaultLineHeight,
        wrap: view.lineWrapping ? Math.max(1, Math.floor((view.contentDOM.clientWidth - LINE_PADDING) / view.defaultCharacterWidth)) : 0,
        start,
        fits: end + scrollY <= bottom,
        at: scrollY,
        most: page.scrollHeight - bottom,
      };
    },
    count: () => view.state.doc.lines,
    line(number) {
      const line = view.state.doc.line(number);
      return { from: line.from, words: line.text };
    },
    topLine(y) {
      const height = y - view.documentTop;
      const block = view.lineBlockAtHeight(height);
      return { line: view.state.doc.lineAt(block.from).number, share: clamp((height - block.top) / block.height, 0, 1) };
    },
    tint: (from, to, out) => module.tints.fill(view.state, from, to, out),
    marks: (from, to, put) => module.stripMarks(view.state, from, to, put),
    goTo(number, share) {
      const line = view.state.doc.line(number);
      view.dispatch({ effects: module.EditorView.scrollIntoView(line.from + Math.round(share * line.length), { y: "center" }) });
    },
    scrollTo: (at) => scrollTo(scrollX, at),
  };
}
