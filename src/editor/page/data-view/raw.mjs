import { t } from "../../../shared/i18n/index.mjs";
import { ICONS } from "./icons.mjs";
import { countSaid } from "./model.mjs";

// A data file's raw records on its viewer's page (A7 of the workbench plan; docs/folders.md "Raw records"; the server's side
// src/server/folder-data-raw.mjs, POST /__gallery/folder/data-raw):
//   - 复制原始记录 (a row's ⋯ and right press, a JSONL record's, the reading panel of its long words): the record as the file holds
//     it, a CSV's record (a line break inside its quotes and all) or a JSONL's line, never the cells as the page shows them; the rows
//     selected each, in the order they show, joined by the file's own line ending. The page names each record by its number and the
//     hash of its bytes as it read them (never its place in a sorted view); the server finds it in the file as it is now.
//   - the record handed to the 原文 view as the reader switches to it (the workbench's sourceView.ts reads it from
//     window.__galleryViewNow().record): the row selected (the table's selection, its top row), else the row or record the reader
//     pressed last while it is still in view (a JSONL's records have no selection; a press on a menu clears the table's), `picked`,
//     its lines selected there; else the row at the top of the window, put at the top.
//   - the records that do not read (B4: the 原文 view writes its lines as the reader typed them, a line that is no record all the
//     same): a small mark in the top bar, 3 处没读懂 (the session's bar `mark`: the workbench's BarMark.tsx; till 2026-12-28 a line
//     over the table, which pushed it down), its card saying which lines they are as 原文 counts them and what each holds, a line of it
//     pressed handing that record to the 原文 view (createBadMark below; the server's want "bad"). Asked as the page opens and as the
//     file is read anew (a write of the 原文 view's, another program's: the page's new generation), never fixed by the page.
// The clipboard is asked for in the reader's own press, its words to come (as the table's copy of rows not read yet: grid-control.mjs).

/** Records 复制原始记录 takes at once at most (the server's RAW_COPY_ROWS). */
export const RAW_COPY_ROWS = 1000;

/**
 * `ctx`: { base, slug, token, scroll (the rows' scroller element), rowAt(place) (a row read, or null), readRows(places) (Map(place ->
 * row) of those not read yet, or null), selected() (the place of the row the table's selection starts at, or null), topPlace() (the
 * row at the top of the window), notice(text, tone) }.
 * Returns { menuItem(places), copyPlaces(places), copyRows(rows), now() }.
 */
export function createRaw(ctx) {
  // The row or record the reader pressed last ({ n, h }): what 原文 shows selected while it is in view and nothing is selected.
  const ROWS = ".dv-rec[data-place], .dv-row[data-place]";
  let pressed = null;
  let handed = null; // a record handed by the mark's card (pick): the one 原文 shows, till the reader presses in the table
  ctx.scroll.addEventListener("pointerdown", (event) => {
    handed = null;
    const node = event.target?.closest?.(ROWS);
    const row = node ? ctx.rowAt(Number(node.dataset.place)) : null;
    if (row) pressed = { n: row.n, h: row.h ?? "" };
  }, true);

  async function post(body) {
    try {
      const response = await fetch(`${ctx.base}/__gallery/folder/data-raw`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gallery-Token": ctx.token },
        body: JSON.stringify({ slug: ctx.slug, ...body }),
      });
      return await response.json().catch(() => ({ ok: false, reason: "failed" }));
    } catch {
      return { ok: false, reason: "offline" };
    }
  }
  // Why records were not copied, in the reader's words.
  const refused = (answer) => answer.reason === "changed" ? t("这一行在文件里已经变了（可能是别的程序改的），没有复制")
    : answer.reason === "encoding" ? t("第 {0} 行不是 UTF-8 编码，没有复制", countSaid(answer.n ?? 0))
    : answer.reason === "large" ? t("这些记录超过 {0} MB，没有复制；可以在「原文」里看", Math.round((answer.most ?? 0) / 1048576))
    : answer.reason === "many" ? t("一次最多复制 {0} 条原始记录", countSaid(answer.most ?? RAW_COPY_ROWS))
    : t("没能读到原始记录，没有复制");

  /** 复制原始记录 of rows `rows` (a promise of them, or of null: not read): the clipboard asked for now, its words to come. */
  function copyRows(rows) {
    let failed = null;
    let count = 0;
    const text = Promise.resolve(rows).then(async (list) => {
      if (!list || list.some((row) => !row)) throw new Error(t("没读到这些行，没有复制"));
      count = list.length;
      const answer = await post({ want: "words", rows: list.map((row) => ({ n: row.n, h: row.h ?? "" })) });
      if (!answer?.ok || typeof answer.text !== "string") throw new Error(refused(answer ?? {}));
      return answer.text;
    }).catch((error) => {
      failed = error;
      throw error;
    });
    let written;
    try {
      written = typeof ClipboardItem !== "undefined" && navigator.clipboard?.write
        ? navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((words) => new Blob([words], { type: "text/plain" })) })])
        : text.then((words) => navigator.clipboard.writeText(words));
    } catch (error) {
      written = Promise.reject(error);
    }
    return written.then(
      () => {
        ctx.notice(count > 1 ? t("已复制 {0} 条原始记录", countSaid(count)) : t("已复制原始记录"), "info");
        return true;
      },
      (error) => {
        ctx.notice(failed?.message ?? t("没能写进剪贴板：{0}", String(error?.message ?? error)), "error");
        return false;
      },
    );
  }

  /** 复制原始记录 of the rows at places `places` (in the order they show): those not read yet read first. */
  function copyPlaces(places) {
    if (places.length > RAW_COPY_ROWS) {
      ctx.notice(t("一次最多复制 {0} 条原始记录，选中的有 {1} 行，没有复制", countSaid(RAW_COPY_ROWS), countSaid(places.length)), "info");
      return Promise.resolve(false);
    }
    const rows = (async () => {
      const found = places.map((place) => ctx.rowAt(place));
      const missing = places.filter((place, at) => !found[at]);
      if (!missing.length) return found;
      const read = await ctx.readRows(missing);
      if (!read) return null;
      return places.map((place, at) => found[at] ?? read.get(place) ?? null);
    })();
    return copyRows(rows);
  }

  return {
    copyRows,
    copyPlaces,
    /** The row menu's 复制原始记录 for the rows at `places` (several: each of them). */
    menuItem: (places) => ({
      label: t("复制原始记录"),
      icon: ICONS.copy,
      hint: places.length > 1 ? t("{0} 行", countSaid(places.length)) : undefined,
      disabled: places.length > RAW_COPY_ROWS,
      run: () => void copyPlaces(places),
    }),
    /** B4: the records of the file that do not read (the server's want "bad"): { n, h, line, endLine, count, more, rows }, or null. */
    async bad() {
      const answer = await post({ want: "bad" });
      return answer?.ok ? answer.bad ?? null : null;
    },
    /** The record { n, h } the 原文 view is to show selected (a line of the mark's card), whatever the table's selection. */
    pick(record) {
      handed = record && Number.isSafeInteger(record.n) ? { n: record.n, h: record.h ?? "", picked: true } : null;
    },
    /** The record the 原文 view is to show (above): { n, h, picked }, or null (no row read where the window is). */
    now() {
      if (handed) return handed;
      const pick = (row, picked) => (row && Number.isSafeInteger(row.n) && row.n > 0 ? { n: row.n, h: row.h ?? "", picked } : null);
      const place = ctx.selected();
      const chosen = place === null ? null : ctx.rowAt(place);
      if (chosen) return pick(chosen, true);
      // The row pressed last, while it shows (its node in the window): the one the reader was at.
      const view = ctx.scroll.getBoundingClientRect();
      const viewBottom = view.top + ctx.scroll.clientTop + ctx.scroll.clientHeight; // what it shows (shared/scrollbar/sideways.mjs)
      const node = pressed ? [...ctx.scroll.querySelectorAll(ROWS)].find((each) => {
        const row = ctx.rowAt(Number(each.dataset.place));
        if (!row || row.n !== pressed.n) return false;
        const box = each.getBoundingClientRect();
        return box.bottom > view.top && box.top < viewBottom;
      }) : null;
      if (node) return pick(ctx.rowAt(Number(node.dataset.place)), true);
      return pick(ctx.rowAt(ctx.topPlace()), false);
    },
  };
}

/**
 * The top bar's mark saying which records of the file do not read (above): `raw` (createRaw's), `tell()` the bar to be told again.
 * Returns { check() (asked again: at most one ask out, the last one asked again as it ends), now() (the bad records last said, or
 * null), mark() (the bar's: protocol.ts BarMarkFacts, or null), record(row) (the record { n, h } of the card's line `row`) }.
 */
export function createBadMark({ raw, tell }) {
  let shown = null;
  let running = null;
  let again = false;
  async function run() {
    do {
      again = false;
      const bad = await raw.bad().catch(() => shown);
      if (JSON.stringify(bad) !== JSON.stringify(shown)) {
        shown = bad;
        tell();
      }
    } while (again);
    running = null;
  }
  // (Its lines as 原文 counts them; not found there, by its number in the table, a record of a CSV's being more than a line.)
  const lineSaid = ({ n, line, endLine }) => (!line ? t("第 {0} 条记录", countSaid(n)) : endLine > line ? t("原文第 {0} 到 {1} 行", countSaid(line), countSaid(endLine)) : t("原文第 {0} 行", countSaid(line)));
  function mark() {
    if (!shown) return null;
    const { count, more, rows } = shown;
    const many = more ? `${countSaid(count)}+` : countSaid(count);
    return {
      label: t("{0} 处没读懂", many),
      short: many,
      words: t("原文里有 {0} 处写法不对，没能读懂", many),
      rows: rows.map((row) => ({ label: lineSaid(row), detail: row.text })),
      foot: count > rows.length ? t("这里是前 {0} 处。点一处，到原文里看", rows.length) : t("点一处，到原文里看"),
    };
  }
  return {
    check() {
      if (running) {
        again = true;
        return running;
      }
      running = run();
      return running;
    },
    now: () => shown,
    mark,
    record: (row) => shown?.rows[row] ?? null,
  };
}
