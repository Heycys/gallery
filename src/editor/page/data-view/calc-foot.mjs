// A data file's calculation row (docs/folders.md "The calculation row"): pinned at the table's bottom (at the view's bottom
// over the rows, or right under the last row of a short table), a cell under each column, what its column's cells of the
// rows that show work out (计数, 求和, 平均值, 最早… the table core's kinds for its kind: query.mjs calcKinds) or a gray 计算;
// pressed, its menu (calc-row.mjs calcMenu). The numbers are the server's (POST data-calc: a read of the file of its own,
// a chunk at a time, src/server/folder-calc.mjs), asked for as the table opens, as its sort, filters or search change, as
// a column's choice changes, and as the file is written (Gallery's or another program's): shown gray while the read goes
// on (计算中…, how far), or while one counted out waits for the file to be read again; a file past what is read by itself
// (`needs`) asks for a press. What each column works out is table.json's (view.calc), shown in every tab.
import { calcMenu, calcOn, calcWords } from "../../../shared/grid/calc-row.mjs";
import { closeAt } from "../../../shared/grid/menu.mjs";
import { defaultNum, formatNumber, friendlyDate } from "../../../shared/grid/types.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { countSaid } from "./model.mjs";
import { el } from "./tree.mjs";

const COUNTS = new Set(["count", "filled", "empty", "unique"]);
const NUMBERS = new Set(["sum", "avg", "min", "max", "range"]);
const DAYS = new Set(["earliest", "latest"]);
const ASK_QUIET = 120; // ms a change waits for the next before the server is asked

// Decimal words `words` (1234.5) with `places` digits past the point at least (1234.50).
const withPlaces = (words, places) => {
  if (!places) return words;
  const [whole, part = ""] = words.split(".");
  return part.length >= places ? words : `${whole}.${part.padEnd(places, "0")}`;
};
/**
 * What one result of the server's says in its cell (its kind's word apart): a count, a share, a number, a day. A sum and a
 * range with as many digits past the point as the column's numbers are written with (`places`: 12.50 and 3.00 sum to 15.50),
 * where its number format leaves them to the file (none, or decimals "auto").
 */
export function resultSaid(result, prop) {
  const { kind, value } = result;
  if (value === null || value === undefined) return "—";
  if (COUNTS.has(kind)) return result.over ? t("超过 {0}", countSaid(value)) : countSaid(value);
  if (kind === "pctFilled") return `${Math.round(Number(value) * 1000) / 10}%`;
  if (NUMBERS.has(kind)) {
    const format = prop?.numberFormat;
    const places = (kind === "sum" || kind === "range") && Number.isInteger(result.places) ? result.places : 0;
    if (format && typeof value === "number" && Number.isFinite(value)) {
      const own = { ...defaultNum(), ...format };
      const plain = own.format === "number" || own.format === "comma";
      const decimals = plain && (own.decimals === null || own.decimals === undefined) && places ? places : own.decimals;
      return formatNumber(value, { ...own, decimals }, kind === "avg" ? 2 : 0);
    }
    if (kind === "min" || kind === "max") return result.words || String(value);
    if (result.exact && kind !== "avg") return withPlaces(result.exact, places);
    return typeof value === "number" ? String(Math.round(value * 100) / 100) : String(value);
  }
  if (DAYS.has(kind)) return friendlyDate(String(value));
  return String(value);
}

/**
 * The row of the page whose `ctx` gives: host (grid-host.mjs's: its layer), stage (where it stands), base, slug, token,
 * table() (table.json as shown: its view's calc and showCalc), setCalc(id, kind) (a column's choice, written), spec() (the
 * rows' sort, filters, search), cols() (the columns laid out), propOf(column), placeCell(node, at), drawnColumns() (the
 * places drawn: the frozen ones, the band's), numWidth(). Returns { shown() (whether the row is there), place(top), draw()
 * (its cells as the columns lie now: a new one filled, one there only placed), redrawCells() (each one's words as the
 * choices and answers are now), ask() (the server asked again: a change of the rows), remove(), clear() (its cells gone:
 * the columns laid out anew) }.
 */
export function createCalcFoot(ctx) {
  const row = el("div", "dv-calc-row");
  row.setAttribute("role", "row");
  row.setAttribute("aria-label", t("计算行"));
  const num = el("div", "dv-num");
  row.append(num);
  const cells = new Map(); // a column's place -> its cell
  let results = {};
  let pending = false;
  let needs = null;
  let scanned = 1;
  let timer = 0;
  let asked = 0; // the requests sent (an answer of an older one is dropped)
  let again = 0;

  const calcOf = () => ctx.table()?.view?.calc ?? {};
  const shown = () => ctx.table()?.view?.showCalc !== false;
  const wanted = () => {
    const calc = calcOf();
    const out = {};
    for (const column of ctx.cols()) {
      const prop = ctx.propOf(column);
      if (calcOn(calc[prop.id]) && !prop.id.startsWith("~")) out[prop.id] = calc[prop.id];
    }
    return out;
  };

  function cellOf(column, at) {
    const prop = ctx.propOf(column);
    const cell = el("div", "dv-calc-cell dv-core");
    cell.dataset.col = String(column.key);
    cell.dataset.at = String(at);
    cell.setAttribute("role", "gridcell");
    ctx.placeCell(cell, at);
    const align = prop.type === "number" || prop.type === "date" || prop.type === "formula" ? prop.align ?? "center" : prop.align ?? "right";
    if (align !== "right") cell.classList.add(`al-${align}`);
    fill(cell, prop);
    cell.addEventListener("mousedown", (event) => event.preventDefault());
    cell.addEventListener("click", () => {
      if (cell.getAttribute("aria-expanded") === "true") return void closeAt(cell); // its menu open: a second press closes it
      const kindOf = () => calcOf()[prop.id] ?? "none";
      if (needs && calcOn(kindOf()) && (needs === "large" || needs === "rows" || needs === "stale")) return void ask({ go: true });
      cell.setAttribute("aria-expanded", "true");
      const column = { ...prop, type: prop.type === "value" ? "text" : prop.type };
      calcMenu(ctx.host.layer, cell, column, kindOf, (kind) => ctx.setCalc(prop, kind === "none" ? null : kind));
      const watch = new MutationObserver(() => {
        if (!document.querySelector(".dv-layer .popover")) {
          cell.removeAttribute("aria-expanded");
          watch.disconnect();
        }
      });
      watch.observe(ctx.host.layer, { childList: true, subtree: true });
    });
    return cell;
  }
  function fill(cell, prop) {
    const kind = calcOf()[prop.id];
    const result = results[prop.id];
    cell.classList.remove("stale", "pending");
    cell.title = "";
    if (!calcOn(kind)) return void cell.replaceChildren(...calcWords(null));
    if (!result || result.kind !== kind) {
      cell.replaceChildren(...calcWords(kind, needs && !pending ? t("点一下计算") : t("计算中…")));
      cell.classList.add("pending");
      return;
    }
    if (needs && (result.pending || result.stale)) {
      cell.replaceChildren(...calcWords(kind, result.value === null || result.value === undefined || result.pending && !result.stale ? t("点一下计算") : resultSaid(result, prop)));
      cell.classList.add("stale");
      cell.title = needs === "stale" ? t("这个数可能已经不对，点一下重新计算") : t("文件很大，点一下开始计算");
      return;
    }
    if (result.pending && !result.stale) {
      cell.replaceChildren(...calcWords(kind, scanned < 1 ? t("计算中… {0}%", Math.floor(scanned * 100)) : t("计算中…")));
      cell.classList.add("pending");
      return;
    }
    cell.replaceChildren(...calcWords(kind, resultSaid(result, prop)));
    if (result.stale || result.pending) cell.classList.add("stale");
    if (result.unfit) cell.title = t("这一列的类型算不了这个");
  }

  // Cells too narrow for their kind's word and the value: the word gives way whole (never cut to its first character, 「求」
  // of 「求和」), the value alone, its tip the word. Measured once for all of them (no layout between two cells).
  function fit(list) {
    for (const cell of list) cell.classList.remove("dv-calc-tight");
    const tight = list.filter((cell) => {
      const label = cell.querySelector(":scope > .calc-k");
      if (!label || !cell.isConnected) return false;
      const value = cell.querySelector(":scope > .num");
      return label.scrollWidth + 6 + (value?.scrollWidth ?? 0) > cell.clientWidth - 16;
    });
    for (const cell of tight) {
      cell.classList.add("dv-calc-tight");
      if (!cell.title) cell.title = cell.querySelector(":scope > .calc-k")?.textContent ?? "";
    }
  }

  function draw() {
    if (!shown()) return void row.remove();
    num.style.width = `${ctx.numWidth()}px`;
    const cols = ctx.cols();
    const want = new Set(ctx.drawnColumns());
    for (const [at, cell] of cells) {
      if (!want.has(at) || cell.dataset.col !== String(cols[at]?.key)) {
        cell.remove();
        cells.delete(at);
      }
    }
    for (const at of [...want].sort((a, b) => a - b)) {
      const column = cols[at];
      if (!column) continue;
      let cell = cells.get(at);
      if (!cell) {
        cell = cellOf(column, at);
        cells.set(at, cell);
        const after = [...cells.keys()].filter((each) => each > at).sort((a, b) => a - b)[0];
        row.insertBefore(cell, after === undefined ? null : cells.get(after));
      } else ctx.placeCell(cell, at); // its words filled as they were made and as answers come (redrawCells), not at each scroll
    }
    if (!row.isConnected) ctx.stage.append(row);
    fit([...cells.values()]);
  }
  function redrawCells() {
    const cols = ctx.cols();
    for (const [at, cell] of cells) if (cols[at]) fill(cell, ctx.propOf(cols[at]));
    fit([...cells.values()]);
  }

  async function ask({ go = false } = {}) {
    clearTimeout(timer);
    clearTimeout(again);
    const calc = wanted();
    if (!shown() || !Object.keys(calc).length) {
      results = {};
      needs = null;
      pending = false;
      return void redrawCells();
    }
    const mine = ++asked;
    try {
      const response = await fetch(`${ctx.base}/__gallery/folder/data-calc`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gallery-Token": ctx.token },
        body: JSON.stringify({ slug: ctx.slug, view: ctx.spec(), calc, ...(go ? { go: true } : {}) }),
      });
      const answer = await response.json().catch(() => null);
      if (mine !== asked || !answer?.ok) return;
      results = answer.results ?? {};
      pending = Boolean(answer.pending);
      needs = answer.needs ?? null;
      scanned = Number(answer.scanned ?? 1);
      redrawCells();
      // Still reading (and not waiting for a press): asked again soon, its numbers as far as it has read.
      if (pending && !needs) again = setTimeout(() => ask(), 250);
      else if (answer.quietIn !== undefined) again = setTimeout(() => ask(), Number(answer.quietIn) + 50);
    } catch {}
  }

  return {
    shown,
    row,
    place(top) {
      row.style.transform = `translateY(${Math.round(top)}px)`;
    },
    draw,
    redrawCells,
    ask(now = false) {
      clearTimeout(timer);
      if (now) return void ask();
      timer = setTimeout(() => ask(), ASK_QUIET);
    },
    remove() {
      row.remove();
      cells.clear();
      results = {};
    },
    clear() {
      for (const cell of cells.values()) cell.remove();
      cells.clear();
    },
  };
}
