// What the layouts of cards share (a board, a wall of cards, a list, a calendar): a record's card (its title, the
// values the view shows, its ··· where the page takes edits; a board's laid out its own way), the round + at the end
// of a list or a wall of cards (shown as the pointer comes near), and the click a drag ends with swallowed.
import { getValue, isEmpty, isRowDone, titleOf } from "../../../../shared/grid/types.mjs";
import { bodyOf } from "../../../../shared/database.mjs";
import { PROVISIONAL } from "../../../../shared/provisional.mjs";
import { h } from "../../../../shared/grid/dom.mjs";
import { icon, typeIcon } from "../../../../shared/grid/icons.mjs";
import { valueView, visibleProps } from "../../../../shared/grid/values.mjs";
import { w } from "../words.js";

/** The columns a card of `view` shows besides its title, in their order: none hidden, no notes. */
export const cardProps = (store, view) => visibleProps(store.doc.props, view.hidden ?? []);

/** The end of a list, a board's column, a wall of cards: a round + shows as the pointer comes near, a new record. */
export function endPlus(store, onAdd, title = w("新建")) {
  if (!store.editable) return null;
  return h("div", { class: "end-zone" }, h("button", { type: "button", class: "end-plus", "aria-label": title, "data-doc-tip": title, on: { click: onAdd } }, icon("plus", 14, { bold: 2.2 })));
}

/**
 * A record's card (a board's, a wall of cards'): pressed, the record opens; a right click and its ··· its menu where
 * the page takes edits. `onDown(event, card)`: a press on it (a board's drag).
 */
export function card(store, db, row, props, { onDown } = {}) {
  const shown = shownOn(store, row, props);
  return cardOf(store, db, row, onDown, shown.length ? h("div", { class: "card-props" }, shown.map((prop) => h("div", { class: `card-prop t-${prop.type}`, "data-doc-tip": prop.name },
    prop.type === "checkbox" ? h("span", { class: "card-prop-name" }, prop.name) : null,
    valueView(store, row, prop, "card")))) : null);
}

/**
 * A record's card on a board: its title; under it, in gray, its words (the text columns it shows, the records' notes
 * and its body's words where it has a body, in the columns' order, one after another, its body's where its notes
 * stand, else last: two lines at most, none where it has none; boardWords); then its options (a
 * single select's, a multi select's) on a line of their own, then under a hairline every other value it shows, each
 * a small icon and words in a lighter color: its column kind's icon, or the value's own picture where it draws one (a
 * box, with its column's name; a bar drawn as a ring, after the others at the line's right end; stars); a date late
 * in red, one due in orange. One rule for every column, none of its own.
 */
export function boardCard(store, db, row, props, { onDown } = {}) {
  const shown = shownOn(store, row, props);
  const words = wordsOf(store, row, shown);
  const tags = shown.filter((prop) => prop.type === "select" || prop.type === "multi");
  const desc = descOf(store, row, words);
  const meta = shown.filter((prop) => !tags.includes(prop) && !words.includes(prop)).map((prop) => {
    const view = valueView(store, row, prop, "board");
    if (!view) return null;
    const picture = view.matches(".cbox, .ring, .stars");
    const late = view.classList.contains("late") ? " late" : view.classList.contains("soon") ? " soon" : "";
    return h("span", { class: `card-meta-item t-${prop.type}${view.matches(".ring") ? " is-ring" : ""}${late}`, "data-doc-tip": prop.name },
      picture ? null : typeIcon(prop.type, 14), view, view.matches(".cbox") ? h("span", { class: "card-prop-name" }, prop.name) : null);
  }).filter(Boolean).sort((a, b) => a.classList.contains("is-ring") - b.classList.contains("is-ring"));
  return cardOf(store, db, row, onDown,
    desc,
    tags.length ? h("div", { class: "card-tags" }, tags.map((prop) => h("span", { class: "card-tag", "data-doc-tip": prop.name }, valueView(store, row, prop, "board")))) : null,
    meta.length ? h("div", { class: "card-meta" }, meta) : null);
}

// The text columns a board's card shows under its title: those it shows, its notes where they say something.
const wordsOf = (store, row, shown) => store.doc.props.filter((prop) => prop.type === "text" && (prop.notes ? !isEmpty(getValue(row, prop, store.byId)) : shown.includes(prop)));

// Its gray words (words: wordsOf), its body's among them where its notes stand (else last), or null where it has none.
function descOf(store, row, words) {
  const parts = words.map((prop) => ({ tip: prop.name, said: String(getValue(row, prop, store.byId)) }));
  const body = bodyWords(store, row);
  if (body) {
    const order = store.doc.props;
    const notes = order.findIndex((prop) => prop.notes);
    parts.splice(notes < 0 ? parts.length : words.filter((prop) => order.indexOf(prop) <= notes).length, 0, { tip: w("正文"), said: body });
  }
  return parts.length ? h("div", { class: "card-desc" }, parts.flatMap((part, at) => [at ? h("span", { class: "card-desc-gap", "aria-hidden": "true" }, " · ") : null, h("span", { "data-doc-tip": part.tip }, part.said)]).filter(Boolean)) : null;
}

/**
 * The gray words under a board's card's title as they are now (its body typed in, its notes taken into its body):
 * drawn again in `node` (its card, boardCard's) where they changed. Whether they did.
 */
export function boardWords(store, node, row, props) {
  const desc = descOf(store, row, wordsOf(store, row, shownOn(store, row, props)));
  const was = node.querySelector(":scope > .card-desc");
  if ((was?.textContent ?? null) === (desc?.textContent ?? null)) return false;
  if (was && desc) was.replaceWith(desc);
  else if (was) was.remove();
  else node.querySelector(":scope > .card-title").after(desc);
  return true;
}

// What stands for no words of a body: what a reader is not shown (a script, a formula's MathML, what is hidden).
const UNSAID = 'script, style, template, [aria-hidden="true"], .katex-mathml, [hidden], [data-doc-dev]';
// The blocks whose words stand on a line of their own.
const LINE = "p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, td, th, figcaption, dt, dd, summary, div";
const MOST = 400; // characters of a body read: more than two lines of the widest card hold

/**
 * The words of record `row`'s body (its slot of the database's pages, src/shared/database.mjs bodyOf), a block a
 * line, as a reader reads them; none where it has no body, nor before its first word (a body the page made for it,
 * PROVISIONAL: its notes stand for it then).
 */
export function bodyWords(store, row) {
  const slot = bodyOf(store.host, row.id);
  if (!slot || slot.hasAttribute(PROVISIONAL)) return "";
  const unsaid = (node) => {
    for (let at = node; at && at !== slot; at = at.parentElement) if (at.matches(UNSAID)) return true;
    return false;
  };
  const lines = [];
  let block = null;
  let read = 0;
  const walker = document.createTreeWalker(slot, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node && read < MOST; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || unsaid(parent)) continue;
    const line = parent.closest(LINE);
    if (line !== block || !lines.length) {
      lines.push("");
      block = line;
    }
    lines[lines.length - 1] += node.data;
    read += node.data.length;
  }
  return lines.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

// The columns whose value a card shows: those not empty, a box always.
const shownOn = (store, row, props) => props.filter((prop) => prop.type === "checkbox" || !isEmpty(getValue(row, prop, store.byId)));

// A card of `parts` (what it shows under its title): pressed, its record opens (pressed again, it closes); its ··· and a right click its menu.
function cardOf(store, db, row, onDown, ...parts) {
  const done = isRowDone(row, store.doc.props);
  const { stale } = store.rowsOf();
  const title = titleOf(row, store.doc.props);
  const node = h("div", { class: `card${stale.has(row.id) ? " stale" : ""}`, "data-card": row.id },
    h("div", { class: `card-title${done ? " done" : ""}` }, title || h("span", { class: "muted" }, w("无标题"))),
    ...parts,
    store.editable ? h("button", { type: "button", class: "card-more", "aria-label": w("更多"), on: {
      mousedown: (event) => event.stopPropagation(),
      click: (event) => { event.stopPropagation(); db.openRowMenu(row.id, event.currentTarget); },
    } }, icon("more", 14)) : null);
  if (onDown) node.addEventListener("mousedown", (event) => onDown(event, node));
  node.addEventListener("click", () => db.pressRow(row.id));
  node.addEventListener("contextmenu", (event) => {
    if (!store.editable) return;
    event.preventDefault();
    db.openRowMenu(row.id, { left: event.clientX, top: event.clientY, right: event.clientX, bottom: event.clientY });
  });
  return node;
}

export const appOf = (node) => node?.closest?.(".doc-database-app") ?? null;

/** The click a drag ends with, which the browser sends after the release, swallowed. */
export function swallowClick() {
  const swallow = (event) => { event.stopPropagation(); event.preventDefault(); };
  addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => removeEventListener("click", swallow, { capture: true }), 0);
}
