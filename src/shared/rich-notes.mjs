import { t } from "./i18n/index.mjs";

// 复制为富文本's words for what became of a copy's pictures, charts and formulas, said after 已复制为富文本 (the workbench's
// copyPageRich and the page's src/editor/page/clipboard/rich.mjs alike): the route's `notes` (src/server/folder-rich.mjs), each
// that is not 0 a phrase of its own after a dot, in this order. `browser: false` (this computer has no Chrome or Edge to take
// their pictures) says why the charts are tables and the formulas words. What is left at its address (a picture of the web) and
// what went in are not said.

/** The words after 已复制为富文本 for `notes` (" · …" each), "" for none. */
export function richNotesSaid(notes) {
  if (!notes || typeof notes !== "object") return "";
  const count = (name) => (Number.isInteger(notes[name]) && notes[name] > 0 ? notes[name] : 0);
  const unpictured = notes.browser === false;
  const said = [];
  if (count("chartsAsTables")) said.push(unpictured ? t("{0} 个图表复制成了表格：电脑上没有 Chrome 或 Edge", count("chartsAsTables")) : t("{0} 个图表复制成了表格", count("chartsAsTables")));
  if (count("overBudget")) said.push(t("{0} 张图片太大，没有带上", count("overBudget")));
  if (count("picturesAsNames")) said.push(t("{0} 张图片没有找到，只写了名字", count("picturesAsNames")));
  if (count("formulasAsText")) said.push(unpictured ? t("公式复制成了文字：电脑上没有 Chrome 或 Edge") : t("公式复制成了文字"));
  if (count("skipped")) said.push(t("{0} 块没有复制", count("skipped")));
  return said.map((each) => ` · ${each}`).join("");
}
