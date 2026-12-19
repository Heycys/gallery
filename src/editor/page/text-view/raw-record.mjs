import { t } from "../../../shared/i18n/index.mjs";
import { el } from "../data-view/tree.mjs";

// A data file's 原文 view and its records (A7 of the workbench plan; docs/folders.md "Raw records"): the record the table handed as the
// reader switched to it (the workbench's sourceView.ts: the data page's __galleryViewNow().record, { n, h, picked }: the row's number
// as shown and the hash of its bytes, never its place in a sorted view), found in the file as it is now by the server
// (src/server/folder-data-raw.mjs, POST /__gallery/folder/data-raw want "place"): its lines as this page counts them, put at the top,
// all of them selected where the reader had picked the row (the table's selection, the record pressed). And the line over a stream's
// lines (a file past 20 MB shown a window at a time, ./stream.mjs) saying the page holds a piece of the file, never the whole of it.

/**
 * The lines of record `record` handed by the table ({ n, h, picked }), as this page counts them: { line, endLine (from 1), picked },
 * or null (none handed, the record not in the file any more, no answer within `wait` ms: the page stays where it starts).
 */
export async function recordLines(post, record, { wait = 4000 } = {}) {
  if (!record || typeof record !== "object" || !Number.isSafeInteger(record.n) || record.n < 1) return null;
  let timer = 0;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), wait);
  });
  const answer = await Promise.race([post("/__gallery/folder/data-raw", { rows: [{ n: record.n, h: typeof record.h === "string" ? record.h : "" }], want: "place" }), late]);
  clearTimeout(timer);
  if (!answer?.ok || !Number.isSafeInteger(answer.line) || answer.line < 1) return null;
  return { line: answer.line, endLine: Math.max(answer.line, Number.isSafeInteger(answer.endLine) ? answer.endLine : answer.line), picked: record.picked === true };
}

/** The line over the lines of a source view shown a window at a time (past 20 MB): a piece of the file, not the whole of it. */
export function pieceNote() {
  const note = el("div", "tv-note");
  note.setAttribute("role", "note");
  note.dataset.tvPiece = "";
  note.append(el("span", "tv-note-words", t("这里显示的是原文的片段：文件超过 20 MB，只读屏幕附近的行，不整份载入。要整个文件，用顶栏 ··· 里的「保存一份副本…」。")));
  return note;
}
