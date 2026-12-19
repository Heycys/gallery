// A data file's structure changed from its table (docs/folders.md "Changing a data file's structure"; U8 of the table plan,
// the server's T4 U7: src/server/folder-data-structure.mjs): a column put in (the + between two columns, a column menu's
// 在左侧插入 and 在右侧插入), moved (its header dragged) or taken out (its menu's 删除), a JSONL's key renamed (its name typed
// in its header) or taken out, a status's option renamed (its name typed in its menu: another option's name asks first
// whether the two are to be one), and rows put in between two (the + left of them), copied (创建副本), taken out (删除: the
// rows selected) or moved (a row's handle dragged).
//   - A CSV's column is the file's: put in, moved or taken out in every row, the file rewritten (256 MB at most). A JSONL's
//     columns are its keys in Gallery's order (table.json's `order`): one put in is a key no line has yet (put in a line as
//     a value is typed in its column), one moved changes that order alone, the file as it was; one taken out is taken out of
//     every line that has it, as a key renamed is renamed in each.
//   - A rewrite of the whole file shows how far it has gone in a bar over the table; meanwhile no other change is taken (the
//     +, a column's 插入 and 删除, a row's menu grayed; a key typed, a paste, Delete said: 正在改写文件), the rows read anew
//     once it is done (index.mjs's writer: a rewrite's answer). So does its undoing or redoing (撤销, 重做: the writer's
//     onStep), and a change of the columns waits no undo or redo either (one waiting its turn: said, not made). Refused
//     (another program has the file, it is past 256 MB, the only column, a key a line has already), said on a card or in a
//     line (index.mjs onRefused).
//   - A change of a CSV's columns names its column by the place the reader saw it at, and the file as the reader saw it as it
//     was made: its generation, its header's hash (carried on only through this page's own writes of the header). The
//     server refuses it (changed) when the file is another by its turn (an undo answered before it, another program's header
//     read anew), never deleting, moving or renaming another column (U8's review). Sent again (a card's 再试一次, 合并 asked)
//     it names that file still.
// `ctx` gives: format, state, writer, root, chipsRow (the bar goes under it), allColumns(), columns() (those shown),
// propOf(column), columnOfProp(id) (a column by its core id), rowAt(place) (read, or null), openedOn(row), readRows(places),
// active() (sorted, filtered or searched), prepare(op), notice(text, tone), grid (grid-host.mjs's), layout(), finishEditing(),
// anchors (a JSONL's keys put in beside a column: Map(key -> { of, side })), headOf(column) (its header cell drawn), select(null)
// (the selection cleared), selectColumn(key), selectRow(n) (the cell framed there once it shows), tableColumnOf(key) (a JSONL's
// key's table.json column), setOrder(ids) (a JSONL's columns' order, table.json's), carry(row) (a row's hash as this page's
// writes left it), count() (the rows that show), headerCtx() (a CSV's header row as an edit names it), openMenu(anchor, items),
// rawItem(places) (a row's menu's 复制原始记录, ./raw.mjs: none, none in it).
import { heading, item, pop } from "../../../shared/grid/menu.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { ICONS } from "./icons.mjs";
import { countSaid } from "./model.mjs";
import { el } from "./tree.mjs";

/** The kinds of a structure change (the server's STRUCTURE_KINDS). */
export const STRUCTURE = new Set(["column-insert", "column-move", "column-delete", "key-rename", "key-delete", "option-rename"]);
const ROWS_MOST = 10_000; // rows taken out at once (the server's PASTE_CELLS)

export function createStructure(ctx) {
  const { format, state, writer } = ctx;
  const csv = format === "csv";
  let going = null; // a rewrite of this page's on its way: { what, percent }
  const bar = el("div", "dv-rewrite");
  bar.setAttribute("role", "status");
  const barWords = el("span", "dv-rewrite-words");
  const barTrack = el("span", "dv-rewrite-track");
  const barFill = el("span", "dv-rewrite-fill");
  barTrack.append(barFill);
  bar.append(el("span", "dv-spin"), barWords, barTrack);
  bar.hidden = true;
  ctx.chipsRow.after(bar);

  const said = (what, way) => (way === "undo" ? t("正在撤销，改写文件") : way === "redo" ? t("正在重做，改写文件") : null) ?? ({
    "column-insert": t("正在插入一列，改写文件"),
    "column-move": t("正在移动这一列，改写文件"),
    "column-delete": t("正在删除这一列，改写文件"),
    "key-rename": t("正在改键名，改写文件"),
    "key-delete": t("正在删除这个键，改写文件"),
    "option-rename": t("正在改选项名，改写文件"),
  })[what] ?? t("正在改写文件");
  function drawBar() {
    bar.hidden = !going;
    ctx.root.classList.toggle("dv-rewriting", Boolean(going));
    if (!going) return;
    const percent = going.percent;
    const words = said(going.what, going.way);
    barWords.textContent = percent === null ? `${words}…` : `${words}… ${percent}%`;
    barFill.style.width = `${percent ?? 0}%`;
  }

  /** Whether a rewrite of this page's (or its undoing, its redoing) is on its way: said (正在改写文件), true; else false. */
  function held() {
    if (!going) return false;
    ctx.notice(t("正在改写文件，等它写完再改"), "info");
    return true;
  }

  // A change of the columns: held too while an undo or a redo waits its turn (its step not taken yet: what it undoes may be a
  // change of the columns, the places the reader sees others by then).
  function heldColumns() {
    if (held()) return true;
    const way = writer.stepping;
    if (!way) return false;
    ctx.notice(way === "redo" ? t("正在重做，等它写完再改") : t("正在撤销，等它写完再改"), "info");
    return true;
  }

  // What a change of the columns names: the file as the reader saw it as the change was made (its generation, a CSV's
  // header's hash then: kept on the op, sent again as it was), and, as it goes, that hash carried on through this page's own
  // writes of the header since (a header cell renamed, a column named past the last: index.mjs's ownHashes, row 0). Rows
  // moved or taken out together: each row's hash as this page's own answers carried it.
  const stamped = (op) => (Number.isInteger(op.gen) ? op : { ...op, gen: state.gen, ...(csv && state.dialect?.header ? { hh: state.hh ?? "" } : {}) });
  const stamp = (op) => (typeof op.hh === "string" ? { ...op, hh: ctx.carry({ n: 0, h: op.hh }).h } : op);
  const carryRows = (op) => ({ ...op, rows: op.rows.map((row) => ({ ...row, ...ctx.carry(row) })), ...(op.to ? { to: { ...op.to, h: ctx.carry({ n: op.to.n, h: op.to.h }).h } } : {}) });
  /** An op of these sent (again: a card's 再试一次) as it goes now; null when it is none of these. */
  function prepare(op) {
    if (STRUCTURE.has(op.kind)) return stamp(stamped(op));
    if ((op.kind === "move" || op.kind === "delete") && Array.isArray(op.rows)) return carryRows({ ...op, gen: state.gen });
    return null;
  }

  // A structure change sent (named as the file is now, as the reader sees it), the bar shown until its answer; `then(answer)` after.
  function send(op, then = null) {
    if (heldColumns()) return;
    ctx.finishEditing();
    const made = stamped(op);
    going = { what: made.kind, percent: null };
    drawBar();
    writer.edit(made, { prepare: stamp, then: (answer) => {
      going = null;
      drawBar();
      then?.(answer);
    } });
  }

  // ---------- columns ----------
  const columnById = (id) => ctx.allColumns().find((column) => ctx.propOf(column).id === id) ?? null;
  const keysNow = () => new Set([...state.keys, ...state.extraKeys]);
  // The file's own columns (a formula column of Gallery's own is none of them: table.json's alone, standing after the column
  // its `after` names: src/shared/grid/own-columns.mjs withOwn).
  const fileOf = (list) => list.filter((column) => column.own === undefined);
  const sameColumn = (a, b) => String(a.key) === String(b.key);

  // Where a column put in beside `of` (`side` of it) stands among the file's: beside `of` itself, or, beside a formula
  // column, right of the file's column before it (the first's left where none is). `ahead`: the formula columns that stand
  // past the place it was put in until the file's next column and after one before it: to stand after the new one.
  function besideFile(of, side) {
    if (of.own === undefined) return { of, side, ahead: [] };
    const all = ctx.allColumns();
    const place = all.findIndex((column) => sameColumn(column, of)) + (side === "right" ? 1 : 0);
    let left = null;
    for (let back = place - 1; back >= 0; back--) if (all[back].own === undefined) {
      left = all[back];
      break;
    }
    const near = left ?? fileOf(all)[0];
    if (!near) return null;
    const before = new Set(all.slice(0, place).map((column) => ctx.propOf(column).id));
    const ahead = [];
    for (const column of all.slice(place)) {
      if (column.own === undefined) break;
      const prop = ctx.propOf(column);
      if (prop.after === undefined || prop.after === "" || before.has(prop.after)) ahead.push(prop.id);
    }
    return { of: near, side: left ? "right" : "left", ahead };
  }
  // The formula columns `ahead` made to stand after the column just put in (`id`, table.json's, as its answer says it; none
  // there, its column at `place` once table.json has one: tried a while).
  function standAfter(ahead, id, place, tries = 40) {
    if (!ahead.length) return;
    const found = typeof id === "string" ? id : ctx.tableColumnOf(place)?.id;
    if (typeof found !== "string") {
      if (tries > 0) setTimeout(() => standAfter(ahead, null, place, tries - 1), 50);
      return;
    }
    for (const own of ahead) ctx.grid.write({ column: own, set: { after: found } });
  }

  // A CSV column just put in at `place`, as table.json's request names it: its id where the answer's table has one, else by
  // its header's name (made unique by the new column's menu) or, with no header, its place.
  const madeColumn = (answer, place, name, named) => answer?.table?.columns?.find((each) => each.at === place)?.id ?? (named ? { name, nth: 0 } : { at: place });

  /** A column put in beside the column `at.of` (`at.side` "left" or "right"), of `prop`'s kind and name (the core's new column menu). */
  function insertColumn(prop, at) {
    const asked = at ? columnById(at.of) : ctx.columns().at(-1);
    if (!asked) return;
    // (Beside a formula column of Gallery's own: by the file's column it stands by.)
    const beside = besideFile(asked, at?.side ?? "right");
    if (!beside) return;
    const { of, side, ahead } = beside;
    if (csv) {
      const place = Number(of.key) + (side === "right" ? 1 : 0);
      const named = Boolean(state.dialect?.header);
      if (named && place >= fileOf(ctx.allColumns()).length) {
        // Past the last column, a header: the header a cell longer (the rows as they are: a cell typed in one puts it there),
        // no rewrite of the file (a file of any size).
        if (heldColumns()) return;
        ctx.finishEditing();
        writer.edit({ kind: "column", ...ctx.headerCtx(), words: prop.name }, { prepare: ctx.prepare, then: (answer) => {
          if (!answer.ok) return;
          // (Formula columns to stand after it: its kind written too, table.json a column of it to name.)
          if ((prop.type && prop.type !== "text") || ahead.length) ctx.grid.write({ column: madeColumn(null, place, prop.name, true), set: { type: prop.type || "text" } });
          standAfter(ahead, null, place);
          ctx.selectColumn(place);
        } });
        return;
      }
      send({ kind: "column-insert", at: place, ...(named ? { name: prop.name } : {}) }, (answer) => {
        if (!answer.ok) return;
        // Its kind as chosen (table.json's: the file holds words); a CSV of no header, its name there too.
        const set = { ...(prop.type && prop.type !== "text" ? { type: prop.type } : {}), ...(!named && prop.name ? { name: prop.name } : {}) };
        if (Object.keys(set).length) ctx.grid.write({ column: madeColumn(answer, place, prop.name, named), set });
        standAfter(ahead, madeColumn(answer, place, prop.name, named), place);
        ctx.selectColumn(place);
      });
      return;
    }
    // A JSONL's: a key no line has yet, where it was put (Gallery's own: the file as it was until a value is typed in it).
    if (held()) return;
    const key = prop.name.trim();
    if (!key || keysNow().has(key)) return void ctx.notice(t("已经有一个叫“{0}”的键了", key), "info");
    state.extraKeys.push(key);
    ctx.anchors.set(key, { of: of.key, side, type: prop.type });
    ctx.layout();
    ctx.selectColumn(key);
  }

  /** Column `id` taken out: a CSV's from every row (its file rewritten), a JSONL's key from every line that has it. */
  function deleteColumn(id) {
    const column = columnById(id);
    if (!column) return;
    const name = column.name;
    const done = (answer) => {
      if (answer.ok) ctx.notice(t("已删除「{0}」这一列", name), "info");
    };
    if (csv) return void send({ kind: "column-delete", at: Number(column.key) }, done);
    if (!state.keys.includes(column.key)) {
      // A key no line has: Gallery's own, gone.
      state.extraKeys = state.extraKeys.filter((key) => key !== column.key);
      ctx.anchors.delete(column.key);
      return void ctx.layout();
    }
    send({ kind: "key-delete", key: column.key }, done);
  }

  /**
   * Column `id` moved to place `target` among the columns that show (the core's drag: before the one there, past the last at
   * the end); a formula column of Gallery's own there, before the file's next one (the formula columns stand by the file's
   * column they follow: grid-host.mjs moves one of them).
   */
  function moveColumn(id, target) {
    const column = columnById(id);
    const all = ctx.columns();
    const shown = fileOf(all);
    if (!column || column.own !== undefined || !shown.length) return;
    // The file's column it is put before: the first of the file's at `target` or past it.
    const next = all.slice(target).find((each) => each.own === undefined);
    if (next && sameColumn(next, column)) return; // (before itself: where it is)
    target = next ? shown.indexOf(next) : shown.length;
    if (csv) {
      const from = Number(column.key);
      const before = shown[target];
      const last = Number(shown.at(-1).key);
      // (Past the last, the last itself: where it is.)
      const to = before ? (from < Number(before.key) ? Number(before.key) - 1 : Number(before.key)) : from < last ? last : from === last ? from : last + 1;
      if (to === from) return;
      return void send({ kind: "column-move", from, to });
    }
    // A JSONL's: its keys in another order, table.json's (the file as it is).
    if (held()) return;
    const keys = fileOf(ctx.allColumns()).map((each) => each.key).filter((key) => key !== column.key);
    const lastOther = shown.filter((each) => !sameColumn(each, column)).at(-1);
    const at = shown[target] ? keys.indexOf(shown[target].key) : lastOther ? keys.indexOf(lastOther.key) + 1 : keys.length;
    keys.splice(at < 0 ? keys.length : at, 0, column.key);
    ctx.anchors.clear();
    const ids = [];
    keys.forEach((key, place) => {
      const own = ctx.tableColumnOf(key);
      if (own) ids.push(own.id);
      // A key no line has yet (Gallery's own) keeps its place beside the one before it.
      else if (!state.keys.includes(key)) ctx.anchors.set(key, place ? { of: keys[place - 1], side: "right" } : { of: keys[1], side: "left" });
    });
    ctx.setOrder(ids);
  }

  /** A JSONL's key `prop` renamed `name` in every line that has it (its header's name typed). */
  function renameKey(prop, name) {
    const key = prop.key;
    if (!state.keys.includes(key)) {
      if (keysNow().has(name)) return void ctx.notice(t("已经有一个叫“{0}”的键了", name), "info");
      state.extraKeys = state.extraKeys.map((each) => (each === key ? name : each));
      const anchor = ctx.anchors.get(key);
      ctx.anchors.delete(key);
      if (anchor) ctx.anchors.set(name, anchor);
      return void ctx.layout();
    }
    send({ kind: "key-rename", from: key, to: name });
  }

  // ---------- a status's option renamed ----------
  // Its cells' words written so in the file (table.json's option follows); another option's name: the two made one, the reader
  // asked first.
  function renameOption(propId, optionId, name, { merge = false } = {}) {
    const prop = ctx.grid.host.byId[propId];
    const option = prop?.options?.find((each) => each.id === optionId);
    if (!prop || !option || option.name === name) return;
    const op = stamped({ kind: "option-rename", ...(csv ? { at: Number(prop.key) } : { key: prop.key }), from: option.name, to: name });
    if (merge) return void askMerge(prop, option.name, name, () => send({ ...op, merge: true }));
    send(op);
  }
  // Two options made one: asked on a card under the column's header (合并 / 取消).
  let asking = null;
  function askMerge(prop, from, to, yes) {
    const column = columnById(prop.id);
    const anchor = (column && ctx.headOf(column)) ?? ctx.root;
    asking = { op: null };
    pop(ctx.grid.layer, anchor, {
      width: 280,
      build: (node, api) => {
        node.classList.add("dv-merge");
        node.append(
          heading(t("合并选项")),
          el("div", "dv-merge-words", t("这一列已经有「{0}」了。把「{1}」改成「{0}」，文件里写着「{1}」的格子都会改写成「{0}」，两个选项合成一个。", to, from)),
          item({ icon: "swap", label: t("合并到「{0}」", to), onClick: () => {
            api.close();
            yes();
          } }),
          item({ icon: "back", label: t("取消"), onClick: () => api.close() }),
        );
      },
      onClose: () => {
        asking = null;
      },
    });
  }

  // ---------- rows ----------
  // The rows a row's menu is of: those selected where `r` is one of them (whole rows), else `r` alone; in the order shown.
  function rowsOf(r, sel) {
    const top = sel ? Math.min(sel.r0, sel.r1) : r;
    const bottom = sel ? Math.max(sel.r0, sel.r1) : r;
    if (!sel || r < top || r > bottom) return [r];
    const list = [];
    for (let place = top; place <= bottom; place++) list.push(place);
    return list;
  }

  /** Rows at places `places` taken out (one step): read first where they are not yet. */
  async function deleteRows(places) {
    if (held()) return;
    if (places.length > ROWS_MOST) return void ctx.notice(t("一次最多删除 {0} 行，选中的有 {1} 行，没有删除", countSaid(ROWS_MOST), countSaid(places.length)), "info");
    const missing = places.filter((place) => !ctx.rowAt(place));
    const read = missing.length ? await ctx.readRows(missing) : new Map();
    if (!read) return void ctx.notice(t("没读到这些行，没有删除"), "error");
    const rows = places.map((place) => ctx.rowAt(place) ?? read.get(place)).filter(Boolean);
    if (rows.length !== places.length || rows.some((row) => !row.h)) return void ctx.notice(t("这些行里有读不全的行（超过 1 MB），没有删除"), "info");
    ctx.finishEditing();
    ctx.select(null);
    if (rows.length === 1) return void writer.edit({ kind: "delete", ...ctx.openedOn(rows[0]) }, { prepare: ctx.prepare });
    writer.edit({ kind: "delete", gen: state.gen, rows: rows.map((row) => {
      const own = ctx.openedOn(row);
      return { n: own.n, h: own.h, prev: own.prev, next: own.next, version: own.version };
    }) }, { prepare });
  }

  /** Rows at places `places` copied, each put right after itself (创建副本: a step each, the last row's first). */
  function duplicateRows(places) {
    if (held()) return;
    const rows = places.map((place) => ctx.rowAt(place));
    if (rows.some((row) => !row?.h)) return void ctx.notice(t("这一行还没读进来，或超过 1 MB，没有创建副本"), "info");
    ctx.finishEditing();
    for (const row of [...rows].sort((a, b) => b.n - a.n)) writer.edit({ kind: "duplicate", ...ctx.openedOn(row) }, { prepare: ctx.prepare });
  }

  /** A row put in before (`side` "before") or after row at place `place` (the + left of the rows). */
  function insertRow(place, side) {
    if (held()) return;
    if (ctx.active()) return void ctx.notice(t("排序、筛选或搜索时不能在中间插入行，清除后再插入"), "info");
    const row = ctx.rowAt(place);
    if (!row?.h) return void ctx.notice(t("这一行还没读进来，稍后再插入"), "info");
    ctx.finishEditing();
    writer.edit({ kind: "insert", ...ctx.openedOn(row), ...(side === "after" ? { below: true } : {}) }, { prepare: ctx.prepare, then: (answer) => {
      if (answer.ok && Number.isInteger(answer.n)) ctx.selectRow(answer.n);
    } });
  }

  /** Row at place `from` moved before (`side` "before") or after the row at place `to` (its handle dragged). */
  function moveRow(from, to, side) {
    if (held()) return;
    const row = ctx.rowAt(from);
    const dest = side === "before" ? to : to + 1;
    const there = ctx.rowAt(dest);
    if (!row?.h || (dest < ctx.count() && !there?.h)) return void ctx.notice(t("这一行还没读进来，没有移动"), "info");
    ctx.finishEditing();
    const own = ctx.openedOn(row);
    writer.edit({ kind: "move", gen: state.gen, rows: [{ n: own.n, h: own.h, prev: own.prev, next: own.next, version: own.version }], to: there ? { n: there.n, h: there.h } : null }, {
      prepare,
      then: (answer) => {
        if (answer.ok && Number.isInteger(answer.n)) ctx.selectRow(answer.n);
      },
    });
  }

  /** Row `r`'s menu over `anchor`: 创建副本, 删除 (the rows selected where it is one of them). */
  function rowMenu(r, anchor, sel) {
    const places = rowsOf(r, sel);
    const row = ctx.rowAt(r);
    const many = places.length > 1;
    const busy = Boolean(going);
    ctx.openMenu(anchor, [
      { title: many ? t("{0} 行", countSaid(places.length)) : row ? t("第 {0} 行", countSaid(row.n)) : t("这一行") },
      // 复制原始记录 (A7: index.mjs's raw.mjs): the records as the file holds them.
      ...(ctx.rawItem ? [ctx.rawItem(places)] : []),
      { label: t("创建副本"), icon: ICONS.copy, disabled: busy || !row, hint: many ? t("{0} 行", countSaid(places.length)) : undefined, run: () => duplicateRows(places) },
      { label: t("删除"), icon: ICONS.trash, danger: true, disabled: busy, hint: many ? t("{0} 行", countSaid(places.length)) : undefined, run: () => deleteRows(places) },
    ]);
  }

  return {
    insertColumn,
    deleteColumn,
    moveColumn,
    renameKey,
    renameOption,
    deleteRows,
    duplicateRows,
    insertRow,
    moveRow,
    rowMenu,
    held,
    prepare,
    /** A structure change a card's 再试一次 sends again (its bar shown, other changes held meanwhile); false: none of these. */
    resend(op) {
      if (!STRUCTURE.has(op.kind)) return false;
      send(op);
      return true;
    },
    /** Whether a rewrite of this page's (or its undoing, its redoing) is on its way. */
    busy: () => Boolean(going),
    /** The writer's step of 撤销 or 重做 taken (`on`) or answered: one that rewrites the file shown and held as a change is. */
    stepped(task, on) {
      if (on) {
        if (task.type !== "rewrite") return;
        going = { what: task.what, percent: null, way: task.way, task };
      } else if (going?.task === task) going = null;
      else return;
      drawBar();
    },
    /** The stream's "writing <json>": how far a rewrite has gone. */
    writing(json) {
      if (!going) return;
      let now;
      try {
        now = JSON.parse(json);
      } catch {
        return;
      }
      if (!(now.total > 0)) return;
      going.percent = Math.min(100, Math.floor((now.done / now.total) * 100));
      drawBar();
    },
    /** A refusal of a structure change (index.mjs onRefused): another option's name, asked (true: said here). */
    refused(answer, task) {
      const op = task?.op;
      if (!op || !STRUCTURE.has(op.kind)) return false;
      if (answer.reason === "merge" && op.kind === "option-rename" && !asking) {
        const column = ctx.allColumns().find((each) => (csv ? Number(each.key) === op.at : each.key === op.key));
        const prop = column && ctx.propOf(column);
        // (Merged as it was asked: the place and the file the reader named then.)
        const { request, ...asked } = op;
        if (prop) askMerge(prop, op.from, op.to, () => send({ ...asked, merge: true }));
        return true;
      }
      // The file changed outside since the table was read (its header, its dialect): said as the whole file's, not a row's.
      if (answer.reason === "changed") {
        ctx.notice(t("这个文件在外部改过了，这一处没有改写；表格已按文件现在的样子显示，可以再做一次"), "error");
        return true;
      }
      return false;
    },
  };
}
