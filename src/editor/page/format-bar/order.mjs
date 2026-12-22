import { FROM_SELECTION } from "../../components/registry.mjs";
import { preference, setPreference } from "../../../shared/preferences.mjs";

// The format bar's order (docs/editor.md "The format bar's order"; the user's 2026-12-16: 选中文字选项卡是支持按住按钮然后拖动排序的…
// 支持把更多的拖出来，或外面的拖进更多选项卡里面，这个是全局，这样用户就可以自己自定义这个面板了): which buttons stand on the bar, in
// its rows of four (two, one for three or fewer: barRows; one button at least), and which are rows of its 更多, in their
// order. 更多 itself is always the last place of the bar's last row and the type row (转换为) below the rows is not one of them. Two kinds of page, two orders, each with its own buttons: a Gallery
// document's and a Markdown page's (a page of a profile: profile.mjs). The reader's order
// is a preference of the UI (shared/preferences.mjs formatBarOrder, formatBarOrderMarkdown), one for every document, in
// localStorage, which the workbench and every page share. Pure but for read() and keep(); tests/unit/format-bar-order.mjs holds it.
//
// An order is { bar: [id], more: [id] }, an id a button's (its data-tool): the brush, a mark, a panel's button, a block made
// from the selected text (a type of FROM_SELECTION), 复制为富文本 (rich) and 批注 (annotate). A Markdown page of an Obsidian vault has
// 高亮 (highlight, ==…==) too, first in 更多 (the bar's seven places the user's order of 2026-12-16): a page of no vault has not that
// button (bar.mjs `has`), its place none of what it shows. Since 052-md-marks a Markdown page has 文字颜色 and 下划线 too (<span
// style>, <u>), the last rows of its 更多: the bar the user's order as it was, a reader's kept order given them there (parseOrder).

/** The bar's places for buttons: two rows of four, the last 更多's. */
export const BAR_PLACES = 7;

/** The bar's rows for `count` buttons: one of four (更多 its last place) for three or fewer, else two (the card as tall as it needs). */
export const barRows = (count) => (count <= 3 ? 1 : 2);

const BLOCKS = FROM_SELECTION.map(({ type }) => type); // 脚注, 详情卡片 (their rank)

/**
 * Each kind's buttons in their default order, and the preference its reader's order is kept as. The user's 2026-12-16 put 链接
 * and 批注 on the bar, 代码 and 公式 in 更多; his 2026-12-18 swapped them back (还是把链接和代码换一下，然后把批注和公式换一下): 代码
 * where 链接 stood, 公式 where 批注 stood, and 链接, 批注 in 更多 where those were. Only the default moved: an order the reader
 * dragged is kept as text (orderText) and read back as he left it; one never dragged is kept as "" and so follows this.
 */
export const ORDERS = {
  gallery: {
    key: "formatBarOrder",
    bar: ["brush", "color", "bold", "underline", "clear", "code", "formula"],
    more: ["rich", "link", "annotate", "strike", "italic", ...BLOCKS],
  },
  markdown: {
    key: "formatBarOrderMarkdown",
    bar: ["brush", "bold", "italic", "strike", "clear", "code", "formula"],
    more: ["highlight", "link", "annotate", "color", "underline"],
  },
};

/** The kind's order as `text` says it (`bar|more`, ids by commas), what it does not know left out, what it misses where the default has it. */
export function parseOrder(kind, text) {
  const { bar: shipped, more: also } = ORDERS[kind];
  const known = new Set([...shipped, ...also]);
  const seen = new Set();
  const [bar = "", more = ""] = typeof text === "string" && text.includes("|") ? text.split("|") : [];
  const ids = (part) => part.split(",").map((id) => id.trim()).filter((id) => known.has(id) && !seen.has(id) && seen.add(id));
  const order = { bar: ids(bar), more: ids(more) };
  if (order.bar.length + order.more.length === 0) return defaultOrder(kind);
  if (order.bar.length === 0 && order.more.length > 0) order.bar.push(order.more.shift()); // never a bar of none (reorder.mjs keeps one)
  // One it misses (a button of a later version): in its default place's part, at its end; the bar full, first in 更多.
  for (const id of shipped) if (!seen.has(id)) (order.bar.length < BAR_PLACES ? order.bar : order.more).push(id);
  for (const id of also) if (!seen.has(id)) order.more.push(id);
  return fit(order);
}

/** The order as it is kept: "" for the default. */
export const orderText = (kind, order) => (sameOrder(order, defaultOrder(kind)) ? "" : `${order.bar.join(",")}|${order.more.join(",")}`);

export const defaultOrder = (kind) => ({ bar: [...ORDERS[kind].bar], more: [...ORDERS[kind].more] });

export const sameOrder = (a, b) => a.bar.join() === b.bar.join() && a.more.join() === b.more.join();

// At most BAR_PLACES on the bar: the ones after go first into 更多 (the last of them nearest it).
function fit({ bar, more }) {
  return bar.length <= BAR_PLACES ? { bar, more } : { bar: bar.slice(0, BAR_PLACES), more: [...bar.slice(BAR_PLACES), ...more] };
}

/** The kind's order as the reader keeps it (the default until they drag a button). */
export const readOrder = (kind) => parseOrder(kind, preference(ORDERS[kind].key));

/** Keep the kind's order. */
export const keepOrder = (kind, order) => setPreference(ORDERS[kind].key, orderText(kind, order));

/**
 * What of `order` the page shows: the buttons it has (`has(id)`), in order, and `lent`: in the place of each of the bar's it
 * has not (a page of its own in a frame has no 批注), the first row of 更多 it has stands on the bar, shown there but kept in
 * 更多 (`lent` in the order of those places), so the bar has as many buttons as the reader keeps on it and no place left
 * empty for one the page never has; never none (the first row of 更多 then).
 */
export function shownOrder(order, has) {
  const more = order.more.filter(has);
  const lent = [];
  const lend = () => (lent.push(more[0]), more.shift());
  const bar = order.bar.flatMap((id) => (has(id) ? [id] : more.length > 0 ? [lend()] : []));
  if (bar.length === 0 && more.length > 0) bar.push(lend());
  return { bar, more, lent };
}

/**
 * `shown` (an order the page shows) with `id` moved to `place`: { part: "bar" | "more", at } (before the one now at `at` of
 * that part, `id` taken out). On a bar that is full then, the last button but 更多 goes first into 更多: the one put in pushes
 * it (the user's 挤进「更多」).
 */
export function moved(shown, id, { part, at }) {
  const bar = shown.bar.filter((each) => each !== id);
  const more = shown.more.filter((each) => each !== id);
  const into = part === "bar" ? bar : more;
  into.splice(Math.max(0, Math.min(at, into.length)), 0, id);
  return fit({ bar, more });
}

/**
 * The kept order (`order`, every button of the kind) after the page showed `shown` of it (the buttons it has, moved), `lent`
 * the rows of 更多 it showed in the places of the bar's it has not (shownOrder), `dragged` the one the reader moved (no longer
 * lent: theirs where they put it). A row lent and still on the bar gives its place to the one it stood for and goes back to
 * the front of 更多 (lent again there); one the reader moved off the bar takes the one it stood for into 更多 after it (that
 * place gone); the others the page has not (a page of its own in a frame has no 批注 and no 复制为富文本) go back to their places
 * in their part, a bar full then pushing its last into 更多 first. So the page, shown again, shows what the reader left.
 */
export function merged(order, shown, { lent = [], dragged = null } = {}) {
  const on = new Set([...shown.bar, ...shown.more]);
  const lacking = order.bar.filter((id) => !on.has(id));
  const bar = [...shown.bar];
  const more = [...shown.more];
  const stood = new Set();
  const back = [];
  lent.forEach((id, index) => {
    const at = bar.indexOf(id);
    if (index >= lacking.length) return;
    if (id === dragged && at < 0) { // the reader took that place off the bar: the one it stood for goes into 更多 after it
      more.splice(more.indexOf(id) + 1, 0, lacking[index]);
      stood.add(lacking[index]);
      return;
    }
    if (id === dragged || at < 0) return;
    bar[at] = lacking[index];
    stood.add(lacking[index]);
    back.push(id);
  });
  more.unshift(...back); // first among those the page has, as they were lent: lent again
  order.bar.forEach((id, index) => { if (!on.has(id) && !stood.has(id)) bar.splice(Math.min(index, bar.length), 0, id); });
  for (const id of order.more) if (!on.has(id)) more.splice(placeAmong(more, id, order.more), 0, id);
  return fit({ bar, more });
}

// Where `id` goes back among `ids`: before the first of them that comes after it in `kept`, else at their end.
function placeAmong(ids, id, kept) {
  const after = kept.slice(kept.indexOf(id) + 1);
  const at = ids.findIndex((each) => after.includes(each));
  return at < 0 ? ids.length : at;
}
