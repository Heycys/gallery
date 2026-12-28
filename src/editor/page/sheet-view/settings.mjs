// 表格设置 of an Excel workbook (the top bar's tool, docs/folders.md "Excel workbooks" "表格设置"; the user's 2026-12-17 item 28:
// as a CSV's), the table core's card of pages (src/shared/grid/menu.mjs, the CSV's card ../data-view/table-settings.mjs in look and
// words): 固定行 › and 固定列 ›, each 不固定, then the first rows or columns of the sheet as shown (as many as FREEZE_LIST, those
// that would take more than half the view gray, 窗口太矮 / 太窄 said), the one the file freezes marked 「文件里的」 (and listed where
// it is past them). What it sets is the reader's own of the sheet (Gallery's data folder, by the sheet's name: never the file, whose
// frozen panes are its author's), kept in every tab of it; the file's own given back by choosing it.
import { heading, item, note, pageHead, pop } from "../../../shared/grid/menu.mjs";
import { t } from "../../../shared/i18n/index.mjs";

/** The rows or columns 固定行 and 固定列 list at most (beside the file's own). */
export const FREEZE_LIST = 8;

/**
 * The card for `ctx`: layer (.sv-core, where the core's cards are), rows() and cols() (how many stand still now: { now, file,
 * chosen }: the frozen ones shown, the file's own, the reader's or null), rowLabel(n) (the sheet's own number of the n-th row as
 * shown, or null not read yet), colLabel(n) (the n-th column's letters), shownRows(), shownCols() (as many as there are),
 * fitsRows(n), fitsCols(n), setRows(n or null), setCols(n or null) (null: the file's own). Returns { open(anchor, onClose), isOpen(),
 * close() }.
 */
export function createSheetSettings(ctx) {
  let api = null;

  function open(anchor, onClose) {
    if (api) return void api.close("toggle");
    let page = "main";
    const go = (next) => {
      page = next;
      api?.rebuild();
    };
    const back = () => Object.assign(() => go("main"), { label: t("返回") });
    api = pop(ctx.layer, anchor, {
      align: "end",
      onClose: (reason) => {
        api = null;
        onClose?.(reason);
      },
      build: (node, handle) => {
        node.classList.add("sv-settings");
        node.dataset.page = page;
        if (page === "main") {
          const rows = ctx.rows();
          const cols = ctx.cols();
          node.append(
            heading(t("表格设置")),
            item({ icon: "pin", label: t("固定行"), right: rows.now ? t("{0} 行", rows.now) : t("无"), chevron: true, onClick: () => go("rows") }),
            item({ icon: "pin", label: t("固定列"), right: cols.now ? t("{0} 列", cols.now) : t("无"), chevron: true, onClick: () => go("cols") }),
          );
          return;
        }
        const rowsPage = page === "rows";
        const facts = rowsPage ? ctx.rows() : ctx.cols();
        const most = rowsPage ? ctx.shownRows() : ctx.shownCols();
        const fits = rowsPage ? ctx.fitsRows : ctx.fitsCols;
        const set = (count) => {
          (rowsPage ? ctx.setRows : ctx.setCols)(count);
          handle.rebuild();
        };
        // Which count is in effect: the reader's, else the file's (0: none frozen).
        const wanted = facts.chosen ?? facts.file;
        // The file's own, chosen again: null (the reader's taken away), so that a file that freezes otherwise later is followed.
        const pick = (count) => set(count === facts.file ? null : count);
        const fileMark = (count) => (count === facts.file ? t("文件里的") : undefined);
        node.append(pageHead(rowsPage ? t("固定行") : t("固定列"), back()),
          item({ label: t("不固定"), right: fileMark(0), checked: wanted === 0, onClick: () => pick(0) }));
        const counts = [];
        for (let count = 1; count <= Math.min(FREEZE_LIST, most); count++) counts.push(count);
        if (facts.file > FREEZE_LIST && facts.file <= most) counts.push(facts.file);
        let tight = false;
        for (const count of counts) {
          const ok = fits(count);
          if (!ok) tight = true;
          let label;
          if (rowsPage) {
            const number = ctx.rowLabel(count);
            label = count === 1 ? t("第一行") : number === null ? t("前 {0} 行", count) : t("到第 {0} 行为止（{1} 行）", number, count);
          } else {
            const letters = ctx.colLabel(count);
            label = count === 1 ? t("第一列（{0}）", letters) : t("到「{0}」为止（{1} 列）", letters, count);
          }
          node.append(item({ label, right: fileMark(count), checked: wanted === count, disabled: !ok, onClick: () => pick(count) }));
        }
        // Why some are gray: at the card's bottom, in sight while its rows scroll (.sv-tight, style.mjs).
        if (tight) node.append(Object.assign(note(rowsPage ? t("窗口太矮，固定不下更多行") : t("窗口太窄，固定不下更多列")), { className: "menu-empty sv-tight" }));
      },
    });
  }

  return { open, isOpen: () => Boolean(api), close: () => api?.close("replaced") };
}
