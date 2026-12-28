import { t, told } from "../../../shared/i18n/index.mjs";
import { addressOf } from "./map.mjs";

// What the page says where a rule of the workbook's (data validation) had something to say of a change (docs/folders.md "Editing a
// workbook", "The choices of a cell"; the server's answer: src/server/sheet-rules.mjs), for ./edit.mjs:
//   - one that stops: typed words on a card with what is allowed and the workbook's own words, to go on with or let go of; of a paste or a
//     fill, nothing of which was written, the first cells and why, said at the cell;
//   - one that only warns or informs: a question on a card, whatever the change was: 照样写进去 sends it again with the reader's word;
//   - one nobody could judge: written, and said so (a column's once, as it is typed down; every time of a paste).

const listed = (cells, count) => {
  const names = cells.map(({ r, c }) => addressOf(r, c)).join(t("、"));
  return count > cells.length ? t("{0} 等 {1} 格", names, count.toLocaleString()) : names;
};
/** The cells one sentence names, and the sentences said of several cells. */
const NAMED = 3;
const SENTENCES = 2;

const ownWords = (own) => (own ? [own.title, own.text].filter(Boolean).join(t("：")) : "");

/** Why the cells of `answer` that are among `cells` were not written: the first of them by what each may hold. */
function whySaid(answer, cells) {
  const at = new Set(cells.map(({ r, c }) => `${r}:${c}`));
  const groups = new Map();
  for (const each of answer.cells ?? []) {
    if (!at.has(`${each.r}:${each.c}`)) continue;
    const words = told(each) ?? "";
    if (!groups.has(words)) groups.set(words, []);
    groups.get(words).push(each);
  }
  const said = [...groups].slice(0, SENTENCES).map(([words, own]) => t("{0}：{1}", listed(own.slice(0, NAMED), own.length), words));
  return groups.size > SENTENCES ? `${said.join(t("；"))}…` : said.join(t("；"));
}

/**
 * A change a rule held back: { say } (a sentence at the cell) or { card } (../data-view/conflicts.mjs: said, mine, actions). `place` its
 * cells' address, `mine` its words, `send` it again with the reader's word, `edit` its words opened in their cell.
 */
export function ruled(change, answer, { place, mine, send, edit }) {
  const one = change.cells.length === 1;
  const [first] = (answer.cells ?? []).filter(({ r, c }) => change.cells.some((cell) => cell.r === r && cell.c === c));
  const own = one ? ownWords(first?.own) : "";
  const why = one ? told(first ?? answer) ?? told(answer) ?? "" : whySaid(answer, change.cells);
  const given = [...(one && first?.result !== undefined ? [t("这个公式算出来是「{0}」", first.result)] : []), ...(own ? [t("工作簿里的提示：「{0}」", own)] : [])];
  if (answer.ask) {
    return { card: {
      said: [one ? t("{0} 还没有写进文件：{1}。这条规则只是提醒", place, why) : t("{0} 还没有写进文件，有几格和表里的规则不一样（{1}）。这些规则只是提醒", place, why), ...given].join(t("。")), mine,
      actions: [{ label: t("照样写进去"), primary: true, run: send }, ...(one && change.kind === "typed" ? [{ label: t("接着改"), run: edit }] : []), { label: t("放弃"), run: null }],
    } };
  }
  if (change.kind !== "typed") return { say: change.kind === "paste" ? t("没有粘贴。{0}", why) : t("没有写进去。{0}", why) };
  return { card: { said: [t("{0} 没有存进文件：{1}", place, why), ...given].join(t("。")), mine, actions: [{ label: t("接着改"), primary: true, run: edit }, { label: t("放弃"), run: null }] } };
}

/** What is said of cells written whose rule nobody judged (`waits`: a formula's, whose result is not known), or null; `known` (a Set) the columns it was said of. */
export function uncheckedSaid(answer, changes, known) {
  const cells = answer.unchecked?.cells ?? [];
  if (!cells.length) return null;
  const keyOf = ({ sheet, c, waits = false }) => `${sheet}:${c}:${waits}`;
  const fresh = cells.filter((cell) => !known.has(keyOf(cell)));
  for (const cell of fresh) known.add(keyOf(cell));
  if (!fresh.length && changes.every(({ kind }) => kind === "typed")) return null;
  const which = listed(cells.slice(0, NAMED), answer.unchecked.count);
  return cells.every(({ waits }) => waits) ? t("写进去了，但公式的结果还没算出来，没有核对它合不合这里的规则：{0}", which) : t("写进去了，但这里的规则 Gallery 判断不了，没有核对：{0}", which);
}
