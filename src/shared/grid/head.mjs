// A table's header (a table's core: docs/render.md "A table's controls"): each column's header cell (`data-head` its
// column's id) holds its kind's icon (.th-type), its name (.th-name) and its sort's arrow (.th-sort-btn), and where the table
// edits its right edge (.resizer). Pressed, its name is edited where it stands with its menu right under it (written as the
// host's setColumn writes: a database's a character at a time, `rename: "enter"` a data file's once, as Enter or the menu's
// closing ends it, nothing where Esc gives it up: ./name-field.mjs); its icon opens the menu at its kinds; its arrow sorts
// (ascending, descending, none: the host's cycleSort); dragged, the column moves (./drag.mjs); its edge dragged sizes it
// (./resize.mjs); a right click opens its menu (no name edited). `surface` (./drag.mjs lists what it gives); `host`, its column
// menus' (./column-menu.mjs) and editable(), closeMenus(), cycleSort(id), filterBy(column), freezeOf(c) (./column-menu.mjs
// propMenu's `freeze`); `newColumn(anchor, at)` a column put in beside one (./insert.mjs). Its icon pressed again while the menu
// it opened is open closes the menu (a second press closes what the first opened: the user's of 2026-12-16).
import { attr, h, kids, text, toggle } from "./dom.mjs";
import { dragColumn } from "./drag.mjs";
import { tip } from "./host.mjs";
import { icon, typeIcon } from "./icons.mjs";
import { headNameInput } from "./name-field.mjs";
import { propMenu } from "./column-menu.mjs";
import { resizeColumn } from "./resize.mjs";
import { say } from "./words.mjs";

/** A column's header cell's parts, empty: filled by fillHead. */
export const makeHead = (id) => h("div", { "data-head": id }, h("span", { class: "th-type" }), h("span", { class: "th-name" }), h("button", { type: "button", class: "th-sort-btn" }));

/**
 * The parts of header cell `th` of `column` as they are now: its kind's icon (a button where it may change: `fixed` not),
 * its name (unless it is being typed: `renaming`), its sort's arrow (`sort`: { dir } or none; `order`, its place among
 * several, 0 for one alone), its edge where the table edits.
 */
export function fillHead(th, column, { fixed, renaming, sort, order, editable }) {
  const type = th.querySelector(".th-type");
  toggle(type, "fixed", fixed);
  tip(type, fixed ? null : say("更改类型"));
  if (type.dataset.type !== column.type) {
    type.dataset.type = column.type;
    type.replaceChildren(...kids(typeIcon(column.type, 15)));
  }
  if (!renaming) {
    let name = th.querySelector(".th-name");
    if (!name) {
      name = h("span", { class: "th-name" });
      th.querySelector(".th-input-wrap")?.replaceWith(name);
    }
    text(name, column.name);
  }
  const button = th.querySelector(".th-sort-btn");
  const said = !sort ? say("升序排列") : sort.dir === "asc" ? say("改为降序") : say("取消排序");
  attr(button, "aria-label", said);
  tip(button, said);
  toggle(button, "on", Boolean(sort));
  const several = Boolean(sort) && order > 0;
  toggle(button, "has-n", several);
  const name = !sort ? "sortNone" : sort.dir === "asc" ? "sortAsc" : "sortDesc";
  const shows = `${name}${several ? order : ""}`;
  if (button.dataset.shows !== shows) {
    button.dataset.shows = shows;
    button.replaceChildren(...kids(icon(name, 16, { bold: sort ? 2.1 : 1.8 }), several ? h("span", { class: "th-sort-n" }, String(order)) : null));
  }
  const resizer = th.querySelector(":scope > .resizer");
  if (editable && !resizer) th.append(h("span", { class: "resizer" }));
  else if (!editable && resizer) resizer.remove();
}

/**
 * The header of a table drawn by `surface`, its names written as they are typed (`rename` "typed") or once (`rename`
 * "enter"); returns { down(event, target), click(event), context(event, th), open(id, options), renaming(), end() }.
 */
export function createHead({ surface, host, newColumn, rename = "typed" }) {
  let renaming = null; // { id, input }: a header's name typed where it stands
  let shown = null; // { id, from, menu }: the header's menu open, and what opened it ("type": its icon, "name", "menu": a right click, a script)
  let closed = null; // { id, from, at }: the last that closed, and when (performance.now())

  const indexOf = (id) => {
    const columns = surface.size().columns;
    for (let c = 0; c < columns; c++) if (surface.column(c).id === id) return c;
    return -1;
  };
  const headOf = (id) => {
    const c = indexOf(id);
    return c < 0 ? null : surface.head(c);
  };

  /** A header's menu: `inline`, its name typed where it stands (the field over its words), the menu right under it. */
  function open(id, th, { inline = true, page, from = "menu" } = {}) {
    const column = host.byId[id];
    if (!column) return;
    host.closeMenus();
    end();
    if (inline) {
      const input = headNameInput(host, column, { onEnter: () => menu?.close(), typed: rename !== "enter" });
      renaming = { id, input };
      th.classList.add("head-edit");
      th.querySelector(".th-name").replaceWith(input.element);
      input.input.focus();
      input.input.select();
    }
    let menu = null;
    menu = propMenu(host, {
      propId: id,
      anchor: th,
      inlineName: inline,
      startPage: page,
      onFilter: (each) => host.filterBy(each),
      onInsert: (side) => { menu?.close(); newColumn(th, { side, of: id }); },
      freeze: host.freezeOf(indexOf(id)),
      // Esc gives a name written once up (a name written as it is typed stays: it is written already).
      onClose: (reason) => {
        if (shown?.menu === menu) {
          closed = { id, from: shown.from, at: performance.now() };
          shown = null;
        }
        if (renaming?.id === id) end({ keep: reason !== "escape" });
      },
    });
    shown = menu?.open ? { id, from, menu } : null;
  }
  /**
   * Whether column `id`'s menu is open, opened from `from` (its icon: "type"); or, given `event` (a press), closed by that press
   * as it went down before this was asked (its header drawn anew under the menu: the press outside the anchor it stood by).
   */
  const showing = (id, from, event = null) => Boolean(shown?.menu.open && shown.id === id && shown.from === from)
    || Boolean(event && closed && closed.id === id && closed.from === from && closed.at >= event.timeStamp);

  function end({ keep = true } = {}) {
    if (!renaming) return;
    const { id, input } = renaming;
    renaming = null;
    input.end({ keep });
    const th = headOf(id);
    if (th) {
      th.classList.remove("head-edit");
      const name = h("span", { class: "th-name" }, host.byId[id]?.name ?? "");
      th.querySelector(".th-input-wrap")?.replaceWith(name);
    }
  }

  // A header pressed: its arrow sorts (its click), its edge sizes it, anywhere else it is dragged (its column moved) or clicked
  // (its menu).
  function down(event, target) {
    const th = target.closest(".th[data-head]");
    const c = indexOf(th.dataset.head);
    const column = host.byId[th.dataset.head];
    if (!column || c < 0 || !host.editable()) return;
    if (target.closest(".th-sort-btn")) return void event.stopPropagation();
    if (target.closest(".resizer")) return void resizeColumn(event, c, { surface, host });
    if (target.closest(".th-input, .th-input-wrap")) return;
    // Its name being typed: a press beside the field puts the caret at that end of it (no drag of the column while the reader
    // selects its words), the type's icon still opening its kinds.
    if (renaming?.id === column.id && !target.closest(".th-type")) {
      event.preventDefault();
      const field = renaming.input.input;
      const before = event.clientX < field.getBoundingClientRect().left;
      field.focus({ preventScroll: true });
      field.setSelectionRange(before ? 0 : field.value.length);
      return;
    }
    // A click: on the kind's icon, the menu at its kinds (a formula's the host keeps of that kind: its formula); anywhere
    // else, the name edited in the header, its menu under it.
    // Its icon pressed again while the menu it opened is open: the menu closed (the user's of 2026-12-16: a second press closes
    // what the first opened). Asked as it is pressed: what the press does before it is let go may close the menu meanwhile.
    const onType = Boolean(target.closest(".th-type")) && column.type !== "title";
    const page = column.type === "formula" && host.menu?.typeFixed?.(column) ? "edit" : "type";
    const again = onType && showing(column.id, "type", event);
    dragColumn(event, c, th, { surface, host, click: () => (again ? shown?.menu.close() : onType ? open(column.id, th, { inline: false, page, from: "type" }) : open(column.id, th, { inline: true, from: "name" })) });
  }

  return {
    down,
    /** A click in the header: its arrow's (the sort cycled). */
    click(event) {
      const button = event.target instanceof Element ? event.target.closest(".th-sort-btn") : null;
      if (!button) return;
      event.stopPropagation();
      host.closeMenus();
      host.cycleSort(button.closest(".th").dataset.head);
    },
    /** A right click on header cell `th`: its menu, no name edited. */
    context(event, th) {
      event.preventDefault();
      if (host.editable()) open(th.dataset.head, th, { inline: false });
    },
    open,
    showing,
    /** Column `id`'s menu opened on its header (a new formula's, its formula's editor). */
    openById(id) {
      const th = headOf(id);
      if (th) open(id, th, { inline: false });
    },
    /** The column whose name is typed in its header now, or null. */
    renaming: () => renaming?.id ?? null,
    end,
  };
}
