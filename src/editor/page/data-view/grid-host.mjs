// A data file's table as the table core's column menus and cell editors read and change it (src/shared/grid/column-menu.mjs
// says what a host gives: its layer, byId, columns(), setColumn, changeType, setCell, sort, hide…; docs/folders.md "Kinds of
// a column"). Its columns are the page's (index.mjs columns()), each as the core sees one (`propOf`: { id, name, type,
// options, numberFormat, align, dateForm, key }, by table.json's column: src/server/folder-table.mjs); what the core
// changes of one is a request of table.json's (POST data-table, one at a time in order: never the file), drawn at once
// (`patch`) and as the server's answer says; its name typed in its header written as the page writes a name (`rename`: a
// CSV's header cell, or table.json's name for a CSV with none); a sort, a filter, a column hidden the page's. Its cards stand
// in `layer` (.dv-core: the core's look, the page's colors; ./style.mjs), which the page's own cards make way for
// (./cards.mjs). What the core says is said in the editor's language, its tips as the page's `title`.
import { useHost } from "../../../shared/grid/host.mjs";
import { anyOpen, closeAll, refreshAll } from "../../../shared/grid/menu.mjs";
import { gridStyle } from "../../../shared/grid/style.mjs";
import { COLORS, typeLabel } from "../../../shared/grid/types.mjs";
import { dateFormFrom } from "../../../shared/grid/detect.mjs";
import { FORMULA_MOST } from "../../../shared/grid/own-columns.mjs";
import { fileDate } from "../../../shared/database.mjs";
import { language, t } from "../../../shared/i18n/index.mjs";
import { el } from "./tree.mjs";

/** The kinds a data file's column may be (公式 a new column's alone, of Gallery's own: formula-column.mjs). */
export const DATA_TYPES = ["text", "number", "select", "date", "url"];
/** A status's options a column made one of starts with at most: the different words of the rows read, in their order. */
const SEEDED_MOST = 30;

useHost({
  language: () => (language === "en" ? "en" : "zh"),
  tip: (node, words) => {
    if (words === null) node.removeAttribute("title");
    else node.setAttribute("title", words);
  },
});

/** A data file's select is 状态 (its kinds as the page names them). */
export const typeNameOf = (type) => (type === "select" ? t("状态") : type === "value" ? t("值") : typeLabel(type));

/**
 * The host of the page whose `ctx` gives: root (where the layer goes), columns() (the columns shown), all() (every one),
 * propOf(column), table() (table.json as shown), setTable(table) (an answer's), onState() (writes pending or done), patch(id, set) (drawn at once: a column's
 * fields, null taking one off), patchView(view), base, slug, token, rename(prop, name), sort(prop, dir), filter(prop),
 * notice(words, tone), sample() (the rows read), words(row, column) (a cell's words), formulas() (formula-column.mjs's, its
 * columns made, taken away, previewed), structure() (structure.mjs's: the file's columns put in, taken out, moved).
 */
export function createGridHost(ctx) {
  const style = document.createElement("style");
  style.textContent = gridStyle(".dv-core");
  document.head.append(style);
  const layer = el("div", "dv-core dv-layer");
  ctx.root.append(layer);
  const byKey = () => new Map(ctx.columns().map((column) => [String(column.key), column]));
  let chain = null;

  // A request of table.json's, after those before it; its answer's table taken (the stream says it to other tabs too).
  function write(body) {
    const before = ctx.table();
    const run = async () => {
      try {
        const response = await fetch(`${ctx.base}/__gallery/folder/data-table`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Gallery-Token": ctx.token },
          body: JSON.stringify({ slug: ctx.slug, ...body }),
        });
        const answer = await response.json().catch(() => null);
        if (answer?.ok && answer.table) return void ctx.setTable(answer.table);
        ctx.setTable(before, { back: true });
        // (A formula refused: why, src/server/folder-table.mjs ownSet's.)
        const long = answer?.detail === "formula" && String(body.create?.formula ?? body.set?.formula ?? "").length > FORMULA_MOST;
        ctx.notice(answer?.detail === "cycle" ? t("公式互相引用成环，没有存下") : long ? t("公式太长了，最多 {0} 个字", FORMULA_MOST.toLocaleString("en-US")) : t("没能存下这一项设置"), "error");
      } catch {
        ctx.setTable(before, { back: true });
        ctx.notice(t("没能存下这一项设置"), "error");
      }
    };
    const idle = !chain;
    const sent = (chain ?? Promise.resolve()).then(run, run).finally(() => {
      if (chain !== sent) return;
      chain = null;
      ctx.onState();
    });
    chain = sent;
    if (idle) ctx.onState();
    return sent;
  }
  // A column as a request names it: its id in table.json, or what the file has of it (a JSONL's key first read after the
  // kinds were guessed: none yet).
  const named = (prop) => (prop.id.startsWith("~") ? (ctx.format === "jsonl" ? { key: prop.key } : { at: prop.key }) : prop.id);
  const propById = (id) => {
    for (const column of ctx.all()) {
      const prop = ctx.propOf(column);
      if (prop.id === id) return prop;
    }
    return null;
  };

  // A column's width as its edge is dragged (the core's resize.mjs: a "drag:" merge each move, flush() as it is let go): drawn
  // as it goes (ctx.dragWidth), written once, let go.
  let dragging = null; // { prop, width }
  function setColumn(id, patch, merge = null) {
    const prop = propById(id);
    if (!prop) return;
    const set = { ...(typeof patch === "function" ? patch(prop) : patch) };
    if (typeof merge === "string" && merge.startsWith("drag:") && Object.keys(set).length === 1 && Number.isFinite(set.width)) {
      dragging = { prop, width: Math.min(2000, Math.round(set.width)) }; // (table.json keeps 2000 px at most)
      ctx.dragWidth?.(prop, dragging.width);
      return;
    }
    if (set.name !== undefined) {
      const name = set.name;
      delete set.name;
      if (name !== prop.name) ctx.rename(prop, name);
    }
    if (set.options) {
      // The server names a new option (an id of the page's own is no id of its); a known one keeps its.
      const known = new Set((prop.options ?? []).map((option) => option.id));
      set.options = set.options.map(({ id: own, name, color }) => ({ ...(known.has(own) ? { id: own } : {}), name, ...(color ? { color } : {}) }));
    }
    if (!Object.keys(set).length) return;
    ctx.patch(prop.id, set);
    refresh();
    return write({ column: named(prop), set });
  }

  // A column made `type`: a status's options the words its rows read have (the first SEEDED_MOST); a date's form the one
  // most of its days are written in.
  function changeType(id, type) {
    const prop = propById(id);
    if (!prop || prop.type === "value" || prop.virtual || !DATA_TYPES.includes(type)) return;
    const set = { type };
    const words = () => ctx.sample().map((row) => ctx.words(row, prop.column)).filter((each) => each !== null && each.trim() !== "");
    if (type === "select" && !(prop.options ?? []).length) {
      const names = [];
      for (const each of words()) {
        const name = each.trim();
        if (!/[\r\n]/.test(name) && name.length <= 200 && !names.includes(name)) names.push(name);
        if (names.length >= SEEDED_MOST) break;
      }
      const colors = COLORS.filter((color) => color !== "default");
      set.options = names.map((name, at) => ({ name, color: colors[at % colors.length] }));
    }
    if (type === "date" && !prop.dateForm) {
      const days = words().filter((each) => fileDate(each.trim()) !== null);
      if (days.length) set.dateForm = dateFormFrom(days);
    }
    ctx.patch(prop.id, set);
    refresh();
    return write({ column: named(prop), set });
  }

  function refresh() {
    refreshAll(layer);
  }

  const host = {
    layer,
    get byId() {
      const map = {};
      for (const column of ctx.all()) {
        const prop = ctx.propOf(column);
        map[prop.id] = prop;
      }
      return map;
    },
    columns: () => ctx.all().map(ctx.propOf),
    // The records: none here (a file of millions of rows; its counts are the server's), but the one a cell's editor reads,
    // and the first rows read as a formula's editor previews it.
    rows: () => [],
    shownRows: () => ctx.formulas()?.preview(ctx.sample()) ?? [],
    row: () => null,
    setCell() {},
    hold() {},
    release() {},
    flush() {
      const done = dragging;
      dragging = null;
      if (!done) return;
      ctx.dragWidth?.(done.prop, null);
      if (done.width === Number(done.prop.width)) return;
      ctx.patch(done.prop.id, { width: done.width });
      refresh();
      write({ column: named(done.prop), set: { width: done.width } });
    },
    snack: (words) => ctx.notice(words, "info"),
    setColumn,
    changeType,
    // (A row's handle, the + between rows, an option renamed: the file's structure, grid-control.mjs's and structure.mjs's, put
    // here as the table's controls are made.)
    copyColumn() {},
    // A column put in (a column menu's 在左侧插入, 在右侧插入, the + between two columns, the header's last +: the core's new
    // column's menu): of the kind 公式, one of Gallery's own (formula-column.mjs), standing beside the column `at` names
    // (after the one left of it; "" the first) or past the last, the file as it was; else the file's (structure.mjs).
    insertColumn(prop, at) {
      if (prop?.type === "formula") return void ctx.formulas()?.create({ id: prop.id, name: prop.name, after: afterOf(at) });
      ctx.structure()?.insertColumn(prop, at);
    },
    // A column taken out (its menu's 删除): a formula column of Gallery's own from table.json alone (删除公式列), else the
    // file's (structure.mjs: a CSV's column out of every row, a JSONL's key out of every line).
    deleteColumn(id) {
      const prop = propById(id);
      if (!prop?.virtual) return void ctx.structure()?.deleteColumn(id);
      ctx.formulas()?.remove(id);
      ctx.notice(t("已删除公式列「{0}」", prop.name), "info");
    },
    // A column's header dragged to place `target` among those shown: a formula column's `after` alone (table.json's, the file
    // as it was: moveOwn), else the file's (structure.mjs; the formula columns standing after it go with it).
    moveColumn(id, target) {
      const prop = propById(id);
      if (prop?.virtual) return void moveOwn(prop, target);
      ctx.structure()?.moveColumn(id, target);
    },
    deleteOption() {},
    sort: (rules) => {
      const rule = rules?.[0];
      const prop = rule ? propById(rule.prop) : null;
      if (prop) ctx.sort(prop, rule.dir);
    },
    groupable: () => false,
    grouped: () => null,
    group() {},
    hide: (id) => setColumn(id, { hidden: true }),
    show: (id) => setColumn(id, { hidden: false }),
    menu: {
      types: [...DATA_TYPES, "formula"],
      typeFixed: (prop) => prop.type === "value" || Boolean(prop.virtual),
      typeOff: (type, prop) => (type === "formula" && !prop.virtual ? t("公式列只在 Gallery 里，请新建一列") : null),
      typeName: typeNameOf,
      typeSaid: (type) => (type === "number" || type === "date"
        ? t("已改为{0}，文件里的字没有改动；读不成{0}的格子显示成灰色", typeNameOf(type))
        : t("已改为{0}，文件里的字没有改动", typeNameOf(type))),
      copy: false,
      removeLabel: (prop) => (prop.virtual ? t("删除公式列") : t("删除")),
      hideLabel: t("隐藏"),
      optionDelete: false,
      optionDone: false,
      usage: false,
      optionsHint: t("拖动调整顺序，排序按这个顺序。选项的颜色和顺序存在 Gallery 里，文件不变。"),
      numberDisplay: false,
      rowName: (row) => t("第 {0} 行", row.n),
      formulaFoot: t("只算同一行；公式存在 Gallery 里，不写进文件"),
    },
  };
  // Where a new formula column stands for the core's `at` ({ side, of: a column's id }, none: past the last): after the column
  // `of` names, or after the one left of it ("" where none is; one Gallery keeps no id of skipped).
  function afterOf(at) {
    if (!at?.of) return undefined;
    const ids = ctx.all().map((column) => ctx.propOf(column).id);
    const place = ids.indexOf(at.of);
    if (place < 0) return undefined;
    if (at.side !== "left") return at.of.startsWith("~") ? undefined : at.of;
    for (let back = place - 1; back >= 0; back--) if (!ids[back].startsWith("~")) return ids[back];
    return "";
  }

  // Formula column `prop` put at place `target` among the columns shown (before the one there; past the last, none): it
  // stands after the column left of it there ("" the first; one Gallery keeps no id of skipped), the formula columns after it
  // going with it. Where that column stands after it itself (one of those that go with it), those first stand where it stood.
  function moveOwn(prop, target) {
    const shown = ctx.columns().map((column) => ctx.propOf(column).id);
    const before = shown[target];
    if (before === prop.id || (before === undefined && shown.at(-1) === prop.id)) return;
    const rest = shown.filter((id) => id !== prop.id);
    const place = before === undefined ? rest.length : rest.indexOf(before);
    if (place < 0) return;
    let after = "";
    for (let back = place - 1; back >= 0; back--) {
      if (rest[back].startsWith("~")) continue;
      after = rest[back];
      break;
    }
    if (after === (prop.after ?? null)) return;
    const columns = ctx.table()?.columns ?? [];
    const own = new Map(columns.filter((each) => each.virtual).map((each) => [each.id, each]));
    let up = own.get(after);
    const seen = new Set();
    while (up && !seen.has(up.id)) {
      if (up.after === prop.id) {
        for (const child of columns.filter((each) => each.virtual && each.after === prop.id)) setColumn(child.id, { after: prop.after ?? null });
        break;
      }
      seen.add(up.id);
      up = own.get(up.after);
    }
    setColumn(prop.id, { after });
  }

  return {
    host,
    layer,
    /** table.json changed (an answer, the stream, another tab): the cards open drawn again as it says. */
    refresh,
    /** Every card of the core's closed (the page goes elsewhere: another view, another 文件格式). */
    close: () => closeAll(layer),
    /** Whether a card of the core's is open (its keys its own). */
    anyOpen: () => anyOpen(layer),
    /** A request of table.json's (a view's: frozen, showCalc, calc; a column's), after those before it. */
    write,
    get pending() { return Boolean(chain); },
    // A column's first answer can queue another write for the column order.
    async settled() { while (chain) await chain; },
    named,
    propById,
    byKey,
  };
}
