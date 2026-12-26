import { t } from "../../../shared/i18n/index.mjs";
import { isGroup, isTitle, nodeAt, nodesOf, pathKey, placeOf, shortOf, summaryOf } from "../../../shared/front-matter.mjs";
import { breaksBefore, wordDiff } from "../word-diff.mjs";

// The property table's rows drawn from the front matter's model (docs/folders.md "The properties"; properties-spec.md
// 第二节, the markup): one row a key, a plain item of a list, or a key with rows under it, in the file's order (the
// title not among them: the big title is it); nesting as steps in the key column (16px for three levels, 8px past them),
// a list's item numbered on its first row; a key with rows under it folded (its second level and deeper unless opened)
// to a line of what it holds. A row's identity is its line in the front matter and its key's (an item's "- ")
// column (data-line, data-at); a row not yet in the file is data-line="pending". `readonly`: the page shows the table and
// changes nothing (no grip, no + or −, every cell read only).
//
// Under review (stage P2f, `marks`: frontDiff's, with the baseline's model `before` and the review bar's switches `green`
// and `red`), what someone else changed marked as the page's blocks are (changes/): a row added green (data-diff="added"),
// a value changed its words added green and those taken out struck through in red where they were (wordDiff, as the
// blocks' words: `.doc-md-ins`, and `.doc-md-del`, an empty mark whose words CSS draws, so that what the cell holds is the
// file's words alone), a list's tags added and taken out the same, a box changed its cell green, a key renamed its words
// so, a key with rows under it folded over what changed (data-diff="inner"), and each of them a bar in the margin; a row
// taken out a ghost where it was (data-gone: its key and value struck through, nothing to press), green off none of the
// green, red off none of the red. The folded line marks its properties the same (lineMarks).

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const EDITABLE = ` contenteditable="plaintext-only" spellcheck="false"`;
const DOTS = `<svg viewBox="0 0 10 16" aria-hidden="true"><circle cx="2.5" cy="2" r="1.25"/><circle cx="7.5" cy="2" r="1.25"/><circle cx="2.5" cy="8" r="1.25"/><circle cx="7.5" cy="8" r="1.25"/><circle cx="2.5" cy="14" r="1.25"/><circle cx="7.5" cy="14" r="1.25"/></svg>`;
export const PLUS = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>`;
const MINUS = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg>`;
const CROSS = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="m2.5 2.5 5 5m0-5-5 5"/></svg>`;
/** The grip menu's icons (the table menus' above, below, trash). */
export const ICON = {
  above: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 15.75V5.5M5.75 9.25 10 5l4.25 4.25"/><path d="M4 3.25h12"/></svg>`,
  below: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 4.25V14.5M5.75 10.75 10 15l4.25-4.25"/><path d="M4 16.75h12"/></svg>`,
  trash: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.75 5.75h12.5M8 5.75V4.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.25M5.25 5.75l.7 9.6a1.5 1.5 0 0 0 1.5 1.4h5.1a1.5 1.5 0 0 0 1.5-1.4l.7-9.6"/></svg>`,
};

/** Why a value only shows (properties-spec.md 第七节), by the model's reason. */
export function why(reason) {
  switch (reason) {
    case "anchor": return t("带锚点（&）：别的项用 * 引用了这里的值。在表格里改它，会连带改掉引用它的项，而那些项看起来没动。这一项和它里面的内容只显示；键名可以改。");
    case "inAnchor": return t("这一项在一个锚点（&）里面，别的项引用了它。在表格里改它，会连带改掉引用它的项。");
    case "alias": return t("这是引用（*）：值来自文件里带同名锚点的那一项，它自己没有值可改。键名可以改，整项可以删。");
    case "tag": return t("带类型标记（!）：标记规定了值的类型，在表格里改字可能和类型对不上。这一项只显示；键名可以改。");
    case "comment": return t("这是一行注释，不是属性：没有键和值，表格里没有地方改它。它在文件里原样留着。");
    case "flowmap": return t("这是写在一行里的对象或嵌套列表（{ } 或 [[ ]]），改回去要整段重排。这一项只显示；键名可以改，整项可以删。");
    case "shape": return t("这种写法改回去会变样。这一项只显示；键名可以改，整项可以删。");
    case "deep": return t("嵌套超过六层，表格里摆不下。这一项只显示；键名可以改，整项可以删。");
    case "referenced": return t("别的项引用了它，删掉会让那一项失效。");
    case "locked": return t("这段 front matter 里有表格认不出的行，整段只能看，不能在这里改。");
    default: return "";
  }
}

/** Whether a key with rows under it is folded: as the reader left it, else from its second level on. */
export const folded = (ui, node) => (ui.fold.has(node.line) ? ui.fold.get(node.line) : node.level >= 1);
const leadWidth = (lead) => lead.reduce((sum, _, step) => sum + (step < 3 ? 16 : 8), 0);
const leadHTML = (lead) => (lead.length ? `<span class="doc-md-lead" aria-hidden="true">${lead.map((label, step) => `<span class="doc-md-step"${step >= 3 ? " data-narrow" : ""}>${step < 3 ? esc(label) : ""}</span>`).join("")}</span>` : "");
/** A row's lead with no numbers: a new row of the same level. */
export const blank = (lead) => lead.map(() => "");

/**
 * The table's rows, in the file's order: { kind: "node", node, lead, inherited (in an anchor's value), readonly, group,
 * folded, first (the item that row begins: { item, step }) } | { kind: "comment", line, text } | { kind: "pending" }.
 */
export function tableRows(model, ui) {
  const out = [];
  const visitEntry = (entry, lead, inherited, first) => {
    const row = { kind: "node", node: entry, lead, inherited, readonly: inherited || Boolean(entry.readonly), first };
    out.push(row);
    if (!isGroup(entry)) return;
    row.group = true;
    if (folded(ui, entry)) {
      row.folded = true;
      return;
    }
    const inner = row.readonly;
    if (entry.type === "map") entry.children.forEach((child) => visitEntry(child, [...lead, ""], inner, null));
    else entry.children.forEach((item, index) => visitItem(item, lead, index, inner, null));
  };
  const visitItem = (item, lead, index, inherited, carried) => {
    const mine = carried ?? { item, step: lead.length };
    const label = String(index + 1);
    const inner = inherited || Boolean(item.readonly);
    if (item.type === "map") item.children.forEach((child, place) => visitEntry(child, [...lead, place === 0 ? label : ""], inner, place === 0 ? mine : null));
    else if (item.type === "seq") item.children.forEach((child, place) => visitItem(child, [...lead, place === 0 ? label : ""], place, inner, place === 0 ? mine : null));
    else out.push({ kind: "node", node: item, lead: [...lead, label], inherited, readonly: inner, first: mine });
  };
  for (const row of model.rows) {
    if (row.kind === "comment") out.push({ kind: "comment", line: row.line, text: row.text });
    else if (!isTitle(row)) visitEntry(row, [], false, null);
  }
  if (ui.pending) {
    const line = pendingLine(model, ui.pending);
    const lineOf = (row) => (row.kind === "comment" ? row.line : row.node.line);
    const at = out.findIndex((row) => lineOf(row) >= line);
    out.splice(at < 0 ? out.length : at, 0, { kind: "pending" });
  }
  return out;
}

// ---------- under review: what someone else changed (stage P2f) ----------

// Words compared as the blocks' are: those added in .doc-md-ins (green), those taken out an empty .doc-md-del (red,
// drawn by CSS, a line free to break before them where words added in their stead end there); the cell's own text the words
// of `now` alone. A diff that does not give `now` back whole: unmarked.
function wordsHTML(was, now, marks) {
  const runs = wordDiff(was, now);
  if (runs.filter(({ tag }) => tag !== "del").map((run) => run.text).join("") !== now) return esc(now);
  const breaks = (index) => (runs[index - 1]?.tag === "ins" && breaksBefore(runs[index - 1].text, runs[index].text) ? " data-break" : "");
  return runs.map(({ tag, text }, index) => (tag === "ins" ? (marks.green ? `<span class="doc-md-ins">${esc(text)}</span>` : esc(text)) : tag === "del" ? (marks.red ? `<span class="doc-md-del" data-gone="${esc(text)}"${breaks(index)}></span>` : "") : esc(text))).join("");
}
const markOf = (marks, node) => marks?.marks.get(pathKey(node)) ?? null;
// A changed leaf's mark on what it shows: its words (`text` the value as the cell writes it).
const changedWords = (marks, node, text) => {
  const mark = markOf(marks, node);
  return mark?.kind === "changed" && typeof mark.was?.text === "string" ? wordsHTML(mark.was.text, text, marks) : esc(text);
};
// A list's tags under review: each added green, each taken out a ghost after them (red).
function tagMarks(marks, node) {
  const mark = markOf(marks, node);
  if (mark?.kind !== "changed" || !Array.isArray(mark.was?.tags)) return { added: () => false, gone: [] };
  const left = [...mark.was.tags];
  const added = new Set();
  node.items.forEach((item, index) => {
    const at = left.indexOf(item.text);
    if (at >= 0) left.splice(at, 1);
    else added.add(index);
  });
  return { added: (index) => marks.green && added.has(index), gone: marks.red ? left : [] };
}
const goneTags = (texts) => texts.map((text) => `<span class="doc-md-tag" data-gone>${esc(text)}</span>`).join("");

// Where each row of the baseline stood (its lead), every key opened: the leads of the ghosts.
function ghostLeads(before) {
  if (!before) return new Map();
  const open = { fold: { has: () => true, get: () => false }, pending: null };
  return new Map(tableRows(before, open).filter((row) => row.kind === "node").map((row) => [pathKey(row.node), row.lead]));
}
// The rows taken out, as ghosts among `rows` (the table's): each after the row before it in its box that the file still
// has (and what that row holds), else first under its key (not one folded: that key's mark says so), else first.
function placeGhosts(rows, model, marks) {
  const leads = ghostLeads(marks.before);
  const now = new Map([...nodesOf(model)].map((node) => [pathKey(node), node]));
  const within = (row, owner) => {
    if (row.kind === "gone") return false;
    if (row.kind !== "node") return false;
    for (let at = row.node.container?.owner ?? null; at; at = at.container?.owner ?? null) if (at === owner) return true;
    return false;
  };
  const rowOf = (node) => rows.findIndex((row) => row.kind === "node" && row.node === node);
  for (const gone of marks.removed) {
    if (gone.node.level === 0 && isTitle(gone.node)) continue;
    const parent = gone.parent ? now.get(gone.parent) : null;
    if (gone.parent && !parent) continue;
    let at = 0;
    if (parent) {
      const index = rowOf(parent);
      if (index < 0 || rows[index].folded) continue;
      at = index + 1;
    }
    const previous = gone.after ? now.get(gone.after) : null;
    const index = previous ? rowOf(previous) : -1;
    if (index >= 0) {
      at = index + 1;
      while (at < rows.length && within(rows[at], previous)) at++;
    }
    while (at < rows.length && rows[at].kind === "gone" && rows[at].after === gone.after && rows[at].parent === gone.parent) at++;
    rows.splice(at, 0, { kind: "gone", node: gone.node, lead: leads.get(pathKey(gone.node)) ?? [], after: gone.after, parent: gone.parent });
  }
}

/**
 * The folded line's properties under review (`line`: .doc-md-line, the view's; `model` the page's, linked): each pair of a
 * property added or changed (green on) data-diff, those taken out at the top level (red on) ghost pairs where they were
 * (data-gone), before the "+N" the page fits them in with the others.
 */
export function lineMarks(line, model, marks) {
  const entries = model.rows.filter((row) => row.kind === "entry");
  const others = entries.filter((row) => !isTitle(row));
  const lined = others.length ? others : entries;
  const pairs = [...line.querySelectorAll(":scope > .doc-md-pair:not([data-gone])")];
  if (pairs.length !== lined.length) return;
  if (marks.green) lined.forEach((node, index) => { const mark = markOf(marks, node); if (mark) pairs[index].dataset.diff = mark.kind; });
  if (!marks.red) return;
  const more = line.querySelector(":scope > .doc-md-more");
  for (const gone of marks.removed) {
    if (gone.parent !== "" || isTitle(gone.node)) continue;
    const ghost = document.createElement("span");
    ghost.className = "doc-md-pair";
    ghost.setAttribute("data-gone", "");
    ghost.innerHTML = `<span class="doc-md-k">${esc(gone.node.key ?? "")}</span><span class="doc-md-v">${esc(isGroup(gone.node) ? summaryOf(gone.node) : shortOf(gone.node))}</span>`;
    const at = gone.after === null ? -1 : lined.findIndex((node) => pathKey(node) === gone.after);
    const next = at + 1 < pairs.length ? pairs[at + 1] : more;
    line.insertBefore(ghost, next ?? null);
  }
}

/** The line a row not yet written stands at (where it would be written). */
export function pendingLine(model, pending) {
  const node = pending.at ? nodeAt(model, pending.at[0], pending.at[1]) : null;
  const place = placeOf(model, node, pending.where);
  return place.inline ? place.inline.line : place.line;
}

function valueHTML(model, row, readonly, marks = null) {
  const node = row.node;
  const tip = row.inherited ? why("inAnchor") : node.readonly ? why(node.readonly) : "";
  const shut = (inner, type) => `<div class="doc-md-cell" data-col="value" data-type="${type}" data-readonly${tip ? ` data-tip="${esc(tip)}"` : ""}>${inner}</div>`;
  const anchor = node.anchor ? `<span class="doc-md-chip">${esc(t("锚点 {0}", node.anchor))}</span>` : "";
  if (row.group) {
    const toggle = row.folded
      ? `<button class="doc-md-sum doc-md-focus" type="button" aria-expanded="false">${esc(summaryOf(node))}</button>`
      : `<button class="doc-md-unfold doc-md-focus" type="button" aria-expanded="true">${esc(t("收起"))}</button>`;
    return `<div class="doc-md-cell" data-col="value" data-type="group"${tip ? ` data-tip="${esc(tip)}"` : ""}>${anchor}${toggle}</div>`;
  }
  if (node.type === "alias") return shut(`<span class="doc-md-chip">${esc(t("引用 {0}", node.alias))}</span>`, "alias");
  if (node.type === "tagged") return shut(`${esc(node.text ?? "")} <span class="doc-md-chip">${esc(node.tag)}</span>`, "tagged");
  if (node.type === "raw") return shut(esc(node.text ?? ""), "raw");
  const tags = node.type === "list" ? tagMarks(marks, node) : null;
  const boxed = node.type === "bool" && markOf(marks, node)?.kind === "changed" && marks.green ? ` data-diff="changed"` : "";
  if (model.locked || row.readonly || readonly) {
    const shown = node.type === "list" ? node.items.map((item, index) => `<span class="doc-md-tag"${tags.added(index) ? ` data-diff="added"` : ""}>${esc(item.text)}</span>`).join(" ") + goneTags(tags.gone)
      : node.type === "bool" ? `<button class="doc-md-check" type="button" role="checkbox" aria-checked="${node.on}"${node.on ? " data-on" : ""} disabled></button>`
      : changedWords(marks, node, node.type === "empty" ? "" : node.text ?? "");
    return shut(`${shown}${anchor ? ` ${anchor}` : ""}`, node.type).replace('data-col="value"', `data-col="value"${boxed}`);
  }
  if (node.type === "list") return `<div class="doc-md-cell" data-col="value" data-type="list">${node.items.map((item, index) => `<span class="doc-md-tag" data-item="${index}"${tags.added(index) ? ` data-diff="added"` : ""}>${esc(item.text)}<button class="doc-md-tag-x" type="button" tabindex="-1" aria-label="${esc(t("去掉「{0}」", item.text))}">${CROSS}</button></span>`).join("")}${goneTags(tags.gone)}<span class="doc-md-tag-input doc-md-focus"${EDITABLE} aria-label="${esc(t("加一个"))}"></span></div>`;
  if (node.type === "bool") return `<div class="doc-md-cell" data-col="value" data-type="bool"${boxed}><button class="doc-md-check doc-md-focus" type="button" role="checkbox" aria-checked="${node.on}"${node.on ? " data-on" : ""}></button></div>`;
  return `<div class="doc-md-cell" data-col="value" data-type="${node.type}"><span class="doc-md-text doc-md-focus"${EDITABLE}${node.multiline ? " data-multiline" : ""}>${changedWords(marks, node, node.type === "empty" ? "" : node.text ?? "")}</span></div>`;
}

function rowHTML(model, row, ui, readonly, marks = null) {
  if (row.kind === "gone") {
    const node = row.node;
    const value = isGroup(node) ? summaryOf(node) : shortOf(node);
    return `<div class="doc-md-row" data-gone aria-label="${esc(t("已删除：{0}", node.key ?? value))}"><div class="doc-md-cell" data-col="key" data-readonly style="--lead:${leadWidth(row.lead)}px">${leadHTML(row.lead)}<span class="doc-md-gone-words">${esc(node.key ?? "")}</span></div><div class="doc-md-cell" data-col="value" data-readonly><span class="doc-md-gone-words">${esc(value)}</span></div></div>`;
  }
  if (row.kind === "comment") return `<div class="doc-md-row" data-comment data-line="${row.line}"><div class="doc-md-cell" data-col="note" data-tip="${esc(why("comment"))}">${esc(row.text)}</div></div>`;
  if (row.kind === "pending") {
    const pending = ui.pending;
    const lead = `style="--lead:${leadWidth(pending.lead)}px">${leadHTML(pending.lead)}`;
    const key = pending.kind === "item"
      ? `<div class="doc-md-cell" data-col="key" data-readonly ${lead}</div>`
      : `<div class="doc-md-cell" data-col="key" ${lead}<span class="doc-md-text doc-md-focus"${EDITABLE} data-placeholder="${esc(t("属性名"))}">${esc(pending.key)}</span></div>`;
    return `<div class="doc-md-row" data-line="pending"${pending.invalid ? " data-invalid" : ""}>${key}<div class="doc-md-cell" data-col="value" data-type="empty"><span class="doc-md-text doc-md-focus"${EDITABLE}${pending.kind === "item" ? ` data-placeholder="${esc(t("值"))}"` : ""}>${esc(pending.value)}</span></div></div>`;
  }
  const node = row.node;
  const locked = Boolean(model.locked) || readonly;
  const keyOk = !locked && !row.inherited && node.kind === "entry" && !node.keyless;
  const mark = markOf(marks, node);
  const keyWords = mark?.kind === "changed" && typeof mark.key === "string" ? wordsHTML(mark.key, node.key, marks) : esc(node.key);
  const keyText = node.kind === "entry" ? `<span class="doc-md-text${keyOk ? " doc-md-focus" : ""}"${keyOk ? EDITABLE : ""}>${keyWords}</span>` : "";
  // Its mark: added (its fill), changed (its bar; its words marked), inner (a folded key over what changed: its bar).
  const marked = mark && marks.green && (mark.kind !== "inner" || row.folded) ? ` data-diff="${mark.kind}"` : "";
  const first = row.first ? ` data-first="${row.first.item.line}:${row.first.item.col}:${row.first.step}"` : "";
  const grip = locked || row.inherited ? "" : `<button class="doc-md-grip" type="button" tabindex="-1" aria-label="${esc(t("这一项的菜单"))}" aria-haspopup="menu" aria-expanded="false"><i>${DOTS}</i></button>`;
  return `<div class="doc-md-row" data-line="${node.line}" data-at="${node.col}" data-lead="${esc(row.lead.join(","))}"${first}${marked}>${grip}<div class="doc-md-cell" data-col="key"${keyOk ? "" : " data-readonly"} style="--lead:${leadWidth(row.lead)}px">${leadHTML(row.lead)}${keyText}</div>${valueHTML(model, row, readonly, marks)}</div>`;
}

/**
 * The table, its rows and its foot (添加属性 and 收起; a locked front matter's reason in place of 添加属性). `marks`: what
 * someone else changed under review (above), null for none.
 */
/** The last property of the table (of the top level, the title not among them), which "−" deletes; null for none. */
export const lastProperty = (model) => [...(model?.top?.members ?? [])].reverse().find((node) => !isTitle(node)) ?? null;

export function tableHTML(model, ui, readonly = false, marks = null) {
  // Under the last row (md-page-top, 2026-12-13, the reader's words): in the key column "+" (a row at the end) and "−" (the
  // last property deleted: none while there is no property, its why while another refers to it), in the value column 收起,
  // its words where the values' are. A front matter the table only shows whole: why, across both, 收起 under it.
  const last = lastProperty(model);
  const less = last ? `<button class="doc-md-less" type="button" aria-label="${esc(t("删除最后一个属性"))}" data-tip="${esc(last.referenced ? why("referenced") : t("删除最后一个属性"))}"${last.referenced ? " aria-disabled=\"true\"" : ""}>${MINUS}</button>` : "";
  const keys = model.locked || readonly ? "" : `<button class="doc-md-add" type="button" aria-label="${esc(t("添加属性"))}" data-tip="${esc(t("添加属性"))}">${PLUS}</button>${less}`;
  const locked = model.locked ? `<span class="doc-md-locked">${esc(why("locked"))}</span>` : "";
  const rows = tableRows(model, ui);
  if (marks?.red) placeGhosts(rows, model, marks);
  return `<div class="doc-md-table" role="grid" aria-label="${esc(t("属性"))}">${rows.map((row) => rowHTML(model, row, ui, readonly, marks)).join("")}${locked}<div class="doc-md-foot"><span class="doc-md-keys">${keys}</span><button class="doc-md-fold" type="button">${esc(t("收起"))}</button></div></div>`;
}
