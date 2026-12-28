import { t } from "../../../shared/i18n/index.mjs";
import { UI_ICONS } from "../../../shared/ui-icons.mjs";
import { besideCell } from "./field.mjs";
import { isFormula } from "./formula-words.mjs";
import { ROW } from "./style.mjs";

// The rule of the cell the keys are at, on the page (docs/folders.md "Editing a workbook", "The choices of a cell"; what a rule lets
// stand is the server's to say: src/server/sheet-rules.mjs):
//   - a cell with a list to choose from has a small mark at its right while it is the one selected;
//   - the mark, Alt+↓ or typing opens the list under the cell, Gallery's menu card: the focus stays in the cell's field (./field.mjs), so
//     an input method works in it as ever, what is typed narrows the list (not while it composes), ↑ ↓ PageUp PageDown go along it, Enter,
//     Tab or a press takes one; Alt+↑ puts the list away, Esc the field with it, the cell as it was. Its rows are drawn as they come into
//     view, however many there are;
//   - where nothing but the list is taken, what is typed has its entry lit (the very words, else the first that begins with them, else
//     that has them), so that Enter takes it; a number lights its very own alone (5 is never 15). Else nothing is lit until ↓: Enter
//     writes the words typed;
//   - a formula typed has no list: what its words may mean stands there (./formula.mjs), and its keys are its own;
//   - words that are surely on no such list are said so under the field, which stays (`unlisted`); what is not sure goes to the server;
//   - the workbook's own words for the cell chosen (its title, its text) stand beside it.

const LINE = 28; // a row's height (px): Gallery's menus'
const LINES = 9; // the rows of a list before it scrolls
const PAD = 5; // the card's room round them (--ge-card-pad)
const WIDE = { least: 140, most: 420 };
const MARK = 22; // the mark's side (px)
const AFTER = 90; // ms the keys rest on a cell before it is asked of (acts.mjs asks at 60: the same question)
const WAITED = 250; // ms before a list on its way is said to be
const KEPT = 12; // the lists kept

export const CHOICES_STYLE = `
  .sv-choose { position: fixed; z-index: 5; display: flex; align-items: center; justify-content: center; width: ${MARK}px; height: ${MARK}px; padding: 0; border: 0; border-radius: var(--ge-r-ctl); box-shadow: none;
    background: linear-gradient(var(--ge-hover), var(--ge-hover)) var(--sv-page); color: var(--ge-ico); cursor: pointer; }
  .sv-choose[hidden] { display: none; }
  .sv-choose svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .sv-choose:hover, .sv-choose:active, .sv-choose[aria-expanded="true"] { background: linear-gradient(var(--ge-press), var(--ge-press)) var(--sv-page); }
  .sv-choices { position: fixed; z-index: 8; overflow: hidden; border-radius: var(--ge-r-card); background: var(--ge-bg); color: var(--ge-tx); box-shadow: var(--ge-shadow-card); font-size: 14px; line-height: 1.2; user-select: none; }
  .sv-choices[hidden] { display: none; }
  .sv-choices-list { position: relative; overflow: hidden auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--ge-line-strong) transparent; }
  .sv-choices-list[hidden] { display: none; }
  .sv-choices-row { position: absolute; left: ${PAD}px; right: ${PAD}px; display: flex; align-items: center; gap: 8px; height: ${LINE}px; padding: 0 9px; border-radius: var(--ge-r-row); cursor: pointer; }
  .sv-choices-row > span { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
  .sv-choices-row[aria-selected="true"] { background: var(--ge-hover-row); }
  .sv-choices-row:active { background: var(--ge-press); }
  .sv-choices-row svg { flex: none; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; stroke-linejoin: round; }
  .sv-choices-note { padding: 7px 14px 8px; color: var(--ge-tx2); font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
  .sv-choices-note[hidden] { display: none; }
  /* More rows past the card's edge: they fade there, as a menu's. */
  .sv-choices::after { content: ""; position: absolute; left: 0; right: 0; bottom: var(--sv-choices-foot, 0px); height: 24px; background: linear-gradient(to bottom, transparent, var(--ge-bg)); opacity: 0; pointer-events: none; }
  .sv-choices[data-more]::after { opacity: 1; }
  .sv-hint { position: fixed; z-index: 6; width: max-content; max-width: min(300px, calc(100vw - 16px)); max-height: 40vh; overflow: hidden; padding: 6px 10px; border-radius: var(--ge-r-card); background: var(--ge-bg); color: var(--ge-tx2);
    box-shadow: var(--ge-shadow-card); font-size: 13px; line-height: 20px; white-space: pre-wrap; overflow-wrap: anywhere; pointer-events: none; }
  .sv-hint > b { display: block; color: var(--ge-tx); font-weight: 600; }
  .sv-hint[hidden], .sv-hint > b[hidden], .sv-hint > span[hidden] { display: none; }
`;

const icon = ({ box, body }) => `<svg viewBox="0 0 ${box} ${box}" aria-hidden="true">${body}</svg>`;
const folded = (words) => words.trim().toLowerCase();
const NUMBERISH = /^[\s\d.,%+\-/:¥$€£()]+$/;

/** The answer's entries as they are looked through: { version, strict, total, whole, shown, words, folds }. */
export function listOf({ version, strict, total, items }) {
  const shown = items.map((each) => (typeof each === "string" ? each : each[0]));
  return { version, strict, total, whole: items.length === total, shown, words: items.map((each) => (typeof each === "string" ? each : each[1])), folds: shown.map(folded) };
}
/** The entries `typed` narrows the list to: { rows (their places in it), lit (the row Enter takes, -1: none) }. */
export function narrowed(list, typed) {
  const words = folded(typed);
  if (!words) return { rows: list.folds.map((_, at) => at), lit: -1 };
  const rows = [];
  let [very, begins] = [-1, -1];
  for (let at = 0; at < list.folds.length; at += 1) {
    const found = list.folds[at].indexOf(words);
    if (found < 0) continue;
    if (very < 0 && list.folds[at] === words) very = rows.length;
    if (begins < 0 && found === 0) begins = rows.length;
    rows.push(at);
  }
  const lit = very >= 0 ? very : !list.strict || NUMBERISH.test(words) || !rows.length ? -1 : Math.max(0, begins);
  return { rows, lit };
}
/** Whether `typed` is surely on no entry of a list that takes nothing else: plain words (a number, a date may be one written otherwise). */
export function surelyNot(list, typed) {
  if (!list?.strict || !list.whole || !folded(typed) || /[\d=＝']/.test(typed) || /^\s*(true|false|#)/i.test(typed)) return false;
  return !list.folds.includes(folded(typed));
}

/**
 * The mark, the list and the hint, in `root` (fixed). `field` (./field.mjs), `acts` (./acts.mjs), `ask(op)` the server's answer, `order`
 * the reader's date order, `version()` the page's; `cellNow()` the cell's box in the window (null: out of view), `areaNow()` the cells'
 * view, `cardNow()` the cell's card's (null: none), `said()` the sentence at the cell (./field.mjs createSaid), which stands on the list's
 * other side; `settled()` whether every change of the page's is in the file (one on its way may be of a list); `editable()`;
 * `hushWords()` what is offered for a formula's word away.
 */
export function createChoices({ root, field, acts, ask, order, version, cellNow, areaNow, cardNow, said, settled, editable, hushWords = () => {} }) {
  const make = (tag, name) => Object.assign(document.createElement(tag), { className: name, hidden: true });
  const mark = make("button", "sv-choose");
  mark.type = "button";
  mark.tabIndex = -1;
  mark.innerHTML = icon(UI_ICONS.chevronDown);
  mark.setAttribute("aria-label", t("从清单里选"));
  mark.setAttribute("aria-haspopup", "listbox");
  const card = make("div", "sv-choices");
  const scroller = make("div", "sv-choices-list");
  scroller.id = "sv-choices";
  scroller.setAttribute("role", "listbox");
  scroller.setAttribute("aria-label", t("可以选的内容"));
  const spacer = document.createElement("div");
  const note = make("div", "sv-choices-note");
  scroller.append(spacer);
  card.append(scroller, note);
  const hint = make("div", "sv-hint");
  hint.setAttribute("role", "note");
  hint.append(document.createElement("b"), document.createElement("span"));
  for (const node of [mark, card]) node.dataset.keepPopovers = ""; // (a press on them is none outside the grid: the cell stays chosen)
  root.append(mark, card, hint);

  let at = null; // the cell selected: { sheet, r, c, d, p }
  let rule = null; // what the server says of it: { choices, strict, hint, code }
  let resting = 0;
  let open = null; // the list open: { mine (the field's cell), key, list, rows, lit, pick (by the mark, not typed yet), wide, current }
  const lists = new Map(); // key → a list (listOf)
  const coming = new Map(); // key → a promise of it

  // ---------- the cell ----------
  const same = (a, b) => Boolean(a && b) && a.sheet === b.sheet && a.r === b.r && a.c === b.c;
  function ruleOf(answer) {
    return answer?.ok && !answer.why && answer.rule ? { ...answer.rule, code: answer.code } : null;
  }
  /** The keys came to `cell` ({ sheet, r, c, d, p }), or to none it is about (null). */
  function moved(cell) {
    clearTimeout(resting);
    if (!same(cell, at)) rule = null;
    at = cell && editable() ? cell : null;
    place();
    if (!at) return;
    resting = setTimeout(() => {
      const mine = at;
      void acts().askReady(mine).then((answer) => {
        if (!same(mine, at)) return;
        rule = ruleOf(answer);
        place();
      });
    }, AFTER);
  }

  // ---------- its list ----------
  const keyOf = (cell, { choices, code }) => `${cell.sheet}|${choices}|${code}`;
  // The list of a cell: the one kept at once (an older one of the file's too, read anew meanwhile), else as it comes.
  function listFor(cell, its) {
    const key = keyOf(cell, its);
    const known = lists.get(key);
    if (known?.version === version()) return { key, known, coming: null };
    if (!coming.has(key)) {
      coming.set(key, ask({ kind: "choices", sheet: cell.sheet, r: cell.r, c: cell.c, order }).then((answer) => {
        if (!answer?.ok) return null;
        const list = listOf(answer);
        lists.delete(key);
        lists.set(key, list);
        if (lists.size > KEPT) lists.delete(lists.keys().next().value);
        return list;
      }).catch(() => null).finally(() => coming.delete(key)));
    }
    return { key, known, coming: coming.get(key) };
  }

  function show(mine, its, { pick }) {
    hushWords();
    const { key, known, coming: later } = listFor(mine, its);
    open = { mine, key, list: known ?? null, rows: [], lit: -1, pick, wide: 0, late: false, current: pick ? folded(field.words) : null };
    const own = open;
    if (later) {
      setTimeout(() => {
        if (open !== own || own.list) return;
        own.late = true;
        draw();
      }, WAITED);
      void later.then((list) => {
        if (open !== own) return;
        if (!list) return void (own.list || hide());
        own.list = list;
        own.wide = 0;
        narrow();
      });
    }
    narrow();
  }
  function hide() {
    if (!open) return false;
    open = null;
    card.hidden = true;
    for (const name of ["aria-expanded", "aria-controls", "aria-activedescendant", "role"]) field.element.removeAttribute(name);
    place();
    return true;
  }
  // What the field holds narrows the list; opened by the mark, all of it until something is typed.
  function narrow() {
    if (!open) return;
    if (open.list) {
      const found = narrowed(open.list, open.pick ? "" : field.words);
      if (open.pick) found.lit = open.list.folds.indexOf(open.current);
      Object.assign(open, found);
      scroller.scrollTop = 0;
    }
    draw();
    if (open.lit > 0) reveal(open.lit);
  }

  // ---------- drawn ----------
  const drawn = new Map(); // a row's place among those shown → its element
  function noteOf() {
    const { list, rows, late } = open;
    if (!list) return late ? t("正在读…") : "";
    if (!list.total) return t("清单是空的");
    if (!rows.length) return list.strict ? t("清单里没有「{0}」", cut(field.words)) : t("清单里没有，按 Enter 照写");
    return list.whole ? "" : t("清单太长，只列了前 {0} 个", list.shown.length.toLocaleString());
  }
  function draw() {
    if (!open) return;
    const words = noteOf();
    const { list, rows } = open;
    if (!words && !rows.length) return void (card.hidden = true);
    card.hidden = false;
    note.hidden = !words;
    note.textContent = words;
    scroller.hidden = !rows.length;
    if (list && !open.wide) open.wide = widthOf(list);
    const box = field.box();
    card.style.width = `${Math.round(Math.min(Math.max(open.wide || 0, WIDE.least, Math.min(box.width, WIDE.most)), innerWidth - 16))}px`;
    const lines = Math.min(rows.length, LINES);
    scroller.style.height = `${rows.length ? lines * LINE + 2 * PAD : 0}px`;
    spacer.style.height = `${rows.length * LINE + 2 * PAD}px`;
    drawRows();
    place();
    field.element.setAttribute("role", "combobox");
    field.element.setAttribute("aria-expanded", "true");
    field.element.setAttribute("aria-controls", scroller.id);
  }
  function drawRows() {
    if (!open?.list) return;
    const { list, rows, lit } = open;
    const first = Math.max(0, Math.floor((scroller.scrollTop - PAD) / LINE) - 3);
    const last = Math.min(rows.length - 1, first + LINES + 7);
    for (const [row, node] of drawn) {
      if (row >= first && row <= last) continue;
      node.remove();
      drawn.delete(row);
    }
    for (let row = first; row <= last; row += 1) {
      let node = drawn.get(row);
      if (!node) {
        node = document.createElement("div");
        node.className = "sv-choices-row";
        node.setAttribute("role", "option");
        node.id = `sv-choice-${row}`;
        node.dataset.row = row;
        node.style.top = `${PAD + row * LINE}px`;
        node.append(document.createElement("span"));
        drawn.set(row, node);
        scroller.append(node);
      }
      const words = list.shown[rows[row]];
      if (node.firstChild.textContent !== words) {
        node.firstChild.textContent = words;
        node.title = words.length > 24 ? words : "";
      }
      const now = open.pick && list.folds[rows[row]] === open.current && open.current !== "";
      if (now !== Boolean(node.querySelector("svg"))) now ? node.insertAdjacentHTML("beforeend", icon(UI_ICONS.check)) : node.querySelector("svg").remove();
      node.setAttribute("aria-selected", String(row === lit));
      node.setAttribute("aria-setsize", rows.length);
      node.setAttribute("aria-posinset", row + 1);
    }
    if (lit >= 0) field.element.setAttribute("aria-activedescendant", `sv-choice-${lit}`);
    else field.element.removeAttribute("aria-activedescendant");
    card.toggleAttribute("data-more", scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2);
  }
  // As wide as its longest entry (of the ones that look the longest: a list may have thousands).
  function widthOf(list) {
    const long = (words) => {
      let sum = 0;
      for (let i = 0; i < words.length && i < 80; i += 1) sum += words.charCodeAt(i) > 0x2e7f ? 2 : 1;
      return sum;
    };
    const top = list.shown.map((words) => [long(words), words]).sort((a, b) => b[0] - a[0]).slice(0, 4);
    const ruler = document.createElement("span");
    ruler.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
    card.append(ruler);
    let wide = 0;
    for (const [, words] of top) {
      ruler.textContent = words;
      wide = Math.max(wide, ruler.getBoundingClientRect().width);
    }
    ruler.remove();
    return Math.min(WIDE.most, Math.ceil(wide) + 2 * PAD + 18 + 26); // (its padding; the ✓ or the scrollbar)
  }
  function reveal(row) {
    const top = PAD + row * LINE;
    const room = scroller.clientHeight;
    if (top - LINE < scroller.scrollTop) scroller.scrollTop = Math.max(0, top - LINE - PAD);
    else if (top + 2 * LINE > scroller.scrollTop + room) scroller.scrollTop = top + 2 * LINE + PAD - room;
    drawRows();
  }
  function light(row) {
    open.lit = row;
    reveal(row);
  }

  // Where the mark, the list and the hint stand now.
  function place() {
    const box = field.open ? field.box() : cellNow();
    const area = areaNow();
    const seen = Boolean(box && at) && box.bottom > area.top && box.top < area.bottom;
    mark.hidden = !(seen && rule?.choices);
    mark.setAttribute("aria-expanded", String(Boolean(open)));
    if (!mark.hidden) {
      const right = box.right + 2 + MARK <= area.right;
      mark.style.left = `${Math.round(right ? box.right + 2 : box.right - MARK - 3)}px`;
      mark.style.top = `${Math.round(Math.max(box.bottom - ROW, Math.min(box.top, box.bottom - ROW)) + (ROW - 1 - MARK) / 2)}px`;
    }
    if (!card.hidden && open) {
      const under = field.box();
      const [tall, wide] = [card.offsetHeight, card.offsetWidth];
      const down = under.bottom + 4 + tall <= innerHeight - 8 || under.top - 4 - tall < 8;
      card.style.left = `${Math.round(Math.max(8, Math.min(under.left, innerWidth - wide - 8)))}px`;
      card.style.top = `${Math.round(down ? Math.min(under.bottom + 4, innerHeight - tall - 8) : under.top - 4 - tall)}px`;
      card.style.setProperty("--sv-choices-foot", `${note.hidden ? 0 : note.offsetHeight}px`);
    }
    said().place();
    hint.hidden = !(seen && rule?.hint && !open && !said().shown);
    if (!hint.hidden) {
      const [title, text] = hint.children;
      title.textContent = rule.hint.title;
      title.hidden = !rule.hint.title;
      text.textContent = rule.hint.text;
      text.hidden = !rule.hint.text;
      besideCell(hint, { at: box, view: area, card: cardNow() });
    }
  }

  // ---------- the hand ----------
  /** Row `row` of the list taken: its words the cell's, the keys going on as `how` and `move` say. */
  function take(row, how, move) {
    const words = open.list.words[open.rows[row]];
    hide();
    field.set(words);
    acts().done(how, move);
  }
  /** The list of the cell the keys are at, opened without anything typed (the mark, Alt+↓). False: it has none. */
  function choose() {
    if (!at || (rule && !rule.choices)) return false;
    if (rule === null && resting === 0) return false;
    const cell = at;
    void acts().askReady(cell).then((answer) => {
      const its = ruleOf(answer);
      if (!same(cell, at) || !its?.choices || acts().now) return;
      rule = its;
      acts().open(cell.d, cell.p);
      if (!acts().now) return;
      field.element.select();
      show(acts().now, its, { pick: true });
    });
    return true;
  }
  mark.addEventListener("mousedown", (event) => {
    event.preventDefault(); // (the focus stays where it is)
    if (event.button !== 0) return;
    if (open) return void hide();
    if (!acts().now) return void choose();
    const its = ruleOf(acts().now.known);
    if (its?.choices) show(acts().now, its, { pick: true });
  });
  card.addEventListener("mousedown", (event) => event.preventDefault());
  card.addEventListener("click", (event) => {
    const row = event.target.closest(".sv-choices-row");
    if (row && open) take(Number(row.dataset.row), "enter", null);
  });
  let pointer = "";
  card.addEventListener("pointermove", (event) => {
    const row = event.target.closest(".sv-choices-row");
    const where = `${event.clientX}:${event.clientY}`;
    if (!row || !open || where === pointer) return; // (the list moved under a still pointer)
    pointer = where;
    open.lit = Number(row.dataset.row);
    drawRows();
  });
  scroller.addEventListener("scroll", () => drawRows(), { passive: true });
  field.element.addEventListener("compositionend", () => setTimeout(typed));

  /** The field's words changed. */
  function typed() {
    if (!field.open || field.composing()) return;
    if (isFormula(field.words) && acts().now?.known?.code !== "@") return void (hide() || place());
    if (open) {
      open.pick = false;
      return narrow();
    }
    const mine = acts().now;
    const its = ruleOf(mine?.known);
    if (its?.choices) show(mine, its, { pick: false });
    else place();
  }
  return {
    moved, place, choose, typed,
    /** A cell's field opened (`mine`: acts.mjs' own, `mine.typed` by typing): its list with it, once it is known to have one. */
    opened(mine) {
      place();
      if (!mine.typed) return;
      if (mine.known) return typed();
      void mine.asked?.then(() => {
        if (acts().now === mine && !open) typed();
      });
    },
    closed: hide,
    /** A key in the field: whether it was the list's. */
    key(event) {
      const mod = event.ctrlKey || event.metaKey;
      const { key } = event;
      const taken = () => {
        event.preventDefault();
        return true;
      };
      if (event.altKey && !mod && (key === "ArrowDown" || key === "ArrowUp")) {
        if (key === "ArrowUp") return open ? (hide(), taken()) : false;
        const its = ruleOf(acts().now?.known);
        if (!its?.choices) return false;
        if (!open) show(acts().now, its, { pick: true });
        return taken();
      }
      if (!open || mod || event.altKey) return false;
      const { rows, lit, pick } = open;
      if (key === "Enter") {
        if (lit >= 0) take(lit, "enter", pick ? null : [event.shiftKey ? -1 : 1, 0]);
        else if (pick) acts().done("enter", null);
        else return false;
        return taken();
      }
      if (key === "Tab" && lit >= 0) {
        take(lit, "tab", [0, event.shiftKey ? -1 : 1]);
        return taken();
      }
      if (event.shiftKey || !rows.length) return false;
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: LINES - 1, PageUp: 1 - LINES }[key];
      if (!step) return false;
      if (lit < 0) light(step > 0 ? 0 : rows.length - 1);
      else light(Math.abs(step) === 1 ? (lit + step + rows.length) % rows.length : Math.max(0, Math.min(rows.length - 1, lit + step)));
      return taken();
    },
    /** Why `words` cannot stand in `mine` (the field's cell), as far as its list says so for sure; null: the server is to be asked. */
    unlisted(mine, words) {
      const its = ruleOf(mine.known);
      const list = its?.choices && its.strict ? lists.get(keyOf(mine, its)) : null;
      if (list?.version !== version() || !settled() || !surelyNot(list, words)) return null;
      if (open && !open.rows.length) hide(); // (it says no more than this)
      return t("清单里没有「{0}」", cut(words));
    },
    /** Where the list stands (null: none does). */
    get box() {
      return open && !card.hidden ? card.getBoundingClientRect() : null;
    },
    get open() {
      return Boolean(open);
    },
  };
}
const cut = (words) => {
  const one = words.trim().replace(/\s+/g, " ");
  return one.length > 24 ? `${one.slice(0, 23)}…` : one;
};
