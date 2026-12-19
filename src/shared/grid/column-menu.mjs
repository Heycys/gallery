// A column's menus and what edits it: its menu (its name, its kind, its alignment, filter, sort, group,
// freeze up to it, hide, insert beside it, a copy, delete), the menu of a new column (in the table, the columns the view
// hides first, shown again with a click, then a new one of each kind), its name typed where its header
// stands (./name-field.mjs), and the editors of a number's format, of the options and of a formula. A table's core
// (docs/render.md "A table's core"): `grid`, the table's host, reads and changes the table for them —
//   layer (where its cards stand), byId (its columns by id), columns(), rows() (every record), row(id), shownRows() (the
//   records shown, in their order), setCell(rowId, columnId, value, newOptions, merge), hold(key, write), release(key),
//   flush(), snack(words) (a line said at the foot);
//   setColumn(id, patch, merge) (patch: an object or a function of the column as it is), changeType(id, type),
//   copyColumn(id, copy) (copy put right after it, its values too, a formula's not), deleteColumn(id),
//   insertColumn(column, at) (at: { side, of }, or none: the end), deleteOption(columnId, optionId) (taken out of the
//   records' values too);
//   sort(rules), groupable(column), grouped() (the column grouped by, or null), group(id or null), hide(id), show(id);
//   and, optionally, `menu`: what a host whose table is a file's offers less of (a data file's page: its columns' kinds the
//   file never holds, its options only colored and ordered), every field left out the database's: { types (the kinds
//   offered, TYPE_ORDER's; a new column's too), typeFixed(column) (no 更改类型: a JSONL's object or array, a data file's
//   formula column: its kind's icon opens its formula's page), typeOff(type, column) (a kind listed gray, its tip the words
//   it gives: a data file's column made 公式), typeName(type) (a kind's name: a data file's select is 状态), typeSaid(type)
//   (the line said once a kind is chosen), copy, remove (创建属性副本, 删除属性), removeLabel (删除属性's words where the host
//   names it otherwise, or a function of the column giving them: a data file's 删除, 删除公式列; such a host says its own line
//   once it is done), hideLabel (在此视图隐藏's words), optionNames, optionDelete, optionDone, usage (an option's name
//   typed in its menu, 删除选项, 视为已完成, the count of the records that hold it), optionsHint (the words under the
//   options), numberDisplay (a number's 显示为), rowName(row) (a record as a formula's preview names it: a data file's row by
//   its number), formulaFoot (the words under a formula's editor) }: false, not offered; and
//   `renameOption(columnId, optionId, name, { merge })` where an option's name typed in its menu is the host's to write (a
//   data file's: its cells' words, folded into another option of that name where the reader says so: `merge`, the name
//   another option's already), else its patch of the column's options.
// A database's drawing gives its own (render/kit/database/grid-host.js).
import { optionName } from "../database.mjs";
import { swatches } from "./colors.mjs";
import { composing, h, kids } from "./dom.mjs";
import { FUNCS, FormulaError, compile } from "./formula.mjs";
import { speaking, tip } from "./host.mjs";
import { icon, typeIcon } from "./icons.mjs";
import { box, checkItem, field, FORMULA_WIDTH, heading, isWide, item, MENU_WIDTH, note, pageHead, pop, sep, seg } from "./menu.mjs";
import { nameField } from "./name-field.mjs";
import { moveItem, startReorder } from "./reorder.mjs";
import { COLORS, TYPE_ORDER, alignOf, canAlign, colorLabel, defaultNum, displayText, exprToIds, exprToNames, getValue, isError, nextColor, numberFormats, titleOf, typeLabel, uid, uniqueName } from "./types.mjs";
import { pill } from "./values.mjs";
import { say } from "./words.mjs";

const EDITABLE = ["number", "select", "multi", "formula"];
export const hasEditPage = (prop) => EDITABLE.includes(prop.type);
// What the host offers of a column's menus (its `menu`, above): a database's all of it.
const offers = (grid) => grid.menu ?? {};
const offered = (grid, key) => offers(grid)[key] !== false;
const typeName = (grid, type) => offers(grid).typeName?.(type) ?? typeLabel(type);

const ALIGN_ICON = { left: "alignLeft", center: "alignCenter", right: "alignRight" };
const aligns = () => [{ value: "left", label: say("左对齐") }, { value: "center", label: say("居中") }, { value: "right", label: say("右对齐") }];
/** A number's, a date's or a formula's alignment: the whole column's (its header, its cells, its total). */
function alignRow(grid, prop) {
  const at = alignOf(prop);
  return h("div", { class: "menu-item static align-row" }, h("span", { class: "menu-icon" }, icon(ALIGN_ICON[at], 16)), h("span", { class: "menu-label" }, say("对齐")),
    seg({ value: at, onChange: (value) => grid.setColumn(prop.id, { align: value }), options: aligns().map((option) => ({ value: option.value, tip: option.label, label: icon(ALIGN_ICON[option.value], 14) })) }));
}

/**
 * A column's menu over `anchor` (its header; `inlineName`: its name typed in the header, no field of it
 * here); `startPage` "type" (its icon pressed: the kinds) or "edit". `onInsert(side)`: a column put in beside it (the table's). `freeze` (the table's: { at, wanted, fits(count),
 * set(count) }, its place among the columns shown, how many the view freezes, whether so many fit, the view told how many):
 * 固定到这一列, or 取消固定 on the last of those frozen. `onClose` as it closes.
 */
export function propMenu(grid, { propId, anchor, startPage, inlineName, onInsert, onFilter, freeze, onClose }) {
  let page = startPage || (grid.byId[propId]?.type === "formula" && !grid.byId[propId]?.formula ? "edit" : "main");
  const card = pop(grid.layer, anchor, {
    onClose,
    build: (node, api) => {
      api.update = null;
      const prop = grid.byId[propId];
      if (!prop) return void api.close();
      const isTitle = prop.type === "title";
      const cardWidth = page === "edit" && prop.type === "formula" ? FORMULA_WIDTH : MENU_WIDTH;
      node.style.width = `${cardWidth}px`;
      node.classList.toggle("wide", isWide(cardWidth));
      const go = (next) => { page = next; api.rebuild(); };
      // 固定到这一列 (Notion's Freeze up to column: it and those left of it stay as the others scroll sideways), 取消固定 on the
      // last of those frozen (Notion's Unfreeze columns: none stays); more than the table has room for, gray and said why.
      function freezeRows() {
        if (!freeze || freeze.at < 0) return [];
        if (freeze.at === freeze.wanted - 1) return [item({ icon: "unpin", label: say("取消固定"), onClick: () => { freeze.set(0); api.close(); } })];
        const fits = freeze.fits(freeze.at + 1);
        return [item({ icon: "pin", label: say("固定到这一列"), disabled: !fits, onClick: () => { freeze.set(freeze.at + 1); api.close(); } }), fits ? null : note(say("窗口太窄，固定不下这么多列"))];
      }
      // The main page's rows, of the column as it is now.
      function mainRows(prop) {
        const isTitle = prop.type === "title";
        const own = offers(grid);
        const fixed = isTitle || Boolean(own.typeFixed?.(prop));
        const tail = [
            onInsert ? item({ icon: "insertLeft", label: say("在左侧插入"), onClick: () => onInsert("left") }) : null,
            onInsert ? item({ icon: "insertRight", label: say("在右侧插入"), onClick: () => onInsert("right") }) : null,
            !isTitle && offered(grid, "copy") ? item({ icon: "copy", label: say("创建属性副本"), onClick: () => {
              const copy = { ...structuredClone(prop), id: uid("p"), name: uniqueName(grid.columns(), say("{0} 副本", prop.name)) };
              grid.copyColumn(prop.id, copy);
              grid.snack(say("已创建「{0}」", copy.name));
              api.close();
            } }) : null,
            !isTitle && offered(grid, "remove") ? item({ icon: "trash", label: (typeof own.removeLabel === "function" ? own.removeLabel(prop) : own.removeLabel) ?? say("删除属性"), danger: true, onClick: () => {
              api.close();
              grid.deleteColumn(prop.id);
              // (A host that names it otherwise says its own once it is done: a data file's, its file rewritten.)
              if (own.removeLabel === undefined) grid.snack(say("已删除属性「{0}」", prop.name));
            } }) : null,
        ].filter(Boolean);
        return [
            hasEditPage(prop) ? item({ icon: "sliders", label: prop.type === "formula" ? say("编辑公式") : prop.type === "number" ? say("数字格式") : say("编辑选项"), chevron: true, onClick: () => go("edit") }) : null,
            !fixed ? item({ icon: "swap", label: say("更改类型"), right: typeName(grid, prop.type), chevron: true, onClick: () => go("type") }) : null,
            canAlign(prop) ? alignRow(grid, prop) : null,
            sep(),
            item({ icon: "filter", label: say("筛选"), onClick: () => { api.close(); onFilter?.(prop); } }),
            item({ icon: "arrowUp", label: say("升序排列"), onClick: () => { grid.sort([{ prop: prop.id, dir: "asc" }]); api.close(); } }),
            item({ icon: "arrowDown", label: say("降序排列"), onClick: () => { grid.sort([{ prop: prop.id, dir: "desc" }]); api.close(); } }),
            grid.groupable(prop)
              ? grid.grouped() === prop.id
                ? item({ icon: "group", label: say("取消分组"), onClick: () => { grid.group(null); api.close(); } })
                : item({ icon: "group", label: say("按此属性分组"), onClick: () => { grid.group(prop.id); api.close(); } })
              : null,
            ...freezeRows(),
            !isTitle ? item({ icon: "eyeOff", label: own.hideLabel ?? say("在此视图隐藏"), onClick: () => { grid.hide(prop.id); api.close(); } }) : null,
            tail.length || !grid.menu ? sep() : null,
            ...tail,
        ].filter(Boolean);
      }
      if (page === "main") {
        const rest = h("div");
        node.append(...kids(inlineName ? null : nameField(grid, prop, { onEnter: () => api.close() }), rest));
        api.update = () => {
          const now = grid.byId[propId];
          if (!now) return void api.close();
          rest.replaceChildren(...kids(...mainRows(now)));
        };
        api.update();
      } else if (page === "type") {
        node.append(...kids(pageHead(say("更改类型"), Object.assign(() => go("main"), { label: say("返回") })),
          ...(offers(grid).types ?? TYPE_ORDER).map((type) => item({ icon: typeIcon(type, 20), label: typeName(grid, type), checked: prop.type === type, disabled: type !== prop.type && Boolean(offers(grid).typeOff?.(type, prop)), tip: type !== prop.type ? offers(grid).typeOff?.(type, prop) || null : null, onClick: () => {
            if (type === prop.type) return go("main");
            grid.changeType(prop.id, type);
            const said = offers(grid).typeSaid?.(type);
            grid.snack(said ?? (type === "formula" ? say("已改为公式：这一列原来的值不再保留，可以撤销") : ["number", "date", "checkbox"].includes(type) ? say("已改为{0}，识别不了的值会原样保留并显示为灰色", typeLabel(type)) : say("已改为{0}，可以撤销", typeLabel(type))));
            if (EDITABLE.includes(type)) go("edit");
            else api.close();
          } }))));
      } else {
        const title = prop.type === "formula" ? say("编辑公式 · {0}", prop.name) : prop.type === "number" ? say("数字格式 · {0}", prop.name) : say("编辑选项 · {0}", prop.name);
        node.append(...kids(pageHead(title, Object.assign(() => go("main"), { label: say("返回") }))));
        const editor = propEditor(grid, prop, { onDone: () => api.close() });
        if (editor) {
          node.append(...kids(editor.element));
          api.update = editor.update ? () => editor.update() : null;
        }
      }
    },
  });
  return card;
}

/**
 * The menu of a new column over `anchor`: a name (may be left out) and its kind; `at` where it goes
 * ({ side, of }: beside a column; else at the end). `hidden`: the columns the view hides, listed first
 * (a click shows one again where it stands). `onCreated(id, type)` once it is made.
 */
export function newPropMenu(grid, { anchor, at, title, hidden = [], onCreated, onClose, placement }) {
  return pop(grid.layer, anchor, {
    placement,
    onClose,
    build: (node, api) => {
      const { wrap, input } = field({ icon: icon("edit", 15, { cls: "prop-ic" }), placeholder: say("属性名称（可不填）") });
      input.dataset.field = "name";
      const create = (type) => {
        const id = uid("p");
        const prop = { id, name: uniqueName(grid.columns(), input.value.trim() || typeName(grid, type)), type, width: type === "checkbox" ? 90 : type === "number" ? 110 : 160 };
        if (type === "number") prop.numberFormat = defaultNum();
        if (type === "select" || type === "multi") prop.options = [];
        if (type === "formula") prop.formula = "";
        grid.insertColumn(prop, at);
        api.close();
        onCreated?.(id, type);
      };
      const shown = hidden.map((id) => grid.byId[id]).filter(Boolean);
      // The columns the view hides first (a click shows one again where it stands), then a new one.
      node.append(...kids(
        shown.length ? heading(say("隐藏的属性")) : null,
        ...shown.map((prop) => item({ icon: typeIcon(prop.type, 20), label: prop.name, right: say("显示"), cls: "hidden-prop", data: { prop: prop.id }, onClick: () => {
          grid.show(prop.id);
          api.close();
          onCreated?.(prop.id, prop.type, true);
        } })),
        shown.length ? sep() : null,
        title ? heading(title) : null,
        h("div", { class: "menu-pad" }, wrap),
        heading(say("选择类型")),
        h("div", { class: "type-grid" }, (offers(grid).types ?? TYPE_ORDER).map((type) => h("button", { type: "button", class: "type-btn", "data-type": type, on: { click: () => create(type) } }, typeIcon(type, 16), h("span", null, typeName(grid, type))))),
      ));
      input.focus({ preventScroll: true });
    },
  });
}

// ---------- a column edited: a number's format, the options, a formula ----------
/** The editor of a column of `prop`'s kind (none for the others): { element, update? }. */
export function propEditor(grid, prop, { onDone } = {}) {
  if (prop.type === "number") return numberEditor(grid, prop);
  if (prop.type === "select" || prop.type === "multi") return optionsEditor(grid, prop);
  if (prop.type === "formula") return formulaEditor(grid, prop, { onDone });
  return null;
}

function numberEditor(grid, prop) {
  return formatEditor(grid, prop, { stack: "menu-pad stack" });
}

/**
 * The three blocks of a number's format (its kind, its decimals, how it is drawn), a number column's and a formula
 * column's alike: `stack` the class of the element that holds them. Each change is read of the column as it is
 * then, and the blocks drawn again by `update`, so that what is chosen shows as chosen.
 */
function formatEditor(grid, prop, { stack, formula = false }) {
  const root = h("div", { class: stack });
  const set = (patch) => grid.setColumn(prop.id, (now) => ({ numberFormat: { ...(now.numberFormat || defaultNum()), ...patch } }));
  const draw = () => {
    const format = (grid.byId[prop.id] ?? prop).numberFormat || defaultNum();
    const hint = say("进度条：百分比按 0–100% 画，其他数字按这一列的最大值画。星级：1–5 星。");
    const display = offered(grid, "numberDisplay");
    root.replaceChildren(...kids(
      heading(say("格式")),
      h("div", { class: "fmt-grid" }, numberFormats().map((each) => h("button", {
        type: "button",
        class: `fmt-btn${format.format === each.id ? " on" : ""}`,
        on: { click: () => set({ format: each.id, display: each.id === "percent" ? format.display : format.display === "bar" ? "number" : format.display }) },
      }, h("span", null, each.label), h("span", { class: "muted sm num" }, each.sample)))),
      heading(say("小数位数")),
      seg({ value: format.decimals, onChange: (value) => set({ decimals: value }), options: [{ value: null, label: say("自动") }, { value: 0, label: "0" }, { value: 1, label: "1" }, { value: 2, label: "2" }, { value: 3, label: "3" }] }),
      display ? heading(say("显示为")) : null,
      display ? seg({ value: format.display, onChange: (value) => set({ display: value }), options: [{ value: "number", label: say("数字") }, { value: "bar", label: say("进度条") }, { value: "stars", label: say("星级") }] }) : null,
      display ? h("div", { class: "muted sm" }, formula ? `${hint}${speaking() === "en" ? " " : ""}${say("公式算出数字时按这里显示。")}` : hint) : null));
  };
  draw();
  return { element: root, update: draw };
}

function optionsEditor(grid, prop) {
  const { wrap, input } = field({ icon: "plus", placeholder: say("添加选项，回车确认") });
  input.dataset.field = "option";
  const list = h("div", { class: "menu-scroll", "data-scroll": "options" });
  const live = () => grid.byId[prop.id] ?? prop;
  const setOptions = (options) => grid.setColumn(prop.id, { options: options.map((option) => ({ ...option, added: undefined })) });
  const usage = (id) => grid.rows().filter((row) => {
    const value = row.values[prop.id];
    return Array.isArray(value) ? value.includes(id) : value === id;
  }).length;
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || composing(event)) return;
    const name = optionName(input.value);
    const options = live().options || [];
    input.value = "";
    if (!name || options.some((option) => option.name === name)) return;
    setOptions([...options, { id: uid("o"), name, color: nextColor(live()) }]);
  });
  const draw = () => {
    const options = live().options || [];
    list.replaceChildren(...kids(...options.map((option, at) => {
      const counted = offered(grid, "usage");
      const row = h("div", { class: "opt-row", "data-opt": option.id }, h("span", { class: "grip" }, icon("grip", 14)), pill(option), option.done ? h("span", { class: "tag-done" }, say("完成")) : null, h("span", { class: "grow" }), counted ? h("span", { class: "muted sm" }, String(usage(option.id))) : null, icon("chevronRight", 14, { cls: "muted" }));
      // Dragged up or down among the others (as a column's line in the settings): the options' order.
      row.addEventListener("mousedown", (event) => {
        const rows = () => [...list.querySelectorAll(":scope > .opt-row")];
        startReorder(event, { axis: "y", index: at, items: rows, keyOf: (each) => each.dataset.opt, onDrop: (from, to) => setOptions(moveItem(live().options || [], from, to)) });
      });
      row.addEventListener("click", () => optionMenu(grid, prop, option.id, row, { usage: counted ? usage(option.id) : 0 }));
      return row;
    })));
    if (!options.length) list.append(h("div", { class: "menu-empty" }, say("还没有选项。也可以直接在格子里输入，回车即创建。")));
  };
  draw();
  return {
    element: h("div", { class: "opt-editor" }, h("div", { class: "menu-pad" }, wrap), list, h("div", { class: "muted sm menu-pad" }, offers(grid).optionsHint ?? say("拖动调整顺序；这个顺序也是看板分栏和排序的顺序。"))),
    update: draw,
  };
}

/**
 * An option's menu (an option clicked among a column's options, a board column's ···): its name in a field
 * (with `onRename`, a row that edits it where it stands), 隐藏这一列 (with `onHide`: a board's), counts as done (a
 * select's), delete, its color.
 */
export function optionMenu(grid, prop, optionId, anchor, { usage = 0, onRename, onHide, placement = "right", onClose } = {}) {
  const live = () => grid.byId[prop.id] ?? prop;
  const patch = (change) => grid.setColumn(prop.id, (now) => ({ options: (now.options || []).map((option) => ({ ...(option.id === optionId ? { ...option, ...change } : option), added: undefined })) }));
  let rename = () => {};
  return pop(grid.layer, anchor, {
    width: 220,
    placement,
    onClose: () => { rename(); onClose?.(); },
    build: (node, api) => {
      const option = (live().options || []).find((each) => each.id === optionId);
      if (!option) return void api.close();
      if (onRename) node.append(...kids(item({ icon: "edit", label: say("重命名"), onClick: () => { api.close(); onRename(); } })));
      else if (offered(grid, "optionNames")) {
        const input = h("input", { class: "text-input", value: option.name, "data-field": "option-name" });
        // A host that writes the name itself (a data file's) takes another option's name too: the two folded into one, as
        // the reader says once asked (the line under the field says so first).
        const merges = typeof grid.renameOption === "function";
        const error = h("div", { class: "input-error", hidden: true }, merges ? say("已有这个选项，改完会问是否合并") : say("这个选项已经存在"));
        const taken = () => input.value.trim() !== option.name && (live().options || []).some((each) => each.name === input.value.trim());
        // Sent once (Enter, then the menu's close, then the field's blur all commit; a host's write takes a moment, so the
        // option's name is still the old one at the second: sent again, it was a second rewrite asked for, said as held).
        let sent = null;
        rename = () => {
          const name = optionName(input.value);
          const now = (live().options || []).find((each) => each.id === optionId);
          if (!name || !now || name === now.name) return;
          if (merges) {
            if (name === sent) return;
            sent = name;
            return void grid.renameOption(prop.id, optionId, name, { merge: taken() });
          }
          if (!taken()) patch({ name });
        };
        input.addEventListener("input", () => { error.hidden = !taken(); });
        input.addEventListener("blur", () => rename());
        input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !composing(event)) { rename(); api.close(); } });
        node.append(...kids(h("div", { class: "menu-pad" }, input), error));
        input.focus({ preventScroll: true });
      }
      const done = Boolean(option.done);
      const palette = swatches(COLORS, { value: option.color, label: colorLabel, onPick: (color) => patch({ color }) });
      node.append(...kids(
        onHide ? item({ icon: "eyeOff", label: say("隐藏这一列"), onClick: () => { api.close(); onHide(); } }) : null,
        prop.type === "select" && offered(grid, "optionDone") ? checkItem({ icon: "check", label: say("视为已完成"), on: done, tip: say("勾上后，这个选项的记录整行变淡，算作已完成"), onChange: (on) => patch({ done: on || undefined }) }) : null,
        offered(grid, "optionDelete") ? item({ icon: "trash", label: onRename ? say("删除这一列") : say("删除选项"), danger: true, onClick: () => {
          grid.deleteOption(prop.id, optionId);
          rename = () => {};
          api.close();
          grid.snack(usage ? say("已删除选项「{0}」，{1} 条记录的这一格被清空", option.name, usage) : say("已删除选项「{0}」", option.name));
        } }) : null,
        offered(grid, "optionDelete") || offered(grid, "optionDone") || onHide ? sep() : null,
        heading(say("颜色")),
        palette.element,
      ));
      api.update = () => {
        const now = (live().options || []).find((each) => each.id === optionId);
        if (!now) return void api.close();
        palette.set(now.color);
        const done = node.querySelector(".check-item");
        if (done && done.getAttribute("aria-checked") !== String(Boolean(now.done))) {
          done.setAttribute("aria-checked", String(Boolean(now.done)));
          done.lastElementChild.replaceWith(box(Boolean(now.done)));
        }
      };
    },
  });
}

// ---------- a formula's editor: what it refers to put in by a click, its results shown as it is typed ----------
function formulaEditor(grid, prop, { onDone }) {
  const area = h("textarea", { class: "formula-input", spellcheck: "false", placeholder: say("例如：{估时} * (1 - {进度})"), "data-field": "formula" });
  area.value = exprToNames(prop.formula || "", grid.columns());
  const status = h("div", { class: "formula-status" });
  const preview = h("div", { class: "formula-preview" });
  const done = h("button", { type: "button", class: "btn primary sm" }, say("完成"));
  const read = () => {
    const words = area.value;
    const ids = exprToIds(words, grid.columns());
    const node = words.trim() ? compile(ids) : null;
    const error = node instanceof FormulaError ? node.message : null;
    const unknown = [...words.matchAll(/\{([^}]+)\}/g)].map((found) => found[1].trim()).filter((name) => !grid.columns().some((each) => each.name === name || each.id === name));
    return { words, ids, error, unknown };
  };
  const draw = () => {
    const { words, ids, error, unknown } = read();
    status.classList.toggle("bad", Boolean(error || unknown.length));
    status.textContent = error ? error : unknown.length ? say("找不到属性：{0}", unknown.join(say("、"))) : words.trim() ? say("公式可用") : say("用 {属性名} 引用同一行的值");
    done.disabled = Boolean(error) || unknown.length > 0;
    preview.hidden = Boolean(error || unknown.length || !words.trim());
    if (preview.hidden) return;
    const fake = { ...(grid.byId[prop.id] ?? prop), formula: ids };
    const map = { ...grid.byId, [prop.id]: fake };
    preview.replaceChildren(...kids(...grid.shownRows().slice(0, 3).map((row) => {
      const value = getValue(row, fake, map);
      return h("div", { class: "fp-row" }, h("span", { class: "ellipsis" }, offers(grid).rowName?.(row) ?? (titleOf(row, grid.columns()) || say("无标题"))), h("span", { class: `num${isError(value) ? " v-error" : ""}` }, isError(value) ? value.error : displayText(value, fake) || "空"));
    })));
  };
  const insert = (words) => {
    const from = area.selectionStart;
    const to = area.selectionEnd;
    area.value = area.value.slice(0, from) + words + area.value.slice(to);
    area.focus();
    const at = from + words.length - (words.endsWith("()") ? 1 : 0);
    area.setSelectionRange(at, at);
    draw();
  };
  const save = () => {
    const { ids, error, unknown } = read();
    if (error || unknown.length) return;
    grid.setColumn(prop.id, { formula: ids });
    onDone?.();
  };
  area.addEventListener("input", draw);
  area.addEventListener("keydown", (event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save(); });
  done.addEventListener("click", save);
  const format = formatEditor(grid, prop, { stack: "fmt-stack", formula: true });
  draw();
  requestAnimationFrame(() => area.focus({ preventScroll: true }));
  return {
    element: h("div", { class: "formula" }, area, status, preview,
      format.element,
      heading(say("插入属性")),
      h("div", { class: "formula-chips" }, grid.columns().filter((each) => each.id !== prop.id).map((each) => h("button", { type: "button", class: "chip-btn", on: { click: () => insert(`{${each.name}}`) } }, typeIcon(each.type, 13), each.name))),
      heading(say("函数")),
      h("div", { class: "formula-funcs" }, Object.entries(FUNCS).map(([name, fn]) => tip(h("button", { type: "button", class: "fn-row", on: { click: () => insert(`${name}()`) } }, h("code", null, say(fn.sig)), h("span", { class: "muted sm" }, say(fn.desc))), say(fn.desc)))),
      h("div", { class: "formula-foot" }, h("span", { class: "muted sm" }, offers(grid).formulaFoot ?? say("只算同一行；文件里只存公式，不存结果")), done)),
    update: () => { draw(); format.update(); },
  };
}
