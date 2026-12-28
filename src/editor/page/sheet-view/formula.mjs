import { t } from "../../../shared/i18n/index.mjs";
import { edgeScroll } from "../../../shared/grid/edge-scroll.mjs";
import { TONES } from "./colours.mjs";
import { aboutFunctions } from "./formula-about.mjs";
import { addressText, isFormula, nextFixed, offersOf, piecesOf, roomAt, tonesOf, wordAt } from "./formula-words.mjs";
import { grownToMerges, isMerged, mergeAt, placeFrom, quoteSheet, upTo } from "./map.mjs";
import { HEAD } from "./style.mjs";

// A formula typed into a cell (docs/folders.md "Editing a workbook", "A formula typed"), in the cell's own field (./field.mjs), as Excel
// has it, without its bar:
//   - each address in it has a colour, and the cells it says a frame of that colour on the sheet (the sheet shown: another's have none);
//   - where a cell belongs (after "=", a sign, a bracket, a comma), a press on one puts its address in, a drag an area's, a press on the
//     letters or the numbers a whole column's or row's; another press, or Shift and a press, changes the one just put in; so do the arrows
//     while they are not the text's (a cell typed into anew). F4 turns the $ of the address at the caret. The tab of another sheet puts its
//     name in, its cells to be typed. Where none belongs, the press ends the field, as anywhere;
//   - a word begun has what it may mean under the cell, Gallery's menu card: Excel's functions (what the common ones do beside them, and
//     found by those words too), the workbook's names, tables, their columns, its sheets. ↑ ↓ go along it, Tab or Enter takes one, a press
//     too; Esc puts it away. Enter ends the formula where the word is whole already.
// What is a formula, and what is wrong with one, the server says (./acts.mjs asks it before the field goes).

const LINES = 8; // the rows of the card before it scrolls
const LINE = 28;

export const FORMULA_STYLE = `
  /* (its words in the field: on a cell that stands on a colour, one that reads there: ./colours.mjs tint) */
${TONES.map(([light, dark], tone) => `  .sv-tone-${tone} { --sv-tone: light-dark(#${light}, #${dark}); --sv-tone-ink: var(--sv-u${tone}, var(--sv-tone)); }`).join("\n")}
  /* The words of a formula in the field: drawn over the field's own, those then unseen but for their caret and selection (field.mjs ink). */
  .sv-field.inked { color: transparent; }
  .sv-field-ink { position: absolute; box-sizing: border-box; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; pointer-events: none; font: inherit; line-height: inherit; font-variant-numeric: tabular-nums; color: var(--sv-ink, var(--ge-tx)); padding: 0 6px; }
  .sv-field-ink[hidden] { display: none; }
  .sv-field-ink > span { color: var(--sv-tone-ink); }
  .sv-ref { position: absolute; z-index: 2; box-sizing: border-box; border: 2px solid var(--sv-tone); background: color-mix(in srgb, var(--sv-tone) 8%, transparent); pointer-events: none; }
  .sv-ref.open-top { border-top: 0; }
  .sv-ref.open-bottom { border-bottom: 0; }
  .sv-ref.open-left { border-left: 0; }
  .sv-ref.open-right { border-right: 0; }
  .sv-offers { position: fixed; z-index: 8; box-sizing: border-box; width: max-content; min-width: 180px; max-width: min(420px, calc(100vw - 16px)); max-height: ${LINES * LINE + 10}px; overflow: hidden auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--ge-line-strong) transparent;
    padding: 5px; border-radius: var(--ge-r-card); background: var(--ge-bg); color: var(--ge-tx); box-shadow: var(--ge-shadow-card); font-size: 13px; line-height: 20px; user-select: none; }
  .sv-offers[hidden] { display: none; }
  .sv-offer { display: flex; align-items: center; gap: 16px; height: ${LINE}px; padding: 0 9px; border-radius: var(--ge-r-row); white-space: nowrap; cursor: pointer; }
  .sv-offer > b { flex: none; max-width: 240px; overflow: hidden; text-overflow: ellipsis; font-weight: 400; }
  .sv-offer > span { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; text-align: right; color: var(--ge-tx3); font-size: 12.5px; }
  .sv-offer[aria-selected="true"] { background: var(--ge-hover-row); }
  .sv-offer:active { background: var(--ge-press); }
`;

/**
 * `root` where the card goes, `stage` and `scroll` the grid's, `field` (./field.mjs), `grid` (./grid.mjs). `model`: now() (the cell the field
 * is over: { sheet, r, c, d, p, known }), geometry(), places(), rowNumber(d), rowPlaces() (the sheet's own rows that are here: a Map row → place),
 * sheets() (the names of those shown), called(name) (what the sheet of that name is to be called, renamed and not in the file yet), areaNow() (the cells' view in the window), ask(op) the server's answer, say(words) a sentence at the cell, seen() (a number, another
 * once the file was read again).
 */
export function createFormulas({ root, stage, scroll, field, grid, model }) {
  const about = aboutFunctions();
  let words = null; // the formula drawn, null: none is typed
  let refs = []; // its addresses, coloured
  let frames = [];
  let picked = null; // the address put in last by a press or the arrows: { at, end, from: { d, p }, to: { d, p }, lines }
  let putting = false;

  // ---------- its colours, and the frames on the sheet ----------
  const typing = () => field.open && isFormula(field.words) && !field.waiting && model.now()?.known?.code !== "@";
  /** What the field draws its words with: [[text, tone or null]…], or null: they are none of a formula. Asked at each change. */
  function ink(text) {
    const active = text !== null && typing();
    const now = active ? text : null;
    if (active && words === null) names(); // (asked for as a formula begins)
    if (now !== words) {
      words = now;
      refs = active ? tonesOf(piecesOf(text), TONES.length) : [];
      if (!putting) picked = null;
      if (!active) hide();
      frame();
    }
    if (!active) return null;
    const out = [];
    let from = 0;
    for (const { at, end, tone } of refs) {
      if (at > from) out.push([text.slice(from, at), null]);
      out.push([text.slice(at, end), tone]);
      from = end;
    }
    out.push([text.slice(from), null]);
    return out;
  }
  function frame() {
    const had = frames.length;
    const now = model.now();
    const seen = new Set();
    const own = now ? [now.sheet, model.called(now.sheet)].map((name) => name.toLowerCase()) : [];
    frames = !now ? [] : refs.filter(({ sheet, area }) => {
      const key = Object.values(area).join();
      return (sheet === null || own.includes(sheet.toLowerCase())) && !seen.has(key) && seen.add(key);
    }).map(({ area, tone }) => ({ area, tone }));
    if (had || frames.length) grid.paintSelection();
  }
  /** The frames to draw: [{ area (places: { top, left, bottom, right }), tone }] (the grid asks as it paints). */
  function framed() {
    if (!frames.length) return [];
    const g = model.geometry();
    let own = null;
    const out = [];
    for (const { area, tone } of frames) {
      const [left, right] = [placeFrom(g.list, area.c0), Math.min(g.list.length, upTo(g.list, area.c1)) - 1];
      let [top, bottom] = [Infinity, -1];
      const past = (r) => (r >= g.extentRows ? g.shownRows + (r - g.extentRows) : null); // (the rows after the sheet's own)
      if (area.r1 >= g.extentRows) bottom = Math.min(past(area.r1), g.rows - 1);
      if (area.r0 >= g.extentRows) top = past(area.r0);
      else {
        const whole = g.shownRows === g.extentRows;
        if (whole) [top, bottom] = [area.r0, bottom < 0 ? area.r1 : bottom];
        else for (const [r, d] of (own ??= model.rowPlaces())) if (r >= area.r0 && r <= area.r1) [top, bottom] = [Math.min(top, d), Math.max(bottom, d)];
      }
      if (top <= bottom && left <= right) out.push({ area: grownToMerges({ top, left, bottom, right }, model.places()), tone });
    }
    return out;
  }

  // ---------- an address put in ----------
  const columnAt = (p) => { const { list } = model.geometry(); return p < list.length ? list[p] : (list.at(-1) ?? -1) + (p - list.length + 1); };
  // What places `from` to `to` are to a formula (`lines` "rows", "cols": whole ones), or null: a row is not read yet.
  function textOf(from, to, lines) {
    const alone = from.d === to.d && from.p === to.p;
    const box = { top: Math.min(from.d, to.d), bottom: Math.max(from.d, to.d), left: Math.min(from.p, to.p), right: Math.max(from.p, to.p) };
    const merge = mergeAt(model.places(), from.d, from.p);
    if (!lines && merge && isMerged(merge) && (alone || (box.top >= merge.top && box.bottom <= merge.bottom && box.left >= merge.left && box.right <= merge.right))) {
      const [r, c] = merge.area;
      return addressText({ r0: r, c0: c, r1: r, c1: c });
    }
    const area = lines ? box : grownToMerges(box, model.places());
    const [r0, r1] = lines === "cols" ? [0, 1_048_575] : [model.rowNumber(area.top), model.rowNumber(area.bottom)];
    if (r0 === null || r1 === null) return null;
    return addressText(lines === "rows" ? { r0, r1, c0: 0, c1: 16_383 } : { r0, r1, c0: columnAt(area.left), c1: columnAt(area.right) });
  }
  function put(room, from, to, lines = null) {
    const text = textOf(from, to, lines);
    if (text === null) return;
    putting = true;
    if (field.words.slice(room.at, room.end) !== text) field.replace(room.at, room.end, text);
    putting = false;
    picked = { at: room.at, end: room.at + text.length, from, to, lines };
    hide();
  }
  /** Where an address may go now: in the place of the one just put in, or at the caret; null: nowhere. */
  function room() {
    if (!typing() || field.composing()) return null;
    const [start, end] = field.selection;
    if (picked && start === end && end === picked.end) return { at: picked.at, end: picked.end, again: true };
    return roomAt(field.words, start, end);
  }

  const inside = (x, y) => {
    const view = scroll.getBoundingClientRect();
    const g = model.geometry();
    return [Math.max(view.left + g.num + 1, Math.min(view.left + scroll.clientWidth - 2, x)), Math.max(view.top + HEAD + 1, Math.min(view.top + grid.viewHeight() - 2, y))];
  };
  let drag = null; // { room, from, lines, x, y }
  const follow = () => {
    if (!drag || !field.open) return let_();
    const hit = grid.surface.at(...inside(drag.x, drag.y));
    if (!hit || (picked && hit.r === picked.to.d && hit.c === picked.to.p)) return;
    put({ at: picked?.at ?? drag.room.at, end: picked?.end ?? drag.room.end }, drag.from, { d: hit.r, p: hit.c }, drag.lines);
  };
  const edges = edgeScroll(() => [{ el: scroll, axis: "y" }, { el: scroll, axis: "x" }], follow);
  const onMove = (event) => {
    if (!drag) return;
    if (!(event.buttons & 1)) return let_();
    Object.assign(drag, { x: event.clientX, y: event.clientY });
    edges.at(event.clientX, event.clientY);
    follow();
  };
  function let_() {
    drag = null;
    edges.stop();
    removeEventListener("mousemove", onMove, true);
    removeEventListener("mouseup", let_, true);
  }
  /** A press while the field is open: true where it put a cell's address in (and is nothing else then). */
  function press(event) {
    if (event.target.closest?.(".sv-offers")) return true;
    const tab = event.target.closest?.(".sv-tab");
    if (event.button !== 0 || !(tab || stage.contains(event.target))) return false;
    const at = room();
    if (!at) return false;
    if (tab) return ofSheet(event, tab, at);
    const head = event.target.closest(".sv-col, .sv-rownum");
    if (event.target.closest(".sv-corner")) return false;
    const hit = head ? { r: Number(head.dataset.d ?? 0), c: Number(head.dataset.p ?? 0) } : grid.surface.at(event.clientX, event.clientY);
    if (!hit || !Number.isInteger(hit.r) || !Number.isInteger(hit.c)) return false;
    event.preventDefault(); // (the caret stays in the field)
    event.stopImmediatePropagation();
    const lines = head ? (head.classList.contains("sv-col") ? "cols" : "rows") : null;
    const from = event.shiftKey && at.again && picked.lines === lines ? picked.from : { d: hit.r, p: hit.c };
    drag = { room: at, from, lines, x: event.clientX, y: event.clientY };
    put(at, from, { d: hit.r, p: hit.c }, lines);
    addEventListener("mousemove", onMove, true);
    addEventListener("mouseup", let_, true);
    return true;
  }
  // Another sheet's tab: its name put in (the sheet shown stays, the formula's own cell with it), its cells are typed after it.
  function ofSheet(event, tab, { at, end }) {
    const name = tab.textContent;
    event.preventDefault();
    event.stopImmediatePropagation();
    // (the click this press makes is none of the tab's)
    const none = (click) => { if (tab.contains(click.target)) click.stopImmediatePropagation(); };
    addEventListener("click", none, { capture: true, once: true });
    addEventListener("mousedown", () => removeEventListener("click", none, true), { capture: true, once: true });
    if (name === model.called(model.now().sheet)) return true;
    field.replace(at, end, `${quoteSheet(name)}!`);
    model.say(t("接着打「{0}」里的单元格，例如 B2:B9", name));
    return true;
  }
  // (Two presses on a cell are two presses: none opens the cell there while a formula takes its address.)
  stage.addEventListener("dblclick", (event) => { if (field.open && picked) event.stopImmediatePropagation(); }, true);

  // An arrow while the text does not have them: the cell beside the one put in last, or beside the formula's own.
  function step(event, [dr, dc]) {
    const at = room();
    if (!at) return false;
    const now = model.now();
    const start = at.again ? picked.to : { d: now.d, p: now.p };
    const { rows, columns } = grid.surface.size();
    const merge = mergeAt(model.places(), start.d, start.p);
    const to = {
      d: Math.max(0, Math.min(rows - 1, dr > 0 && merge ? merge.bottom + 1 : dr < 0 && merge ? merge.top - 1 : start.d + dr)),
      p: Math.max(0, Math.min(columns - 1, dc > 0 && merge ? merge.right + 1 : dc < 0 && merge ? merge.left - 1 : start.p + dc)),
    };
    put(at, event.shiftKey && at.again ? picked.from : to, to);
    grid.surface.reveal(to.d, to.p);
    return true;
  }

  // ---------- what a word may mean ----------
  const card = document.createElement("div");
  card.className = "sv-offers";
  card.hidden = true;
  card.id = "sv-offers";
  card.setAttribute("role", "listbox");
  card.setAttribute("aria-label", t("可以填的名字"));
  root.append(card);
  let offers = null; // { found, list, lit, moved }
  let known = null; // { seen, promise, answer }
  const KINDS = { name: t("名称"), table: t("表格"), sheet: t("工作表"), column: t("列") };

  function names() {
    if (known?.seen !== model.seen()) {
      const own = (known = { seen: model.seen(), answer: known?.answer ?? null });
      void model.ask({ kind: "names" }).then((answer) => {
        if (answer?.ok) own.answer = answer;
        else if (known === own) known = null;
        if (known === own && offers === null) look();
      });
    }
    return known.answer && { ...known.answer, sheets: model.sheets() };
  }
  function hide() {
    if (card.hidden) return false;
    offers = null;
    card.hidden = true;
    for (const name of ["aria-controls", "aria-activedescendant"]) field.element.removeAttribute(name);
    return true;
  }
  // The word at the caret looked up (typed just now: a caret moved shows nothing new).
  function look() {
    if (!typing() || field.composing()) return void hide();
    const all = names();
    const [start, end] = field.selection;
    const found = start === end ? wordAt(field.words, start) : null;
    const list = found && all && (found.word || found.table !== undefined) ? offersOf(found, all, about) : [];
    // (the one name there is, written whole: nothing to offer)
    if (!list.length || (list.length === 1 && list[0].kind !== "fn" && list[0].name === found.word)) return void hide();
    offers = { found, list, lit: found.ref ? -1 : 0, moved: false };
    draw();
  }
  function draw() {
    const { list } = offers;
    card.replaceChildren(...list.map((offer, index) => {
      const row = document.createElement("div");
      row.className = "sv-offer";
      row.id = `sv-offer-${index}`;
      row.dataset.at = index;
      row.setAttribute("role", "option");
      const [name, said] = [document.createElement("b"), document.createElement("span")];
      name.textContent = offer.name;
      said.textContent = offer.kind !== "fn" ? KINDS[offer.kind] : offer.ours ? offer.said : offer.said ? t("{0}，用 Excel 打开才算", offer.said) : t("用 Excel 打开才算");
      row.append(name, said);
      return row;
    }));
    card.hidden = false;
    card.scrollTop = 0;
    field.element.setAttribute("aria-controls", card.id);
    light();
    place();
  }
  function light() {
    for (const row of card.children) row.setAttribute("aria-selected", String(Number(row.dataset.at) === offers.lit));
    const row = card.children[offers.lit];
    if (row) field.element.setAttribute("aria-activedescendant", row.id);
    row?.scrollIntoView({ block: "nearest" });
  }
  function place() {
    if (card.hidden) return;
    const at = field.box();
    const view = model.areaNow();
    const { offsetWidth: wide, offsetHeight: tall } = card;
    const under = at.bottom + 4 + tall <= Math.max(view.bottom, innerHeight - 8) || at.top - 4 - tall < 8;
    card.style.left = `${Math.round(Math.max(8, Math.min(at.left, innerWidth - wide - 8)))}px`;
    card.style.top = `${Math.round(under ? Math.min(at.bottom + 4, innerHeight - tall - 8) : at.top - 4 - tall)}px`;
  }
  function take(index) {
    const { found, list } = offers;
    const { kind, text } = list[index];
    const next = field.words.slice(found.end, found.end + 1);
    hide();
    field.replace(found.at, found.end, kind === "column" && next !== "]" ? `${text}]` : text);
    if (kind === "column" && next === "]") field.select(found.at + text.length + 1);
  }
  card.addEventListener("mousedown", (event) => {
    event.preventDefault();
    const row = event.target.closest(".sv-offer");
    if (row && event.button === 0) take(Number(row.dataset.at));
  });
  card.addEventListener("mousemove", (event) => {
    const row = event.target.closest(".sv-offer");
    if (!row || !offers || offers.lit === Number(row.dataset.at)) return;
    offers.lit = Number(row.dataset.at);
    for (const each of card.children) each.setAttribute("aria-selected", String(each === row));
  });

  // ---------- the field's keys, before its own ----------
  function key(event) {
    if (!typing() || event.ctrlKey || event.metaKey || event.altKey) return false;
    const taken = () => { event.preventDefault(); return true; };
    const [caret, end] = field.selection;
    if (event.key === "F4") {
      const next = caret === end ? nextFixed(field.words, caret) : null;
      if (next) field.replace(next.at, next.end, next.text);
      return taken();
    }
    if (offers) {
      const { list, lit, moved, found } = offers;
      if (event.key === "Escape") return hide() && taken();
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !event.shiftKey) {
        offers.lit = lit < 0 ? (event.key === "ArrowDown" ? 0 : list.length - 1) : (lit + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
        offers.moved = true;
        light();
        return taken();
      }
      if (event.key === "Tab" && !event.shiftKey && lit >= 0) return take(lit), taken();
      if (event.key === "Enter" && !event.shiftKey && lit >= 0) {
        // (a word that is whole already, a name's, is the formula's end: Enter is the field's then)
        const whole = list.some((offer) => offer.kind !== "fn" && offer.name.toLowerCase() === found.word.toLowerCase());
        if (moved || !whole) return take(lit), taken();
      }
    }
    const move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[event.key];
    if (move && field.arrowsLeave && step(event, move)) return taken();
    return false;
  }
  for (const name of ["keyup", "mouseup"]) {
    field.element.addEventListener(name, () => {
      if (!offers) return;
      const [caret, end] = field.selection;
      if (caret !== end || caret < offers.found.at || caret > offers.found.end) hide();
    });
  }
  // (as a word an input method made is put in: what it may mean)
  field.element.addEventListener("compositionend", () => setTimeout(() => field.open && look()));

  return { ink, frames: framed, press, key, typed: look, place, hide };
}
