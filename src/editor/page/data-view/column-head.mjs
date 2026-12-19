// A data file's table's header (docs/folders.md "A column's header"): the table core's own (src/shared/grid/head.mjs: makeHead,
// fillHead, createHead), drawn in the page's places (each header cell where its column stands, the band's, the frozen ones
// sticky): a column's kind's icon (pressed: its kinds, the column's menu on that page; a formula column of Gallery's own, its
// formula's page: ./formula-column.mjs), its name (pressed: typed where it stands with the column's menu under it — a CSV's
// header written into the file's first row as a cell's words are, Enter; a CSV with no header, the name kept in Gallery's
// table.json, its tip says so; a JSONL's key renamed in every line that has it, the file rewritten: grid-control.mjs), a
// sort's button while the pointer is over the column or the rows are sorted by it (pressed: 升序, then 降序, then none; its arrow
// says which, the header's room for it kept while it is: `sorted`), the icon and the name where the column's cells stand (a
// number's and a date's centered unless the column says: al-center, al-right, as a database's header, the user's of
// 2026-12-17), its
// right edge (dragged: its width, the core's resize.mjs), the header dragged (the column moved: a CSV's in its file, a JSONL's in Gallery's order of its keys). The menu is the core's (column-menu.mjs
// propMenu, through the page's host: grid-host.mjs): its kind, a number's format, alignment, a status's options (colors,
// order, a name typed), 筛选, 升序, 降序, 固定到这一列, 隐藏, 在左侧插入, 在右侧插入, 删除. U6 of the table plan drew its own
// header here in the core's markup; U8 put the core's header in its place, its look the same.
import { createHead, fillHead, makeHead } from "../../../shared/grid/head.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { alignClass } from "./cell-kinds.mjs";
import { OWN_TIP } from "./formula-column.mjs"; // (a formula column of Gallery's own: its header's tip)
import { ICONS } from "./icons.mjs";

const NO_HEADER_TIP = () => t("文件没有表头，这个名字只存在 Gallery 里；要写进文件，在「表格设置 › 文件格式」里打开「第一行是表头」");

/**
 * The header's cells of the page whose `ctx` gives: host (grid-host.mjs's, with what the core's header asks of it:
 * editable(), closeMenus(), cycleSort(id), filterBy(column), freezeOf(c)), surface (grid-control.mjs's: the core's view of the
 * table), propOf(column), placeCell(node, at), columns() (those shown), sort() (the rows' sort: { col, desc } or null),
 * renames(column) ("file": a CSV's header; "table": a CSV with none; "key": a JSONL's), newColumn(th, at) (a column put in
 * beside one: grid-control.mjs), finishEditing(), relayout() (the table laid out as it is now, once a name typed is done).
 * Returns { cell(column, at), refill(th, column), down(event), click(event), context(event), open(column, page) (its menu:
 * "main", "type", or "edit": a formula's editor, a number's format, a status's options), naming() (a name being typed: the
 * header not drawn anew under it), retype() (that header's kind's icon as it is now), close() }.
 */
export function createColumnHead(ctx) {
  const head = createHead({ surface: ctx.surface, host: ctx.host, newColumn: (th, at) => ctx.newColumn(th, at), rename: "enter" });
  // The table laid out again once a name typed is done (layout waits while one is: the header not drawn anew under it).
  let waited = false;
  new MutationObserver(() => {
    if (!waited || head.renaming()) return;
    waited = false;
    ctx.relayout();
  }).observe(ctx.host.layer, { childList: true });

  const sortOf = (column) => {
    const sort = ctx.sort();
    return sort && String(sort.col) === String(column.key) ? sort : null;
  };

  // Header cell `th` of `column` filled as the column is now: the core's parts, and the page's (its places, its tip, where
  // it stands as its cells do, the room for its sort's button while it is sorted, the grip of its edge).
  function refill(th, column, { renaming = false } = {}) {
    const prop = ctx.propOf(column);
    const fixed = prop.type === "value";
    const sorted = sortOf(column);
    th.dataset.col = String(column.key);
    th.dataset.type = prop.type;
    const align = alignClass(prop);
    th.classList.toggle("al-center", align === "al-center");
    th.classList.toggle("al-right", align === "al-right");
    th.classList.toggle("sorted", Boolean(sorted));
    fillHead(th, prop, { fixed, renaming, sort: sorted ? { dir: sorted.desc ? "desc" : "asc" } : null, order: 0, editable: ctx.host.editable() });
    const type = th.querySelector(".th-type");
    if (fixed) {
      type.innerHTML = ICONS.value;
      type.dataset.type = "value";
      type.title = t("对象或数组，类型不能改");
    }
    // A formula column of Gallery's own: its tip says so, its kind's icon opens its formula (the core's head: a kind the host
    // keeps fixed, its formula's page).
    const own = Boolean(prop.virtual);
    if (own) {
      type.title = t("编辑公式");
      th.dataset.own = "";
    } else delete th.dataset.own;
    th.querySelector(":scope > .th-name")?.classList.add("dv-th-name");
    th.querySelector(":scope > .resizer")?.classList.add("dv-grip");
    th.title = own ? `${column.name}\n${OWN_TIP()}` : ctx.renames(column) === "table" ? `${column.name}\n${NO_HEADER_TIP()}` : column.name;
  }

  function cell(column, at) {
    const prop = ctx.propOf(column);
    const th = makeHead(prop.id);
    th.className = "dv-th dv-core th";
    ctx.placeCell(th, at);
    th.dataset.at = String(at);
    th.setAttribute("role", "columnheader");
    th.tabIndex = 0;
    refill(th, column);
    th.addEventListener("keydown", (event) => {
      if (event.target !== th || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      ctx.finishEditing();
      head.open(prop.id, th, { inline: true });
    });
    return th;
  }

  const thOf = (column) => [...document.querySelectorAll(".dv-head-row > .dv-th")].find((each) => each.dataset.col === String(column.key)) ?? null;

  return {
    cell,
    refill,
    /** A press in the header (its left button): a header's own (its arrow, its edge, a drag, its menu as it is let go). */
    down(event) {
      if (event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      const th = target?.closest(".th[data-head]");
      if (!th || target.closest(".th-input, .th-input-wrap")) return;
      ctx.finishEditing();
      // An object's or an array's kind is no choice: its icon pressed is its header pressed.
      head.down(event, target.closest(".th-type.fixed") ? th.querySelector(".th-name") ?? th : target);
    },
    /**
     * A click in the header: its sort's arrow (the sort cycled); one no press came before (a script's, an assistive
     * technology's: `detail` 0) opens the menu as a press let go does (its kind's icon: its kinds).
     */
    click(event) {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".th-sort-btn")) return void head.click(event);
      if (event.detail !== 0 || !ctx.host.editable()) return;
      const th = target?.closest(".th[data-head]");
      if (!th || target.closest(".th-input, .th-input-wrap, .resizer")) return;
      ctx.finishEditing();
      const onType = Boolean(target.closest(".th-type:not(.fixed)"));
      const own = th.dataset.own !== undefined; // (a formula column's icon: its formula)
      head.open(th.dataset.head, th, onType ? { inline: false, page: own ? "edit" : "type" } : { inline: true });
    },
    context(event) {
      const th = event.target instanceof Element ? event.target.closest(".th[data-head]") : null;
      if (!th) return;
      ctx.finishEditing();
      head.context(event, th);
    },
    open(column, page = "main") {
      const th = thOf(column);
      if (th) head.open(ctx.propOf(column).id, th, { inline: page === "main", page: page === "type" || page === "edit" ? page : undefined });
    },
    naming: () => head.renaming() !== null,
    // The header whose name is being typed (not drawn anew under it): its kind's icon as its column's kind is now; laid out
    // anew once it is done.
    retype() {
      waited = true;
      const id = head.renaming();
      const column = id && ctx.columns().find((each) => ctx.propOf(each).id === id);
      const th = column && thOf(column);
      if (th) refill(th, column, { renaming: true });
    },
    close() {
      head.end({ keep: false });
      ctx.host.closeMenus();
    },
  };
}
