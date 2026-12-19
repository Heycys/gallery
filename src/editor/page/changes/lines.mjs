import { t } from "../../../shared/i18n/index.mjs";
import { Z } from "../../../shared/layers.mjs";
import { postAnswer } from "../post.mjs";
import { addStyle, element, fadeIn, fadeOut, mount, textButton } from "../ui.mjs";

// The file's lines compared (docs/folders.md "The review"): on the
// page of a local folder's Markdown document under review, the bar's 「文件里还有页面上看不到的改动 · 查看」 opens what changed
// of the file as its lines, the baseline's and the file's now (the server's `lines`: editor/source/lines.mjs), plain as
// an editor's diff: each line with its numbers on both sides, one taken out on the red of the review's words taken out,
// one added on its green, a run of lines kept far from a change folded into a line saying how many; above them what a
// line cannot say (the byte order mark, the line endings, the newline at the end). A card over the page's bottom, above
// the bar, read when it opens and again as the review changes while it is open; Esc, its close button or a press outside
// it closes it. Nothing of it reaches the file or the page's words.

const STYLE = `
  .ge-lines { position: fixed; left: 50%; bottom: calc(var(--ge-changes-bottom, 16px) + 52px); transform: translateX(-50%); z-index: ${Z.panel};
    width: min(760px, calc(100vw - 32px)); max-height: min(60vh, 560px); display: flex; flex-direction: column; box-sizing: border-box;
    border-radius: var(--ge-r-card); background: var(--ge-bg); color: var(--ge-tx); box-shadow: var(--ge-shadow-card);
    font: 13px/1.4 var(--doc-sans-font, var(--doc-font, system-ui, sans-serif)); }
  .ge-lines[hidden] { display: none; }
  .ge-lines-head { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--ge-line); }
  .ge-lines-title { flex: 1; font-weight: 600; }
  .ge-lines-head > .ge-btn { height: 28px; padding: 0 10px; }
  .ge-lines-facts { padding: 8px 16px 0; color: var(--ge-tx2); }
  .ge-lines-facts:empty { display: none; }
  .ge-lines-body { overflow: auto; padding: 6px 0 8px; font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .ge-lines-row { display: grid; grid-template-columns: 44px 44px 18px 1fr; min-width: max-content; white-space: pre; }
  .ge-lines-row > span:nth-child(-n+2) { padding-right: 8px; text-align: right; color: var(--ge-tx3); user-select: none; }
  .ge-lines-row > span:nth-child(3) { color: var(--ge-tx3); user-select: none; }
  .ge-lines-row > span:last-child { padding-right: 16px; }
  .ge-lines-row[data-kind="del"] { background: var(--ge-diff-del-fill); }
  .ge-lines-row[data-kind="del"] > span:nth-child(3) { color: var(--ge-diff-del-text); }
  .ge-lines-row[data-kind="add"] { background: var(--ge-diff-add-fill); }
  .ge-lines-row[data-kind="add"] > span:nth-child(3) { color: var(--ge-diff-add-text); }
  .ge-lines-skip { padding: 2px 16px; color: var(--ge-tx3); font-family: var(--doc-sans-font, var(--doc-font, system-ui, sans-serif)); }
  .ge-lines-empty { padding: 12px 16px; color: var(--ge-tx2); }
  @media print { .ge-lines { display: none; } }
`;

const EOL = { lf: "LF", crlf: "CRLF", cr: "CR", mixed: t("混合") };

// What a line cannot say, in words: the byte order mark, the line endings, the newline at the end.
function factsOf(file = {}) {
  const said = [];
  if (file.eol) said.push(t("行尾：{0} 改成了 {1}", EOL[file.eol[0]] ?? file.eol[0], EOL[file.eol[1]] ?? file.eol[1]));
  if (file.bom) said.push(file.bom[1] ? t("文件开头加上了 BOM") : t("文件开头的 BOM 去掉了"));
  if (file.finalNewline) said.push(file.finalNewline[1] ? t("文件末尾加上了换行") : t("文件末尾的换行去掉了"));
  return said.join(t("；"));
}

/** The card: { open(), close(), reread() (while open), get shown }. `slug`, `token`: the page's map's. */
export function createLines({ slug, token, say = () => {} }) {
  addStyle(STYLE);
  let card = null;
  let shown = false;
  let asking = 0;
  const close = () => {
    if (!shown) return;
    shown = false;
    removeEventListener("keydown", onKey, true);
    removeEventListener("pointerdown", onPress, true);
    const node = card;
    fadeOut(node, 100);
  };
  function onKey(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }
  function onPress(event) {
    if (!card || card.contains(event.target)) return;
    // The bar's 查看 opens it: a press there is that one's.
    if (event.target instanceof Element && event.target.closest(".ge-changes")) return;
    close();
  }
  function draw(answer) {
    const body = card.querySelector(".ge-lines-body");
    const facts = card.querySelector(".ge-lines-facts");
    facts.textContent = answer?.ok ? factsOf(answer.file) : "";
    if (!answer?.ok || answer.none) {
      body.replaceChildren(element("div", { class: "ge-lines-empty", text: answer?.ok ? t("没有待确认的修改") : t("没能读到文件的改动") }));
      return;
    }
    const rows = answer.rows.map((row) => {
      if (row.kind === "skip") return element("div", { class: "ge-lines-skip", text: t("⋯ {0} 行没有变", row.count) });
      const sign = row.kind === "del" ? "−" : row.kind === "add" ? "+" : "";
      return element("div", { class: "ge-lines-row", "data-kind": row.kind },
        element("span", { text: row.a ? String(row.a) : "" }),
        element("span", { text: row.b ? String(row.b) : "" }),
        element("span", { text: sign }),
        element("span", { text: row.text }));
    });
    if (answer.more) rows.push(element("div", { class: "ge-lines-skip", text: t("还有 {0} 行没有显示", answer.more) }));
    if (!rows.length) rows.push(element("div", { class: "ge-lines-empty", text: t("每一行都没有变") }));
    body.replaceChildren(...rows);
  }
  async function reread() {
    if (!shown) return;
    const ask = ++asking;
    const answer = await postAnswer("/__gallery/edit/changes", token, { slug, action: "lines" });
    if (ask !== asking || !shown) return;
    draw(answer);
    if (!answer?.ok) say(t("没能读到文件的改动"), "error");
  }
  return {
    get shown() { return shown; },
    open() {
      if (!card) {
        card = mount(element("div", { class: "ge-lines", role: "region", "aria-label": t("文件的改动"), hidden: "" },
          element("div", { class: "ge-lines-head" }, element("span", { class: "ge-lines-title", text: t("文件的改动") }), textButton(t("关闭"), () => close(), { "data-action": "close-lines" })),
          element("div", { class: "ge-lines-facts" }),
          element("div", { class: "ge-lines-body" }, element("div", { class: "ge-lines-empty", text: t("正在读取文件的改动…") }))), { beside: true });
      }
      if (!shown) {
        shown = true;
        fadeIn(card);
        addEventListener("keydown", onKey, true);
        addEventListener("pointerdown", onPress, true);
      }
      return reread();
    },
    close,
    reread,
  };
}
