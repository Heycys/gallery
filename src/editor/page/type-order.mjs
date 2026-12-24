import { BLOCK_TYPES, TURN_INTO } from "../components/registry.mjs";
import { preference, setPreference } from "../../shared/preferences.mjs";

// The order of the icons of the types a block can be turned into (docs/editor.md "The order of the types' icons"; the user's
// 2026-12-22: 既然我们的选择文字选项卡里面的图标按钮都可以拖拽自定义位置，那么这里的建议统一也可以): one order for the block menu's
// grid and the format bar's (type-grid.mjs), which the reader drags. Two kinds of page, two orders (a Gallery document's, a
// Markdown page's), each one for every document: a preference of the UI (shared/preferences.mjs blockTypeOrder,
// blockTypeOrderMarkdown), in localStorage, which the workbench and every page share. Pure but for read and keep;
// tests/unit/type-order.mjs holds it.
//
// An order names every place there is, whatever a grid shows of them (a list item turns into less than a paragraph, a Gallery
// document has no 标题 5): a place is a type, but one that has none of its own stands in another's (placeOf): 小字 in the corner
// of 文本's (`corner`), a vault's 提示块 where every other page's is (`placedAs`). Until the reader drags one, the types' own (`turn`).

/** The preference each kind's order is kept as. */
export const ORDER_KEYS = { gallery: "blockTypeOrder", markdown: "blockTypeOrderMarkdown" };

/** The place a type takes in the order: its own, or the one it stands in. */
export const placeOf = (type) => BLOCK_TYPES[type]?.corner ?? BLOCK_TYPES[type]?.placedAs ?? type;

/** The places as they ship. */
export const DEFAULT_PLACES = Object.freeze(TURN_INTO.filter((type) => placeOf(type) === type));

/**
 * The order `text` says (places by commas): what it does not know left out (a type gone since), one named twice counted once,
 * one it misses (a type come since) right after the place before it by default; nothing it knows: the default.
 */
export function parsePlaces(text) {
  const order = [...new Set((typeof text === "string" ? text : "").split(",").map((id) => id.trim()))].filter((id) => DEFAULT_PLACES.includes(id));
  if (order.length === 0) return [...DEFAULT_PLACES];
  DEFAULT_PLACES.forEach((id, index) => {
    if (!order.includes(id)) order.splice(order.indexOf(DEFAULT_PLACES[index - 1]) + 1, 0, id);
  });
  return order;
}

/** The order as it is kept: "" for the default, which then follows a later version's. */
export const placesText = (order) => (order.join() === DEFAULT_PLACES.join() ? "" : order.join());

/** The kind's order as the reader keeps it. */
export const readPlaces = (kind) => parsePlaces(preference(ORDER_KEYS[kind]));

/** Keep the kind's order. */
export const keepPlaces = (kind, order) => setPreference(ORDER_KEYS[kind], placesText(order));

/** `places` (those a grid shows) in `order`. */
export function sorted(places, order) {
  const at = (place) => (order.includes(place) ? order.indexOf(place) : order.length);
  return [...places].sort((a, b) => at(a) - at(b));
}

/**
 * `order` after the reader dragged `place` to `at` of a grid that shows `shown` of it (in its order; `at` counted with `place`
 * taken out): it goes no further than it was dragged, right after the last one it passed, or right before when it was dragged
 * towards the start; the places the grid does not show keep theirs among the others.
 */
export function dragged(order, shown, place, at) {
  const from = shown.indexOf(place);
  if (from < 0 || at === from || !order.includes(place)) return order;
  const others = shown.filter((each) => each !== place);
  const rest = order.filter((each) => each !== place);
  rest.splice(at > from ? rest.indexOf(others[at - 1]) + 1 : rest.indexOf(others[at]), 0, place);
  return rest;
}
