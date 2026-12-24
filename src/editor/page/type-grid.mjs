import { BLOCK_TYPES, TYPE_INFO } from "../components/registry.mjs";
import { onPreferences } from "../../shared/preferences.mjs";
import { Z } from "../../shared/layers.mjs";
import { gestureLock } from "./gesture.mjs";
import { LIFTED, NEAR, PLACE, createGlide, createLift, settle } from "./lift.mjs";
import { pageOfType } from "./page-objects.mjs";
import { pageProfile } from "./profile.mjs";
import { tooltip } from "./tooltip.mjs";
import { dragged, keepPlaces, placeOf, readPlaces, sorted } from "./type-order.mjs";
import { addStyle, element, mount } from "./ui.mjs";
import { t } from "../../shared/i18n/index.mjs";

// The types a block can be turned into, as icons side by side, the block's
// own type marked: the top of the block menu (block-menu/) and the format bar's "turn into"
// (format-bar/). The buttons are the format bar's (32×28px, 4px apart; the current one marked as
// a pressed tool of the bar is, its icon's lines in the bar's blue, --ge-accent, and no fill of its
// own, so the pointer's gray fills it as any other), so both read alike. Each icon names its type, and its Markdown shortcut, in a tooltip.
// A type that says `corner` has no cell of its own but the gray corner of that type's (a split
// button): 小字's of 文本's, so 文本 and the headings fill one line. The corner shows only with the
// pointer (or the keys) on the cell, or, blue, when the block is of that type. It is a click target
// only, not in the arrow keys' path. A type that says `preload` has what it needs loaded as soon as
// the grid offers it, and a block with text waits for it to be turned into that type (preloading).
// They stand in the reader's order, one for every grid (type-order.mjs), which the reader changes here as the format bar's
// buttons' is changed (lift.mjs, the same press, slide and landing): an icon pressed and dragged goes where its copy's middle
// is, the others giving way; let go it stays, let go further than NEAR from the grid, or given up (Esc), it goes back. 文本 goes
// with its corner, whichever of the two was pressed. Nothing says so on the card, and nothing puts the default back.

const CELL = 32; // a button's width
const TALL = 28; // and its height
const GAP = 4;
const SIDE = 6; // the room left and right of the grid in the block menu: the card's padding (--ge-card-pad, 5) and 1px, so its icons stand 12px from the card's side, as its rows' do
const CORNER = 13; // the 小字 corner's legs: its right angle rounded off by the cell's own corner,
// its other two corners a little (2.5px back from each tip along both sides).
const TRIANGLE = "M13 2.5L13 13L2.5 13Q0 13 1.77 11.23L11.23 1.77Q13 0 13 2.5Z";

const STYLE = `
  ${gestureLock("data-ge-type-drag", { cursor: "grabbing", select: true, holder: ".ge-types" })}
  /* In a menu card (the block menu) the card's padding is its room at the sides; it stands in the middle of the card. */
  .ge-types { display: grid; grid-template-columns: repeat(var(--ge-types-columns, 6), ${CELL}px); justify-content: center; gap: ${GAP}px; padding: 3px 0 2px; }
  .ge-type { display: flex; align-items: center; justify-content: center; width: ${CELL}px; height: ${TALL}px; padding: 0; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-ico); cursor: pointer; }
  .ge-type:hover, .ge-type[data-active] { background: var(--ge-hover-row); }
  .ge-type:active { background: var(--ge-press); }
  /* The block's own type: its icon in the accent, no fill of its own (the owner's 2026-11-17: no pale blue behind it). */
  .ge-type[aria-current="true"] { color: var(--ge-accent); }
  .ge-type-pair { position: relative; border-radius: var(--ge-r-ctl); overflow: hidden; }
  /* The button is the triangle itself (its clip-path: a pointer's hit follows it), not the square it is drawn in, half of which was
     a click on 小字 where the reader pointed at 文本 (the reader's 2026-12-04: it took almost half of 文本's button). */
  .ge-type-corner { position: absolute; right: 0; bottom: 0; width: ${CORNER}px; height: ${CORNER}px; padding: 0; border: 0; background: transparent; cursor: pointer; clip-path: path("${TRIANGLE}"); }
  .ge-type-corner::before { content: ""; position: absolute; inset: 0; background: light-dark(rgb(55 53 47 / 12%), rgb(255 255 255 / 13%)); opacity: 0; transition: background 20ms ease-in, opacity 120ms ease-out; }
  .ge-type-pair:is(:hover, :has(.ge-type[data-active]), :has(.ge-type-corner[aria-current="true"])) .ge-type-corner::before { opacity: 1; }
  .ge-type-corner:hover::before { background: light-dark(rgb(55 53 47 / 30%), rgb(255 255 255 / 28%)); }
  .ge-type-corner[aria-current="true"]::before { background: var(--ge-accent); }
  .ge-type svg { display: block; width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
  /* An icon dragged: its place an empty one, faintly filled, where it would land; its copy over every card, under the pointer. */
  .ge-types > [${PLACE}] { background: var(--ge-hover-row); }
  .ge-types > [${PLACE}] > * { visibility: hidden; }
  .ge-type-ghost { position: fixed; z-index: ${Z.menu}; }
`;

/** What `type` still waits for on the page (`preload`, its page object's): the promise of its coming, or null when nothing. */
export function preloading(type) {
  return BLOCK_TYPES[type].preload ? pageOfType(type)?.preload(type) ?? null : null;
}

/** How wide a grid of `columns` is, its padding included (the block menu is as wide as its grid). */
export const gridWidth = (columns) => columns * CELL + (columns - 1) * GAP + 2 * SIDE;

/** The block menu's grid: types on a line; the menu as wide as it. A card of a few actions (a table's
 * row or column menu) is as wide as the block menu. */
export const MENU_COLUMNS = 5;
export const MENU_WIDTH = gridWidth(MENU_COLUMNS);

/**
 * A grid of `types` (block type names), `current` marked; choosing one calls `choose(type)`.
 * `columns`: how many fit on a line. They stand in the reader's order; its cells, in order, are its `.ge-type` buttons, and
 * `reordered()` is called when that has changed (one dragged, here or in another window).
 */
export function typeGrid(types, current, choose, { columns = 6, reordered = () => {} } = {}) {
  addStyle(STYLE);
  for (const type of types) preloading(type);
  const grid = element("div", { class: "ge-types", role: "group", "aria-label": t("转换为") });
  grid.style.setProperty("--ge-types-columns", String(columns));
  const button = (type, className, html = "") => {
    const { label, hint } = TYPE_INFO[type];
    const node = element("button", { type: "button", class: className, "aria-label": label, "aria-current": String(type === current), html });
    node.addEventListener("mousedown", (event) => event.preventDefault()); // the caret stays until the block turns
    node.addEventListener("click", () => choose(type));
    // "---" and "```" turn a block on their own; the others take a space after them.
    tooltip(node, type === current ? t("{0}（当前）", label) : label, hint ? t("Markdown：{0}", `${hint}${/^(---|```)$/.test(hint) ? "" : t(" 空格")}`) : null);
    return node;
  };
  const corners = new Map(types.filter((type) => types.includes(BLOCK_TYPES[type].corner)).map((type) => [BLOCK_TYPES[type].corner, type]));
  const cornered = new Set(corners.values());
  const cells = new Map(); // a place of the order (type-order.mjs) -> what stands there
  for (const type of types) {
    if (cornered.has(type)) continue;
    const cell = button(type, "ge-type", TYPE_INFO[type].icon);
    if (corners.has(type)) {
      const pair = element("div", { class: "ge-type-pair" });
      pair.append(cell, button(corners.get(type), "ge-type-corner"));
      cells.set(placeOf(type), pair);
    } else cells.set(placeOf(type), cell);
  }
  sortable(grid, cells, columns, reordered);
  return grid;
}

// ---------- the reader's order: an icon dragged ----------

const kind = () => (pageProfile() ? "markdown" : "gallery"); // whose order it is, as the format bar's (format-bar/bar.mjs)

// The grids there are, each { root, cells, columns, shown (its places, in order), lay(places, place), glide(change), reordered }.
const grids = new Set();
let drags = null; // what drags an icon of any of them, made with the first

function sortable(root, cells, columns, reordered) {
  const grid = {
    root, cells, columns, reordered,
    shown: sorted(cells.keys(), readPlaces(kind())),
    /** Its cells as `places` has them, `place` drawn as the empty one. */
    lay(places, place = null) {
      if (places.some((each, index) => root.children[index] !== cells.get(each))) root.replaceChildren(...places.map((each) => cells.get(each)));
      for (const [each, cell] of cells) cell.toggleAttribute(PLACE, each === place);
    },
    glide: createGlide({ nodes: () => [...cells.values()] }),
  };
  grid.lay(grid.shown);
  drags ??= createDrags();
  for (const old of grids) if (!old.root.isConnected) grids.delete(old); // those of cards closed since
  grids.add(grid);
  root.addEventListener("pointerdown", (event) => {
    const place = [...cells.keys()].find((each) => cells.get(each).contains(event.target));
    if (place !== undefined && cells.size > 1) drags.press(event, { grid, place });
  });
}

function createDrags() {
  let drag = null; // { grid, place, home, at: where it was lifted and where it would land, ghost, offset: the pointer from its corner }
  let settling = null; // a copy settling into its place: what puts it there at once
  const lifts = createLift({ attribute: "data-ge-type-drag", lift, follow, end });

  function lift({ grid, place }, point) {
    const cell = grid.cells.get(place);
    const rect = cell.getBoundingClientRect();
    const copy = cell.cloneNode(true);
    for (const each of [copy, ...copy.querySelectorAll("[data-active]")]) each.removeAttribute("data-active");
    const ghost = element("div", { class: `${LIFTED} ge-type-ghost`, "aria-hidden": "true" }, copy);
    ghost.inert = true;
    const home = grid.shown.indexOf(place);
    drag = { grid, place, home, at: home, ghost: mount(ghost), offset: { x: point.x - rect.left, y: point.y - rect.top } };
    grid.lay(grid.shown, place);
  }

  // The copy at the pointer, the point grabbed under it; where it lands, by its middle.
  function follow(x, y) {
    const { grid, place, home, ghost, offset } = drag;
    const [left, top] = [x - offset.x, y - offset.y];
    ghost.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    const landed = landing(grid, left + CELL / 2, top + TALL / 2);
    ghost.toggleAttribute("data-away", landed === null);
    const at = landed ?? home; // too far: its place back where it was lifted (let go there, nothing moves)
    if (at === drag.at) return;
    drag.at = at;
    grid.glide(() => grid.lay(put(grid.shown, place, at), place));
  }

  // The place of the grid at a point, or null too far from it: the places stand still while an icon is dragged.
  function landing({ root, columns, cells }, x, y) {
    const rect = root.getBoundingClientRect();
    const lines = Math.ceil(cells.size / columns);
    const [width, height] = [columns * (CELL + GAP) - GAP, lines * (TALL + GAP) - GAP];
    const left = rect.left + (rect.width - width) / 2;
    const top = rect.top + (parseFloat(getComputedStyle(root).paddingTop) || 0);
    if (x < left - NEAR || x > left + width + NEAR || y < top - NEAR || y > top + height + NEAR) return null;
    const step = (at, size, most) => Math.max(0, Math.min(most - 1, Math.floor((at + GAP / 2) / (size + GAP))));
    return Math.min(step(y - top, TALL, lines) * columns + step(x - left, CELL, columns), cells.size - 1);
  }

  // Let go (`keep`) or given up: the order kept, or as it was; the copy settles into its place.
  function end(keep) {
    const { grid, place, home, at, ghost } = drag;
    drag = null;
    const cell = grid.cells.get(place);
    if (keep && at !== home) {
      keepPlaces(kind(), dragged(readPlaces(kind()), grid.shown, place, at));
      grid.shown = put(grid.shown, place, at);
      grid.reordered();
    } else if (at !== home) grid.glide(() => grid.lay(grid.shown, place));
    const rect = cell.getClientRects().length > 0 ? cell.getBoundingClientRect() : null; // none: its card has gone
    settling = settle(ghost, rect && [{ transform: ghost.style.transform }, { transform: `translate(${rect.left}px, ${rect.top}px)` }], () => {
      settling = null;
      cell.removeAttribute(PLACE);
    });
  }

  // The order changed in another window: the grids here follow (the format bar's: a block's menu closes as its window loses
  // the focus, and is made of the order as it opens).
  onPreferences(() => {
    if (lifts.active) return;
    for (const grid of grids) {
      const next = sorted(grid.cells.keys(), readPlaces(kind()));
      if (!grid.root.isConnected || next.join() === grid.shown.join()) continue;
      grid.shown = next;
      grid.lay(next);
      grid.reordered();
    }
  });

  return {
    press(event, item) {
      if (event.button !== 0 || lifts.active) return;
      settling?.();
      lifts.press(event, item, item.grid.root);
    },
  };
}

// `places` with `place` at `at` of the others.
function put(places, place, at) {
  const others = places.filter((each) => each !== place);
  others.splice(at, 0, place);
  return others;
}
