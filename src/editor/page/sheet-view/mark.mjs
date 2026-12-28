import { t } from "../../../shared/i18n/index.mjs";

// What a workbook's page has to say of its file, as the top bar's one quiet mark (the workbench's protocol.ts BarMarkFacts, BarMark.tsx):
// a few words there, all of it in the card under them. Nothing stands over the sheet and pushes it down (docs/folders.md "Excel
// workbooks", "What was not read").

/**
 * The mark, or null: `held` the changes held back (edit.mjs held: { why, lock }), `kept` whether this browser keeps them (the server
 * away: the bar's own 离线 says it then), `stale` a sentence, the file does not read and what shows is of before, `part` one of what was not
 * read. The first of them gives its label.
 */
export function markOf({ held = null, kept = false, stale = "", part = "" }) {
  const said = [];
  // (The formulas follow as the file is written: till then theirs are the results of what the file holds.)
  if (held?.why === "open") {
    said.push({
      label: t("Excel 正开着"), words: t("Excel 正开着这个文件，关掉以后会自动存进去，公式的结果到时再变"),
      ...(held.lock ? { rows: [{ label: t("仍然写进去") }], foot: t("确定没有程序开着它时用：上次没有正常关掉的 Excel 会留下一个锁文件") } : {}),
    });
  } else if (held?.why === "offline" && !kept) said.push({ label: t("连不上 Gallery"), words: t("连不上 Gallery，改动先留在这一页，连上以后会自动存进去，公式的结果到时再变") });
  if (stale) said.push({ label: t("先显示上一版"), words: stale });
  if (part) said.push({ label: t("只显示了一部分"), words: part });
  return said.length ? { ...said[0], words: said.map(({ words }) => words).join("\n") } : null;
}
