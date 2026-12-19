// A board (看板): a column per option of the view's single select (`boardBy`), in the options' order (a column of
// records with none only while there are some), each a card per record. A card dragged goes to another column (its
// value) and, with no sort, to its place among the cards (the records' order), the cards making room as it goes
// (card-drag.js); a column's head dragged moves the column (the options' order, src/shared/grid/reorder.mjs); its name pressed is
// typed where it stands; its ··· gives the option's menu (the column of no value's, 隐藏这一列 alone), its + a new
// record at its top, the 新建 at its foot one at its end; the round + past the last column a new column (a new
// option), its name typed at once. A column hidden (the view's `boardHidden`: 隐藏这一列 in its menu, shown again
// in the view's settings, 布局) is not drawn, nor its cards; a board of none shown says so (全部显示). A column is a pale
// lane of no color, its head a mark of where its option stands among the options (model.js columnMark), its name
// and its count; its cards white (cards.js boardCard), their gray words drawn again as a record's body is typed in
// (`bodies`: index.js watches the bodies).
import { optionName } from "../../../../shared/database.mjs";
import { nextColor, uid } from "../../../../shared/grid/types.mjs";
import { createPictures, keepPicture } from "../icons.js";
import { optionMenu } from "../../../../shared/grid/column-menu.mjs";
import { gridHost } from "../grid-host.js";
import { paint } from "../../../../shared/grid/colors.mjs";
import { composing, h, kids, toggle } from "../../../../shared/grid/dom.mjs";
import { icon } from "../../../../shared/grid/icons.mjs";
import { closeAt, item, pop } from "../../../../shared/grid/menu.mjs";
import { createRail } from "../../../../shared/scrollbar/rail.mjs";
import { startReorder } from "../../../../shared/grid/reorder.mjs";
import { wordsField } from "../../../../shared/grid/words-field.mjs";
import { w } from "../words.js";
import { dragCard } from "./card-drag.js";
import { boardCard, boardWords, cardProps } from "./cards.js";
import { boardColumns, columnMark, hideColumn, moveOptions } from "./model.js";

// A column's mark before its name (model.js columnMark), in its option's ink: a dot; or a circle filling up, dashed
// and empty for the first option, full with a check in the page's ground for the last, a part filled round from the
// top inside a ring for those between.
function defaultMark({ dot, part }) {
  if (dot) return h("span", { class: "board-mark board-dot", "aria-hidden": "true" });
  let body;
  if (part <= 0) body = '<circle cx="8" cy="8" r="5.6" pathLength="36" stroke-dasharray="2.2 1.8"/>';
  else if (part >= 1) body = '<circle cx="8" cy="8" r="6.4" fill="currentColor" stroke="none"/><path class="board-mark-check" d="M5.3 8.2l1.8 1.8 3.6-3.8" stroke-width="1.6"/>';
  else {
    const turn = 2 * Math.PI * part;
    const x = (8 + 3.6 * Math.sin(turn)).toFixed(2);
    const y = (8 - 3.6 * Math.cos(turn)).toFixed(2);
    body = `<circle cx="8" cy="8" r="5.6"/><path d="M8 8V4.4A3.6 3.6 0 ${part > 0.5 ? 1 : 0} 1 ${x} ${y}Z" fill="currentColor" stroke="none"/>`;
  }
  const template = document.createElement("template");
  template.innerHTML = `<svg class="board-mark" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  return template.content.firstElementChild;
}

// A column's mark: its option's own icon (`icon`, its picture as the page carries it: ../icons.js), 16px, where it
// has one the page can show; else the default one above. (The view's settings list the columns with it: settings.js.)
export function mark(pictures, gp, option, key) {
  const picture = option ? pictures.of(option.icon) : null;
  if (!picture) return defaultMark(columnMark(gp, key));
  return h("span", { class: "board-mark board-icon", "data-icon": option.icon, "aria-hidden": "true" }, picture);
}

/** The board view of the store's database for `db`. */
export function createBoard(store, db) {
  const board = h("div", { class: "board no-native-scrollbar" });
  const frame = h("div", { class: "board-frame" }, board);
  const rail = createRail(board);
  frame.append(rail.element);
  // Its edges fade where columns lie past them (database.css: .more-start, .more-end), said again as it scrolls, as
  // its size or its columns change.
  const edges = () => {
    const room = board.scrollWidth - board.clientWidth;
    toggle(board, "more-start", room > 1 && board.scrollLeft > 1);
    toggle(board, "more-end", room > 1 && board.scrollLeft < room - 1);
  };
  board.addEventListener("scroll", edges, { passive: true });
  const sizes = new ResizeObserver(edges);
  sizes.observe(board);
  const empty = h("div", { class: "empty-state" }, icon("board", 28), h("div", null, w("看板按一个单选属性分栏")),
    h("button", { type: "button", class: "btn", on: { click: () => db.openSettings("layout") } }, w("选择分栏依据")));
  // Every column hidden (the view's boardHidden): none to draw, the way to have them back said.
  const none = h("div", { class: "empty-state board-all-hidden" }, icon("board", 28), h("div", null, w("所有的列都隐藏了")),
    h("button", { type: "button", class: "btn", on: { click: () => db.updateView({ boardHidden: undefined }) } }, w("全部显示")));
  const element = h("div", { style: { display: "contents" } });
  let naming = null; // the option whose name is typed in its column's head
  let menuOpen = null; // the option whose column's menu is open
  let held = false; // a card dragged: the board not drawn meanwhile
  let missed = false; // a change that came while it was held
  let shown = new Map(); // the records each column shows, by its key, as last drawn
  let picking = null; // the option whose icon's picker is open (the page's: doc-database-icon `open`)
  let pressedOpen = false; // a press on a mark began while its picker was open: its click only closes it
  // An icon's picture the page gave (../icons.js): drawn as any change is (update, below).
  const pictures = createPictures(store.host, () => {
    const field = board.querySelector(".board-head .th-input");
    if (naming && field && document.activeElement === field) return;
    if (held) missed = true;
    else draw();
  });

  const prop = () => (db.view().boardBy ? store.byId[db.view().boardBy] : null);
  // A column hidden (`key` its option's id, "" the column of no value): one write, one step of undo.
  const hide = (key) => db.updateView({ boardHidden: hideColumn(db.view().boardHidden, key) });
  const setOptions = (change) => {
    const gp = prop();
    store.commit((d) => ({ ...d, props: d.props.map((each) => (each.id === gp.id ? { ...each, options: change(each.options || []).map((option) => ({ ...option, added: undefined })) } : each)) }));
  };

  function draw() {
    const gp = prop();
    if (!gp) {
      element.replaceChildren(empty);
      return;
    }
    const now = db.view();
    const { rows } = store.rowsOf(now);
    const props = cardProps(store, now);
    const opts = gp.options || [];
    const { shown: groups, hidden } = boardColumns(rows, gp, store.byId, now.boardHidden);
    shown = new Map(groups.map((group) => [group.key, group.rows]));
    if (!groups.length && hidden.length) {
      element.replaceChildren(none);
      return;
    }
    if (element.firstElementChild !== frame) element.replaceChildren(frame);
    board.className = `board no-native-scrollbar size-${now.cardSize || "m"}`;
    const scrolled = board.scrollLeft;
    board.replaceChildren(...groups.map((group, at) => column(gp, opts, group, props, at === groups.length - 1)));
    board.scrollLeft = scrolled;
    rail.place();
    edges();
    // A column just made, or its name pressed: its name typed at once, its words selected.
    const field = board.querySelector(".board-head .th-input");
    if (field && document.activeElement !== field) {
      field.focus({ preventScroll: true });
      field.select();
    }
  }

  function column(gp, opts, group, props, last) {
    const option = opts.find((each) => each.id === group.key);
    const name = option?.name ?? group.label;
    const head = h("div", { class: `board-head${option ? " movable" : ""}` }, markOf(gp, option, group.key));
    const col = paint(h("div", { class: `board-col${group.rows.length ? "" : " empty"}${menuOpen === group.key ? " menu-open" : ""}`, "data-col": group.key, "data-opt": option ? option.id : null }, head), option ? option.color : "default");
    if (option && naming === option.id) head.append(nameInput(gp, option));
    else if (option) head.append(h("span", { class: "board-name", "data-doc-tip": store.editable ? w("点击改名；按住列头可以拖动换位置") : null, on: { click: () => { if (!store.editable) return; naming = option.id; draw(); } } }, option.name));
    else head.append(h("span", { class: "group-label" }, group.label));
    head.append(h("span", { class: "group-n" }, String(group.rows.length)), h("span", { class: "grow" }));
    if (store.editable) {
      const acts = h("span", { class: "board-acts" });
      // A select's columns can be hidden (the options' ids and the column of no value are what boardHidden names).
      const hideable = gp.type === "select";
      const more = option || (hideable && group.key === "") ? h("button", { type: "button", class: "icon-btn xs", "aria-label": w("“{0}”这一列的更多操作", name), "data-doc-tip": w("更多") }, icon("more", 15)) : null;
      if (option) {
        more.addEventListener("click", () => {
          if (closeAt(more)) return; // its menu open: a second press closes it
          menuOpen = option.id;
          col.classList.add("menu-open");
          optionMenu(gridHost(store, db), gp, option.id, more, {
            placement: "bottom",
            usage: store.doc.rows.filter((row) => row.values[gp.id] === option.id).length,
            onRename: () => { naming = option.id; draw(); },
            onHide: hideable ? () => hide(group.key) : null,
            onClose: () => { menuOpen = null; col.classList.remove("menu-open"); },
          });
        });
        acts.append(more);
      } else if (more) {
        // The column of no value has no option to edit: its menu is 隐藏这一列 alone.
        more.addEventListener("click", () => {
          if (closeAt(more)) return;
          menuOpen = group.key;
          col.classList.add("menu-open");
          pop(store.layer, more, {
            width: 220,
            placement: "bottom",
            onClose: () => { menuOpen = null; col.classList.remove("menu-open"); },
            build: (node, api) => node.append(...kids(item({ icon: "eyeOff", label: w("隐藏这一列"), onClick: () => { api.close(); hide(group.key); } }))),
          });
        });
        acts.append(more);
      }
      const label = w("在“{0}”里新建", name);
      acts.append(h("button", { type: "button", class: "icon-btn xs", "aria-label": label, "data-doc-tip": label, on: { click: () => db.addRow({ [gp.id]: gp.type === "checkbox" ? group.key === "yes" : group.key || null }, { open: true, before: group.rows[0]?.id }) } }, icon("plus", 15)));
      head.append(acts);
    }
    if (option) head.addEventListener("mousedown", (event) => {
      if (!store.editable || event.target.closest("button, input, .th-input-wrap")) return;
      const items = () => [...board.querySelectorAll(".board-col[data-opt]")];
      startReorder(event, { axis: "x", index: items().indexOf(col), items, keyOf: (each) => each.dataset.opt, onDrop: (from, to) => setOptions((list) => moveOptions(list, items().map((each) => each.dataset.opt), from, to)) });
    });
    const cards = h("div", { class: "board-cards" }, group.rows.map((row) => h("div", { class: "card-slot" }, boardCard(store, db, row, props, { onDown: (event, node) => dragCard(event, node, {
      store, db, board, row, prop: gp,
      rowsOf: (key) => shown.get(key) ?? [],
      colorOf: (key) => opts.find((each) => each.id === key)?.color || "default",
      hold: (on) => {
        held = on;
        if (!on && missed) {
          missed = false;
          draw();
        }
      },
      draw,
    }) }))));
    col.append(cards);
    if (store.editable) {
      const value = gp.type === "checkbox" ? group.key === "yes" : group.key || null;
      col.append(h("button", { type: "button", class: "board-add", on: { click: () => db.addRow({ [gp.id]: value }, { open: true, after: group.rows.at(-1)?.id }) } }, icon("plus", 14), h("span", null, w("新建"))));
    }
    if (last && store.editable && gp.type === "select") {
      col.append(h("div", { class: "col-add-zone" }, h("button", { type: "button", class: "end-plus", "aria-label": w("新建分组"), "data-doc-tip": w("新建分组"), on: { click: addGroup } }, icon("plus", 14, { bold: 2.2 }))));
    }
    return col;
  }

  // A column's mark in its head, and where the page takes edits and the column is an option's (the column of no
  // value is none's, so its mark is no button), a button 更换图标: pressed, the page's icon picker opens below it
  // (doc-database-icon `open`: the page editor's, the one a page's icon is changed by); what is picked is the
  // option's `icon` (one write, one step of undo), 移除 takes it away (the default mark again). A press on it starts
  // no drag of the column (startReorder lets a button be) and types no name; a press while its picker is open
  // closes it (the page's press outside the picker), the click after it opening nothing.
  function markOf(gp, option, key) {
    const shown = mark(pictures, gp, option, key);
    if (!option || !store.editable) return shown;
    const button = h("button", { type: "button", class: "board-mark-btn", "aria-label": w("更换图标"), "data-doc-tip": w("更换图标"), on: {
      pointerdown: () => { pressedOpen = picking === option.id; },
      click: (event) => {
        event.stopPropagation();
        if (pressedOpen) {
          pressedOpen = false;
          return;
        }
        changeIcon(gp, option, button);
      },
    } }, shown);
    return button;
  }

  function changeIcon(gp, option, button) {
    picking = option.id;
    const detail = { open: {
      value: typeof option.icon === "string" ? option.icon : null,
      origin: button.getBoundingClientRect(),
      // The picture of what is picked, kept before it is chosen, so that the column shows it as it is written.
      put: (value, nodes) => keepPicture(store.host, value, nodes),
      choose: (value) => setIcon(gp.id, option.id, value),
      closed: () => { if (picking === option.id) picking = null; },
    } };
    // No page took it (none edits here): nothing opens.
    if (store.host.dispatchEvent(new CustomEvent("doc-database-icon", { bubbles: true, cancelable: true, detail }))) picking = null;
  }

  // The icon of option `optionId` of column `propId` made `value` (null: none, the key taken away), one write.
  function setIcon(propId, optionId, value) {
    if (!store.editable) return;
    const now = store.byId[propId]?.options?.find((one) => one.id === optionId);
    if (!now || (value === null ? now.icon === undefined : now.icon === value)) return;
    store.commit((d) => ({ ...d, props: d.props.map((each) => (each.id === propId ? { ...each, options: (each.options || []).map((one) => {
      const kept = { ...one, added: undefined };
      if (one.id !== optionId) return kept;
      if (value === null) delete kept.icon;
      else kept.icon = value;
      return kept;
    }) } : each)) }));
  }

  // A group's name edited where it stands in its column's head, its own words made editable (src/shared/grid/words-field.mjs:
  // nothing moves as it opens, no box of its own); as a column's in its header: what is typed one step; left empty or
  // as the name of another, it goes back as it ends (Enter, Esc or the focus leaving it).
  function nameInput(gp, option) {
    const orig = option.name;
    const opts = () => prop()?.options || [];
    const taken = (name) => opts().some((each) => each.name === name && each.id !== option.id);
    const setName = (name) => store.commit((d) => ({ ...d, props: d.props.map((each) => (each.id === gp.id ? { ...each, options: (each.options || []).map((one) => ({ ...(one.id === option.id ? { ...one, name } : one), added: undefined })) } : each)) }), `optname-${option.id}`);
    const { element, input } = wordsField(option.name, { label: w("分组名称") });
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      const name = input.value.trim();
      if (!name || taken(name)) setName(orig);
      store.flush();
      naming = null;
      draw();
    };
    const typed = () => {
      const value = input.value.replace(/[,，、]/g, "");
      if (value !== input.value) {
        input.value = value;
        input.setSelectionRange(value.length);
      }
      // As the format holds a name (what parts names a space: a tab pasted in), so that it reads back as one.
      const name = optionName(value);
      const bad = Boolean(name) && taken(name);
      input.classList.toggle("bad", bad);
      if (bad) input.setAttribute("data-doc-tip", w("已经有一个叫“{0}”的分组了", name));
      else input.removeAttribute("data-doc-tip");
      if (name && !bad) setName(name);
    };
    input.addEventListener("input", (event) => { if (!event.isComposing) typed(); });
    input.addEventListener("compositionend", typed);
    input.addEventListener("blur", end);
    input.addEventListener("keydown", (event) => {
      if ((event.key === "Enter" && !composing(event)) || event.key === "Escape") {
        event.preventDefault();
        end();
      }
    });
    return element;
  }

  // The + right of the last column: a new column (a new option), its name typed in its head at once.
  function addGroup() {
    const gp = prop();
    const opts = gp.options || [];
    const id = uid("o");
    let name = w("新分组");
    for (let n = 2; opts.some((option) => option.name === name); n++) name = `${w("新分组")} ${n}`;
    naming = id;
    setOptions((list) => [...list, { id, name, color: nextColor(gp) }]);
    requestAnimationFrame(() => board.scrollTo({ left: board.scrollWidth, behavior: "smooth" }));
  }

  return {
    element,
    update() {
      // A column's name being typed: what it types is the only change, the field stays as it is.
      const field = board.querySelector(".board-head .th-input");
      if (naming && field && document.activeElement === field) return;
      if (held) missed = true;
      else draw();
    },
    /** The bodies of records `ids` typed in (changed by anyone): their cards' gray words drawn again, nothing else. */
    bodies(ids) {
      if (held) return void (missed = true);
      const props = cardProps(store, db.view());
      for (const id of ids) {
        const node = board.querySelector(`.card[data-card="${CSS.escape(id)}"]`);
        const row = node && store.doc.rows.find((each) => each.id === id);
        if (row) boardWords(store, node, row, props);
      }
    },
    destroy() {
      rail.destroy();
      sizes.disconnect();
    },
  };
}
