import { PASTE_CELLS_MOST, parseTsv, tableOf } from "../../../shared/grid/clipboard.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { isTypeCatch } from "../../../shared/type-catch.mjs";
import { alikeOf, cellAt, countSaid, encodingSaid, isCells } from "./model.mjs";
import { el } from "./tree.mjs";
import { editWords } from "../../../shared/json-tree.mjs";

// A block pasted on the data viewer's grid (MF-14; docs/folders.md "Pasting a block"; the
// user's decision: one paste is one step of 撤销 and 重做; written whole or not at
// all, the cells that cannot be written marked; 10,000 cells, 4 MiB at most). Ctrl+V with cells selected and no field
// open: the clipboard's table (text/html: what Excel, Sheets, Numbers and LibreOffice put besides their text), else its text
// read as TSV (Gallery's own, a text editor's), its top left at the selection's (one value over a range of several fills
// it: U8 of the table plan). The table's own changes of a range (Delete, a cut, Ctrl+D: the table core's controller, through
// index.mjs's host) are written so too (`write(cells)`).
//   - One cell: written as if typed there (writeCell: a CSV's cell, a JSONL's value), one step.
//   - More, on a CSV: each row of the block names the row of the file it lands on as an edit names one (its number, its
//     bytes' hash, the rows beside it, the version; sorted or filtered, the row that shows there, never a place), each cell
//     the words it had; one request (POST /__gallery/folder/data-paste, folder-data.mjs paste) the server checks whole before
//     it writes any of it. A block past the last row puts rows after it (the file's order shown alone: sorted, filtered or
//     searched it is refused, as is a block past the last column, or one past the last row before the file is read whole).
//   - More, on a JSONL (T4 U7): each value by its top-level key, as one write of the line's would write it (a string stays
//     a string, a number takes what reads as one; a key the line has not: put in after its last), one step; no rows put in
//     after the last (粘贴的内容不能超出最后一行).
// Refused for cells (the encoding cannot spell them, changed outside, a row whose quotes break RFC 4180), each such cell
// is marked (the error's fill, flat) and one line says how many and why; the marks go at the next paste or Esc. A paste that
// copies the file (its rows longer or shorter: a 1 GB file's whole) shows how far it has gone (the stream's "writing"). So does
// any other write of the page that copies the file (a cell made longer, a row put in or taken out, 撤销; MF-15): once it has
// gone on for SLOW_MS, never for a quick one (the pill would only flash). The clipboard's text and table are read by a
// table's core (src/shared/grid/clipboard.mjs parseTsv, tableOf).

const STYLE = `
  .dv-row > .dv-cell[data-paste-bad], .dv-row:hover > .dv-cell[data-paste-bad] { background-color: var(--dv-bad-fill); color: var(--dv-bad); }
  .dv-paste-status { font-variant-numeric: tabular-nums; }
`;
const CELLS_MOST = PASTE_CELLS_MOST;
const BYTES_MOST = 4 * 1024 * 1024;
const WINDOW = 400; // rows a window of the server's gives at most (folder-data.mjs WINDOW_MOST)
const SLOW_MS = 300; // a write that is no paste shows how far it has gone after this long
const utf8 = new TextEncoder();
// How many cells a block holds.
const cellsIn = (block) => {
  let cells = 0;
  for (const words of block) cells += words.length;
  return cells;
};

// A cell's reason as a paste's line says it (folder-data.mjs's).
const reasonSaid = (reason, encoding) => ({
  encoding: t("文件的编码是 {0}，写不了其中的字", encodingSaid(encoding)),
  quote: t("文件不用引号，格子里不能有分隔符或换行"),
  changed: t("在外部改过了"),
  quoted: t("所在行的引号不合 CSV 的规矩"),
  bytes: t("所在行有读不出来的字节"),
  large: t("所在行超过 1 MB（或粘贴后会超过）"),
  "empty-end": t("文件只有一列、末尾没有换行，又不用引号，最后一行清空后就不算一行了"),
  object: t("所在行不是一个对象"),
  value: t("格子里是对象或数组，只能在详情里改"),
  "duplicate-key": t("所在行里这个键出现了不止一次"),
  bad: t("所在行不是合规的 JSON"),
})[reason] ?? t("写不进文件");

/**
 * The paste of a data viewer (index.mjs gives what it reads and writes through): `ctx` { format, scroll, stage, body,
 * state, active(), columns(), cursor() (where a block lands: the selection's top left), area?() (the selection: a value alone
 * fills it), held?() (a rewrite of the file on its way: said, nothing pasted), count() (rows that show), rowAt(place) (as read, or null: not read yet), view() (the
 * view's key asked for), shownKey() (the key of the view drawn), waiting() (a field waiting for its row: MF-13's),
 * waitPaste(words) (one cell pasted on a row not read yet: waits as such a field does), withPending(row) (the page's edits on
 * their way drawn over it), base, slug, hashOfRow(n), openedOn(row), writable(row), writeCell(ctx, row, column, words),
 * writer, carried(n, h), carriedVersion(v), sameVersion(a, b), ownHashes, ownVersions, pages() (the pages kept), redraw(),
 * notice({ text, tone }), finishEditing() }.
 * Returns { copied(text) (what Gallery's Ctrl+C put on the clipboard: pasted back, one cell), write(cells, named) (cells
 * [{ r, c, text }] of the table's: written as a block from their top left, those not among them left as they are; `named` {
 * rows, columns, gen }: a cut's, its rows and columns as copied, written to those records wherever they stand now, none once
 * the file is read anew; false: refused at once, said), rowsFor(seen, first, last) (a copy's rows: rowsAt's), prepare(op)
 * (a paste's op as it goes), answered(answer, task) (a batch's answer: its rows drawn; true: the rows kept are stale, to be
 * asked for again), refused(answer, task) (true: said), writing(json) (the stream's), settled() (the writer has nothing left to send), clear() }.
 */
export function createPaste(ctx) {
  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.append(style);
  let copiedText = null;
  let marks = new Map(); // row number -> Set of columns marked
  let pill = null;
  let pillTimer = 0;
  let inFlight = 0;
  let copying = 0; // when the first word of a write that is no paste came (performance.now()), 0: none going
  let lastDone = -1; // the bytes its last word said it had written
  const knownAt = new Map(); // a paste's request -> the version the page knew as it went (answered(): another write since)

  let told = 0; // how many things were said (a write refused at once: write() returns false)
  const say = (text, tone = "error") => {
    told++;
    ctx.notice({ text, tone });
  };

  // ---------- the marks ----------
  function drawMarks() {
    for (const node of ctx.stage.querySelectorAll(".dv-cell[data-paste-bad]")) node.removeAttribute("data-paste-bad");
    if (!marks.size) return;
    for (const rowNode of ctx.stage.querySelectorAll(".dv-row[data-place]")) {
      const row = ctx.rowAt(Number(rowNode.dataset.place));
      const cols = row ? marks.get(row.n) : null;
      if (!cols) continue;
      for (const cell of rowNode.querySelectorAll(":scope > .dv-cell[data-col]")) {
        const column = ctx.columns()[Number(cell.dataset.col)];
        if (column && cols.has(column.key)) cell.setAttribute("data-paste-bad", "");
      }
    }
  }
  // Rows drawn again (scrolled, answered): the marks put on them again.
  let marking = false;
  new MutationObserver(() => {
    if (!marks.size || marking) return;
    marking = true;
    requestAnimationFrame(() => {
      marking = false;
      drawMarks();
    });
  }).observe(ctx.stage, { childList: true, subtree: true });
  function clear() {
    if (!marks.size) return;
    marks = new Map();
    drawMarks();
  }
  ctx.scroll.addEventListener("keydown", (event) => {
    if (event.key === "Escape") clear();
  });

  // ---------- how far it has gone ----------
  function showPill(text) {
    if (!pill) {
      pill = el("div", "dv-status dv-paste-status on");
      pill.setAttribute("role", "status");
      ctx.body.append(pill);
    }
    pill.replaceChildren(el("span", "dv-spin"), document.createTextNode(text));
  }
  function hidePill() {
    clearTimeout(pillTimer);
    pill?.remove();
    pill = null;
  }

  // ---------- the paste ----------
  ctx.scroll.addEventListener("paste", (event) => {
    if (event.target.closest?.("input, textarea, [contenteditable]") && !isTypeCatch(event.target)) return; // the table's own field: the table's
    if (ctx.state.mode !== "grid") return;
    // The table's: never the table core's own paste as well (its controller hears the same event, index.mjs's host).
    event.stopImmediatePropagation();
    event.preventDefault();
    const cursor = ctx.cursor();
    if (!cursor) return;
    if (ctx.held?.()) return;
    const data = event.clipboardData;
    const text = data?.getData("text/plain") ?? "";
    // What Gallery's own Ctrl+C copied (a cell's words, its line breaks and tabs in them): that one cell. Else the table
    // the clipboard's text/html holds (Excel's, Sheets': its cells' bounds told by the table), else its text as TSV.
    const own = copiedText !== null && text === copiedText;
    const html = !own && Boolean(data?.types?.includes("text/html"));
    if (!html && text === "" && !data?.types?.includes("text/plain")) return;
    clear();
    try {
      if (own) return void run(cursor, [[text]]);
      // Its text read first (a million cells in less than 100 ms): past CELLS_MOST said at once, its html never read (a
      // table's markup is parsed whole before its cells can be counted: seconds for a sheet's 100,000 rows; the review of
      // MF-14's fixes, its #10).
      const plain = parseTsv(text);
      const counted = cellsIn(plain);
      if (counted > CELLS_MOST) return void say(t("一次最多粘贴 {0} 格，这次有 {1} 格，没有粘贴", countSaid(CELLS_MOST), countSaid(counted)));
      const table = html ? tableOf(data.getData("text/html")) : null;
      run(cursor, table ?? plain);
    } catch (error) {
      console.error(error);
      say(t("没法粘贴这些内容"));
    }
  });
  // A block pasted at the cursor; anything thrown on the way said (never a paste that does nothing without a word: the
  // review of MF-14's fixes, its #11).
  function run(cursor, block, opts) {
    pasteBlock(cursor, block, opts).catch((error) => {
      console.error(error);
      say(t("没法粘贴这些内容"));
    });
  }

  async function pasteBlock(cursor, block, { fill = true, named = null } = {}) {
    // The cells it lands on told by the cursor's place and column number (the data's, never the cells drawn: a wide table
    // draws only the columns in view, MF-13), their words read from the rows, those not read yet asked for first. A cut's
    // (`named`): its rows and columns as they were copied (U8's review: the view changed meanwhile, those records still).
    const columns = named?.columns ?? ctx.columns();
    if (named && ctx.state.gen !== named.gen) return say(t("文件刚刚被重新读取，剪切的格子没有清空"));
    const left = cursor.col;
    // A field waiting for its row (MF-13's wait: the keys typed kept for it): left as it is, the paste not taken.
    if (ctx.waiting()) return say(t("这一格还在等它那一行读进来，等它显示出来再粘贴；这次没有粘贴"), "info");
    // One value over a range of several cells: every one of them (a spreadsheet's paste).
    const area = fill ? ctx.area?.() ?? null : null;
    if (block.length === 1 && block[0].length === 1 && area && (area.bottom > area.top || area.right > area.left)) {
      const tall = area.bottom - area.top + 1;
      const wide = area.right - area.left + 1;
      if (tall * wide > CELLS_MOST) return say(t("一次最多粘贴 {0} 格，这次有 {1} 格，没有粘贴", countSaid(CELLS_MOST), countSaid(tall * wide)));
      block = Array.from({ length: tall }, () => Array(wide).fill(block[0][0]));
    }
    if (block.length === 1 && block[0].length === 1) {
      // One cell: as if typed there. Its row not read yet (a gray bar): it waits as a field does (MF-13's: 等待中, given up
      // after WAIT_MOST or once the cursor leaves the cell, its words kept on a card), written once its row comes, the keys
      // pressed meanwhile (an edit, a Ctrl+Z) after it (the review of MF-14's fixes, its #8, #9).
      const column = columns[left];
      if (!column) return;
      // (A formula column of Gallery's own: never written, formula-column.mjs.)
      if (column.own !== undefined) return say(t("公式列的格子不能改；改公式在这一列的菜单里"), "info");
      const row = named ? named.rows.get(cursor.place) : ctx.rowAt(cursor.place);
      if (!row) return named ? undefined : ctx.waitPaste(block[0][0]);
      if (isCells(row, ctx.format) && ctx.writable(row)) ctx.writeCell(ctx.openedOn(row), row, column, block[0][0]);
      return;
    }
    const csv = ctx.format === "csv";
    let wide = 0;
    for (const words of block) if (words.length > wide) wide = words.length;
    const cells = cellsIn(block);
    if (left + wide > columns.length) return say(t("粘贴的内容有 {0} 列，从这一格往右只有 {1} 列，没有粘贴", countSaid(wide), countSaid(columns.length - left)));
    if (cells > CELLS_MOST) return say(t("一次最多粘贴 {0} 格，这次有 {1} 格，没有粘贴", countSaid(CELLS_MOST), countSaid(cells)));
    if (block.reduce((sum, words) => sum + words.reduce((all, each) => all + utf8.encode(each).length, 0), 0) > BYTES_MOST) return say(t("一次粘贴的内容最多 4 MB，这次超过了，没有粘贴"));
    const count = named ? cursor.place + block.length : ctx.count();
    const past = Math.max(0, cursor.place + block.length - count);
    if (past && !csv) return say(t("JSONL 文件粘贴的内容不能超出最后一行，没有粘贴"));
    if (past) {
      if (ctx.active()) return say(t("排序、筛选或搜索时，粘贴的内容不能超出最后一行，没有粘贴；清除后再粘贴就会在末尾新增行"));
      if (!ctx.state.done) return say(t("文件还没读完，读完以后才能在最后一行之后新增行，没有粘贴"));
    }
    // A sorted or filtered view still being made: the rows drawn are the last view's (the review of MF-14's fixes, its #6).
    if (!named && ctx.active() && ctx.shownKey() !== ctx.view()) return say(t("视图还在更新，等它显示出来再粘贴；这次没有粘贴"), "info");
    // Its cells on formula columns of Gallery's own skipped (made() writes none: their words are worked out), how many said;
    // on those alone, nothing pasted (said why).
    let skipped = 0;
    let kept = 0;
    for (const words of block) words.forEach((each, at) => {
      if (each === null || each === undefined) return;
      if (columns[left + at]?.own !== undefined) skipped++;
      else kept++;
    });
    if (skipped && !kept) return say(t("公式列的格子不能改；改公式在这一列的菜单里"), "info");
    if (skipped) ctx.notice({ text: t("跳过了公式列的 {0} 格，其余的照常粘贴", countSaid(skipped)), tone: "info" }); // (no refusal: write() goes on)
    ctx.finishEditing();
    // What the reader sees as it is pasted: the rows drawn at the places it lands on (stale ones too: what shows), the
    // file's generation, the view. Its place in the writes' queue taken now (the review of MF-14's fixes, its #9): the edits
    // before it written and answered first, the edits, 撤销 and 重做 after it waiting behind it; its rows read and its op
    // made when its turn comes (made()).
    const first = cursor.place;
    const last = Math.min(count, cursor.place + block.length) - 1;
    const snap = { gen: named?.gen ?? ctx.state.gen, view: named ? null : ctx.view(), version: ctx.state.version, active: ctx.active(), seen: new Map() };
    for (let place = first; place <= last; place++) {
      const row = named ? named.rows.get(place) : ctx.rowAt(place);
      if (row) snap.seen.set(place, row);
    }
    inFlight++;
    clearTimeout(pillTimer);
    pillTimer = setTimeout(() => {
      if (inFlight) showPill(t("正在粘贴 {0} 格…", countSaid(cells)));
    }, 300);
    ctx.writer.later(() => made(snap, { block, first, last, left, columns, count, past }), { then: () => {
      inFlight = Math.max(0, inFlight - 1);
      if (!inFlight) hidePill();
    } });
  }

  // A paste's op, made at its turn (the edits before it answered): each row of the block with the cells of words other
  // than the row's own (the same words: nothing to write, no conflict). Null: nothing to write, or refused (said).
  async function made(snap, { block, first, last, left, columns, count, past }) {
    if (ctx.state.gen !== snap.gen) return void say(snap.view === null ? t("文件刚刚被重新读取，剪切的格子没有清空") : t("文件刚刚被重新读取，没有粘贴，请再粘贴一次"));
    // (A cut's rows named by their records: the view as it may be now.)
    if (snap.view !== null && ctx.view() !== snap.view) return void say(t("排序、筛选或搜索在粘贴前变了，没有粘贴，请再粘贴一次"));
    const rows = await rowsAt(snap, first, last);
    if (!rows) return null;
    const op = { kind: "paste", gen: snap.gen, rows: [], append: null };
    const local = [];
    // The rows beside each (its `prev`, `next`): those drawn and those read, by number ("" not known: a sorted view's).
    const hashes = new Map();
    const held = [];
    for (const kept of ctx.pages().values()) for (const row of kept.rows) if (row?.h) {
      hashes.set(row.n, row.h);
      held.push(row);
    }
    for (const row of rows.values()) if (row?.h) {
      hashes.set(row.n, row.h);
      held.push(row);
    }
    const hashOf = (n) => (n === 0 ? ctx.hashOfRow(0) : hashes.get(n) ?? "");
    // The rows near each of its bytes the page holds, its cells as seen (folder-data.mjs judge: the review's #3).
    const csv = ctx.format === "csv";
    const format = csv ? "csv" : "jsonl";
    const alike = alikeOf(held, ctx.sameVersion, format);
    for (let place = first; place <= last; place++) {
      const row = rows.get(place);
      const words = block[place - first];
      if (!row) return void say(t("没读到这些行，没有粘贴，请再粘贴一次"));
      const list = [];
      words.forEach((each, at) => {
        if (each === null || each === undefined) return; // no cell of the change there (a range's gap): left as it is
        const column = columns[left + at];
        if (column.own !== undefined) return; // (a formula column's words skipped: formula-column.mjs)
        const value = cellAt(row, column, format);
        if (csv) {
          if (value.missing ? each === "" : each === value.text) return;
          list.push({ col: column.key, words: each, seen: value.missing ? null : value.text });
          return;
        }
        // A JSONL's value as its edit says one (editWords: a string's words, a number's spelling as written).
        const seen = value.missing ? null : value.node[0] === "o" || value.node[0] === "a" ? undefined : editWords(value.node);
        if (value.missing ? each === "" : each === seen) return;
        if (value.dup) local.push({ n: row.n, col: column.key, reason: "duplicate-key" });
        else if (seen === undefined) local.push({ n: row.n, col: column.key, reason: "value" });
        list.push({ col: column.key, key: column.key, words: each, seen: seen ?? null });
      });
      if (!list.length) continue;
      if (!row.h || !isCells(row, format)) local.push(...list.map(({ col }) => ({ n: row.n, col, reason: "large" })));
      else if (!csv && row.tree?.[0] !== "o") local.push(...list.map(({ col }) => ({ n: row.n, col, reason: "object" })));
      else if (row.odd) local.push(...list.map(({ col }) => ({ n: row.n, col, reason: "quoted" })));
      op.rows.push({ n: row.n, h: row.h ?? "", prev: hashOf(row.n - 1), next: hashOf(row.n + 1), version: row.v ?? snap.version, ...alike(row), cells: list });
    }
    if (local.length) return void markCells(local);
    if (past) {
      const end = rows.get(count - 1) ?? null;
      // Rows put after a last row whose quotes break RFC 4180 or never close would be read into it (the server refuses
      // them too: last-quoted).
      if (end?.odd) return void lastQuoted(end.n);
      // (The words for a formula column of Gallery's own left out: the file's columns stand next to one another past it.)
      const kept = (words) => words.filter((_, at) => columns[left + at]?.own === undefined);
      const first = columns.slice(left, left + Math.max(...block.map((words) => words.length))).find((column) => column.own === undefined);
      if (first) op.append = { after: end ? { n: end.n, h: end.h ?? "" } : null, col: first.key, rows: block.slice(block.length - past).map(kept) };
    }
    if (!op.rows.length && !op.append) return null;
    return { op, prepare, where: { n: rows.get(first).n, col: left } };
  }

  // The rows the block lands on as one reading of what shows (the review of MF-14's fixes, its #6): those the reader saw
  // at Ctrl+V, the rest drawn since or asked for now (a copy's, `snap.copy`: those the reader saw at Ctrl+C, the rest asked
  // for in that view, never one drawn since in another: U8's review; said as a copy's). All of one version (in the file's
  // order this page's own writes since carried on: they move no row; sorted or filtered the very same, a write in place may
  // move a row there): taken.
  // Else (another write since: rows of two orders, the drawn ones the old) every row asked for again, of one version, and
  // each the reader saw still the same record at its place (its bytes as this page's own writes left them): those; else
  // refused, said. Map(place -> row, its `v` the version it was read at), or null.
  async function rowsAt(snap, first, last) {
    const reread = () => say(snap.copy ? t("文件刚刚被重新读取，没有复制，请再复制一次") : t("文件刚刚被重新读取，没有粘贴，请再粘贴一次"));
    const rows = new Map(snap.seen);
    const missing = [];
    for (let place = first; place <= last; place++) {
      if (rows.has(place)) continue;
      const row = snap.copy ? null : ctx.rowAt(place);
      if (row) rows.set(place, row);
      else missing.push(place);
    }
    if (missing.length) {
      const read = await readRows(missing, snap.view);
      if (!read || ctx.state.gen !== snap.gen) return void reread();
      for (const [place, row] of read) rows.set(place, row);
    }
    if (rows.size === snap.seen.size) return rows; // what the reader saw, each named by its record
    const versionOf = (row) => (snap.active ? row.v ?? snap.version : ctx.carriedVersion(row.v ?? snap.version));
    const one = (list) => new Set([...list].map(versionOf)).size <= 1;
    if (one(rows.values())) return rows;
    const places = [];
    for (let place = first; place <= last; place++) places.push(place);
    const fresh = await readRows(places, snap.view);
    if (!fresh || ctx.state.gen !== snap.gen) return void reread();
    const moved = () => say(snap.copy ? t("要复制的这些行刚刚变了（排好的顺序或文件里的内容），没有复制，请再复制一次") : t("要粘贴到的这些行刚刚变了（排好的顺序或文件里的内容），没有粘贴，请再粘贴一次"));
    if (!one(fresh.values())) return void moved();
    for (const [place, row] of snap.seen) {
      const now = fresh.get(place);
      if (!now || now.n !== row.n || now.h !== ctx.carried(row.n, row.h)) return void moved();
    }
    return fresh;
  }

  // Rows at places `places` (in order) of view `view`, asked for a window at a time: Map(place -> row, its `v` the version
  // it was read at), or null (not read, the file read anew meanwhile).
  async function readRows(places, view) {
    const found = new Map();
    for (let at = 0; at < places.length;) {
      const from = places[at];
      let to = from;
      while (at < places.length && places[at] - from < WINDOW) to = places[at++];
      const params = new URLSearchParams({ doc: ctx.slug, from: String(from), count: String(to - from + 1) });
      if (view !== JSON.stringify({ sort: null, filters: [], search: "" })) params.set("view", view);
      try {
        const answer = await (await fetch(`${ctx.base}/__gallery/folder/rows?${params}`, { cache: "no-store" })).json();
        if (!answer?.ok || answer.gen !== ctx.state.gen) return null;
        answer.rows.forEach((row, index) => found.set(from + index, { ...row, v: answer.version }));
      } catch {
        return null;
      }
    }
    return found;
  }

  // A paste's op as it goes, its turn come: each row's hashes and version carried on through this page's writes since.
  function prepare(op) {
    const { carried, carriedVersion } = ctx;
    if (typeof op.request === "string") knownAt.set(op.request, ctx.state.version);
    return {
      ...op,
      rows: op.rows.map((row) => ({ ...row, h: carried(row.n, row.h), prev: carried(row.n - 1, row.prev), next: carried(row.n + 1, row.next), version: carriedVersion(row.version) })),
      append: op.append && { ...op.append, after: op.append.after && { ...op.append.after, h: carried(op.append.after.n, op.append.after.h) } },
    };
  }

  // Rows after the last refused for the last row's quotes (row number `n`; none: the header's): its cells marked, said why.
  function lastQuoted(n) {
    marks = new Map();
    if (Number.isInteger(n) && n > 0) marks.set(n, new Set(ctx.columns().map(({ key }) => key)));
    drawMarks();
    say(n > 0 ? t("第 {0} 行（最后一行）的引号没有配对或不合 CSV 的规矩，在它后面新增的行会被读进这一行，所以没有粘贴", countSaid(n)) : t("表头的引号没有配对或不合 CSV 的规矩，在它后面新增的行会被读进表头，所以没有粘贴"));
  }
  // Cells that cannot be written: marked, said in one line (how many, why).
  function markCells(cells) {
    marks = new Map();
    for (const { n, col } of cells) {
      if (!marks.has(n)) marks.set(n, new Set());
      marks.get(n).add(col);
    }
    drawMarks();
    const why = [...new Set(cells.map(({ reason }) => reason))].map((reason) => reasonSaid(reason, ctx.state.dialect?.encoding)).join("；");
    say(t("有 {0} 格写不进文件，已标出：{1}。这次粘贴什么都没有写入", countSaid(cells.length), why));
  }

  return {
    copied(text) {
      copiedText = text;
    },
    /** Rows at places `places` (in order) of what shows now, read from the server: Map(place -> row), or null. */
    read: (places) => readRows(places, ctx.view()),
    /**
     * A copy's rows (grid-control.mjs: some not read yet), places first..last of what shows now: those of `seen` (read as
     * the reader pressed Ctrl+C) as they are, the rest read in this view, all of one reading (rowsAt). A promise of
     * Map(place -> row), or of null (the file read anew, the rows changed meanwhile: said).
     */
    rowsFor(seen, first, last) {
      return rowsAt({ gen: ctx.state.gen, view: ctx.view(), version: ctx.state.version, active: ctx.active(), seen, copy: true }, first, last);
    },
    write(cells, named = null) {
      if (!cells.length || ctx.held?.()) return false;
      let top = Infinity;
      let left = Infinity;
      let bottom = -1;
      let right = -1;
      for (const { r, c } of cells) {
        top = Math.min(top, r);
        left = Math.min(left, c);
        bottom = Math.max(bottom, r);
        right = Math.max(right, c);
      }
      const block = Array.from({ length: bottom - top + 1 }, () => Array(right - left + 1).fill(null));
      for (const { r, c, text } of cells) block[r - top][c - left] = String(text ?? "");
      clear();
      const before = told;
      run({ place: top, col: left }, block, { fill: false, named });
      return told === before; // (a refusal said at once: pasteBlock's checks run before it waits for anything)
    },
    prepare,
    /**
     * A batch's answer (a paste, its undoing, its redoing): each row it wrote drawn as it reads now, in one pass. Returns
     * whether the rows the page holds are stale (a row of the paste found at another number than the page sent it as, or
     * the file written by another since the page knew it): none drawn then, the caller asks for them all again.
     */
    answered(answer, task) {
      hidePill();
      clear();
      const sent = task.sent?.kind === "paste" ? task.sent : null;
      let stale = false;
      if (sent) {
        // What this page's paste left, by the row each answer's row was asked as (`asked`, the number the page sent): the
        // record the page named by its number and bytes then, and by its number now (the review of MF-14's fixes, its #0,
        // #5: keyed by the numbers the rows have now, a row found moved carried another record's bytes on).
        const asked = new Map(sent.rows.map((row) => [row.n, row]));
        for (const row of answer.rows) {
          const was = Number.isInteger(row.asked) ? asked.get(row.asked) : null;
          if (!was?.h || !row.h) continue;
          ctx.ownHashes.set(`${row.asked}|${was.h}`, row.h);
          if (row.n !== row.asked) {
            ctx.ownHashes.set(`${row.n}|${was.h}`, row.h);
            stale = true;
          }
        }
        const known = knownAt.get(sent.request);
        knownAt.delete(sent.request);
        if (answer.was && known && !ctx.sameVersion(known, answer.was)) stale = true;
      }
      // The version it left, carried on from the one before (its rows in place: none put after the last or taken away).
      if (!answer.put && !answer.taken && answer.was && answer.version && answer.was !== answer.version) ctx.ownVersions.set(answer.was, answer.version);
      if (!stale) {
        // Each with the page's edits still on their way over it (MF-13's pending: typed after the paste, drawn at once).
        const now = new Map(answer.rows.map((row) => [row.n, { ...row, v: answer.version }]));
        for (const kept of ctx.pages().values()) kept.rows.forEach((row, at) => {
          if (row && now.has(row.n)) kept.rows[at] = ctx.withPending(now.get(row.n));
        });
      }
      ctx.redraw();
      return stale;
    },
    /** A paste refused: said here (true), or left to the page's own cards (false: a write that did not get through). */
    refused(answer, task) {
      hidePill();
      inFlight = 0;
      if (task?.sent?.request) knownAt.delete(task.sent.request);
      switch (answer.reason) {
        case "cells": markCells((answer.cells ?? []).map((cell) => ({ ...cell, col: cell.col ?? cell.key }))); return true;
        case "many": say(t("一次最多粘贴 {0} 格，这次有 {1} 格，没有粘贴", countSaid(CELLS_MOST), countSaid(answer.count ?? 0))); return true;
        case "much": say(t("一次粘贴的内容最多 4 MB，这次超过了，没有粘贴")); return true;
        case "rows": say(t("粘贴涉及的行太大（超过 32 MB），没法作为一步撤销，没有粘贴")); return true;
        case "end": say(t("文件末尾在外部改过了（加了或删了行），没有粘贴，请再粘贴一次")); return true;
        case "last-quoted": lastQuoted(answer.n); return true;
        case "tail": say(t("新增的行写进去以后读出来的行数不对（文件里有没配对的引号），已经撤回，文件没有改变")); return true;
        case "tail-left": say(t("新增的行写进去以后读出来的行数不对，撤回时文件又被别的程序改了，没能撤回；请打开文件看一下末尾")); return true;
        case "changed": say(t("文件在外部改过了，没有粘贴，请再粘贴一次")); return true;
        case "body": say(t("没法粘贴这些内容")); return true;
        default: return false;
      }
    },
    /** The stream's "writing <json>": how far a write that copies the file has gone. */
    writing(json) {
      if (!inFlight && !ctx.writer.saving) return;
      let said;
      try {
        said = JSON.parse(json);
      } catch {
        return;
      }
      if (said.gen !== ctx.state.gen || !(said.total > 0)) return;
      const percent = Math.min(100, Math.floor((said.done / said.total) * 100));
      if (inFlight) {
        clearTimeout(pillTimer);
        return void showPill(t("正在写入文件… {0}%", percent));
      }
      // Another write (a cell, a row, 撤销): its first word starts the count; a word of fewer bytes than the last is another write's.
      const now = performance.now();
      if (!copying || said.done < lastDone) copying = now;
      lastDone = said.done;
      if (said.done >= said.total) return void hidePill(); // its last word: the answer comes next
      if (now - copying >= SLOW_MS) showPill(t("正在写入文件… {0}%", percent));
    },
    /** The writer has nothing left to send: a pill of a write that is no paste goes (a paste's goes with its answer). */
    settled() {
      copying = 0;
      lastDone = -1;
      if (!inFlight) hidePill();
    },
    clear,
  };
}
