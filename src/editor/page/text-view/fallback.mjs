import { t } from "../../../shared/i18n/index.mjs";
import { el } from "../data-view/tree.mjs";

// The line on top of a Markdown file shown as its raw text (A6 of the workbench plan; docs/folders.md "A file shown as its text"): the
// text page's source view (config.source.fallback: src/server/folder-runtime.mjs markdownRaw's reason) where Gallery does not read the
// file as a document. It says why in the words the read-only page said it in before (the folder page's), in the line the page's other
// notes are (reading.mjs `.tv-note`). A file that is not UTF-8 has none of its own: the encoding's line over the text says that
// (reading.mjs noteOf: 这个文件不是 UTF-8…, with 切换编码).

/** The words of fallback reason `reason` ("large", "slow", "heavy"), or null (none: "encoding"); `size` the file's bytes, `limit` the seconds of "slow". */
export function fallbackWords(reason, { size = 0, limit = 0 } = {}) {
  if (reason === "large") return t("这个 Markdown 文件有 {0} MB，超过 2 MB，Gallery 在这里编辑它会太慢、太占内存，所以只读显示它的原文。拆成几个小一点的文件就能编辑。", (size / 1_000_000).toFixed(1));
  if (reason === "slow") return t("这个 Markdown 文件太复杂，Gallery 读它超过了 {0} 秒（或者太占内存），所以只读显示它的原文，不能在这里编辑。", limit);
  if (reason === "heavy") return t("这个 Markdown 文件太大（块太多），Gallery 在这里编辑它会太慢、太占内存，所以只读显示它的原文。拆成几个小一点的文件就能编辑。");
  return null;
}

/** The line over the text for `config` (the page's: source.fallback, size), or null. */
export function fallbackNote(config) {
  const fallback = config.source?.fallback;
  if (!fallback) return null;
  const words = fallbackWords(fallback, { size: Number(config.size) || 0, limit: Number(config.source.limit) || 0 });
  if (!words) return null;
  const note = el("div", "tv-note");
  note.setAttribute("role", "note");
  note.dataset.tvFallback = fallback;
  note.append(el("span", "tv-note-words", words));
  return note;
}
