import { t } from "../../../shared/i18n/index.mjs";

// An Excel workbook's cell card (docs/folders.md "Excel workbooks" "The cell's card"; the user's 2026-12-17 item 27: the cell bar over
// the grid taken away): a small card under the cell the keys are at (Gallery's floating card, a hover card's size), holding what the
// file has in it, read from the server's cell route (src/server/folder-sheets.mjs cell: a cell's value as Excel's bar writes it, its
// formula), only where the grid cannot show it:
//   - the cell's words cut by its cell (longer than its column, of more than one line, past the 1,000 characters a window sends):
//     its value whole (a number at 15 digits, a date as 2026-12-15, a text whole, its words selectable);
//   - a formula: its text (=A2*2, an array's {=…}, the _xlfn. prefixes taken off), read only; the result the file keeps under it
//     only where the cell cuts it (the cell shows it whole otherwise: the user's “只显示内容”, the visual check of 2026-12-17);
//     none kept: said so, Gallery calculates nothing; a workbook that asks for its formulas to be calculated again: the result
//     it kept, said as old; a shared formula's cell, its group's text as its first cell has it, its references not moved to
//     this cell: said so; a formula past what is kept of them: its result, the formula not kept;
//   - F2 or a double click: the card of any cell with something in it, held (its words selectable, its own scroll: `held`; Esc:
//     gone, as a press elsewhere, the keys moving on).
// A card that comes by itself is a look alone: a press on it is the cell's under it (the cells under it as near as ever). Never
// over its own cell: under it, above where there is no room under it, inside the window; it follows the cell as the sheet
// scrolls (out of view: not shown, back as it comes back). A range: no card, its address inside its bottom-right corner (the
// chip: what the cell bar's address box said of a range, B2:D5), over the range's own cells, never over a cell's words outside
// it nor the scrollbar and the foot under the cells (the visual check of 2026-12-17: under the corner it hid the next row's
// number, and at the view's bottom it sat on the scrollbar). `ask(sheet, r, c)` the cell's answer (the sheet's own row and column).

const formulaShown = (text) => `=${String(text).replace(/_xl(fn|ws|udf)\./g, "")}`;
const GAP = 4; // px between the card and the cell
const EDGE = 8; // px the card keeps from the window's edges
const INSET = 3; // px the range's chip keeps inside the range's corner (a row of 26 px, the chip of 20: as much above it)

/** What the card says of an answer: { value, result, note, formula, empty }. */
export function saidOf(answer) {
  if (!answer || answer.pending || answer.hidden || answer.empty || !answer.ok) return { value: "", result: "", note: "", formula: false, empty: true };
  const formula = answer.formula;
  const shown = answer.value ?? answer.text ?? "";
  if (formula) {
    if (formula.type === "dropped") return { value: shown, result: "", note: t("公式太多，Gallery 没有留下这一格的公式原文；显示的是文件里保存的结果"), formula: false, has: true };
    let text = formula.text;
    let extra = "";
    if (formula.type === "child") {
      if (formula.anchorText) {
        text = formula.anchorText;
        extra = t("共享公式：这是 {0} 里写的原文，引用没有换算到这一格", formula.anchor);
      } else {
        return { value: shown, result: "", note: t("共享公式，原文没有找到；显示的是文件里保存的结果"), formula: false, has: true };
      }
    }
    const written = formula.type === "array" ? `{${formulaShown(text)}}` : formulaShown(text);
    if (answer.state === "uncalculated") {
      const note = answer.stored !== null && answer.stored !== undefined ? t("工作簿要求打开时重新计算，Gallery 不计算公式；文件里保存的结果是 {0}", answer.stored) : t("文件里没有保存这个公式的结果，Gallery 不计算公式");
      return { value: written, result: "", note: [extra, note].filter(Boolean).join(" · "), formula: true, has: true };
    }
    return { value: written, result: answer.text ?? "", note: extra, formula: true, has: true };
  }
  if (answer.state === "missing") return { value: "⋯", result: "", note: t("这段文字在工作簿的共享文字表里找不到"), formula: false };
  if (answer.state === "unread") return { value: "⋯", result: "", note: t("这段文字没有读进来（工作簿的文字太多）"), formula: false };
  const cut = answer.cut ? t("太长，只显示了前 {0} 个字", shown.length.toLocaleString()) : "";
  return { value: shown, result: "", note: cut, formula: false };
}

/**
 * The card and the range's chip, in `root` (the page's: fixed, over the grid). `ask(sheet, r, c)` a promise of the cell's answer,
 * `cellNow()` the cell's box in the window as the grid draws it now ({ left, top, right, bottom }, its parts out of the panes cut
 * off; null: not in view), `rangeNow()` the range's box the same way, `cutNow()` whether the grid cuts the cell's words (its span
 * wider or taller than the cell, its words past what a window sends), `areaNow()` the box of the view the cells have (the
 * scrollbar's band and the foot left out).
 */
export function createCellCard({ root, ask, cellNow, rangeNow, cutNow, areaNow = () => root.getBoundingClientRect() }) {
  const card = document.createElement("div");
  card.className = "sv-card";
  card.dataset.keepPopovers = "";
  card.hidden = true;
  card.setAttribute("role", "tooltip");
  const value = document.createElement("div");
  value.className = "sv-card-value";
  const result = document.createElement("div");
  result.className = "sv-card-result";
  const note = document.createElement("div");
  note.className = "sv-card-note";
  card.append(value, result, note);
  const chip = document.createElement("div");
  chip.className = "sv-range";
  chip.hidden = true;
  chip.setAttribute("aria-hidden", "true");
  root.append(card, chip);

  let wanted = null; // { key, forced, dismissed, answer, said, shows }
  let rangeLabel = "";
  let timer = 0;
  const cache = new Map(); // `${version}:${sheet}:${r}:${c}` -> answer

  // Where the card stands: under the cell, its left at the cell's (above it where there is no room under it, the side of more room
  // where neither has it: as high as that room, its words scrolling), inside the window; the room under it the cells' view's,
  // never the scrollbar's band and the foot under them (a cell in the last row in view: its card above it).
  function placeCard() {
    if (!wanted?.shows) return void (card.hidden = true);
    const at = cellNow();
    if (!at) return void (card.hidden = true);
    card.hidden = false;
    card.style.maxHeight = "";
    const vw = innerWidth;
    const vh = Math.min(innerHeight, areaNow().bottom + EDGE - GAP);
    const below = vh - EDGE - (at.bottom + GAP);
    const above = at.top - GAP - EDGE;
    let tall = card.offsetHeight;
    let top;
    if (tall <= below) top = at.bottom + GAP;
    else if (tall <= above) top = at.top - GAP - tall;
    else if (below >= above) {
      card.style.maxHeight = `${Math.max(40, Math.floor(below))}px`;
      top = at.bottom + GAP;
    } else {
      card.style.maxHeight = `${Math.max(40, Math.floor(above))}px`;
      tall = card.offsetHeight;
      top = at.top - GAP - tall;
    }
    const wide = card.offsetWidth;
    const left = Math.max(EDGE, Math.min(at.left, vw - wide - EDGE));
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }
  // Where the chip stands: inside the range's bottom-right corner (the range's part in view: `rangeNow` cuts it to the panes, so
  // never on the scrollbar or the foot), over the range's own cells. Where that is the cell the keys are at (a range pressed or
  // stretched to its bottom-right), to its left in the range's last row, else above it, so that its words show; a range with no
  // room for it (two narrow cells): under it, above it where the cells have no room under it.
  function placeChip() {
    if (!rangeLabel) return void (chip.hidden = true);
    const at = rangeNow();
    if (!at) return void (chip.hidden = true);
    chip.textContent = rangeLabel;
    chip.hidden = false;
    const wide = chip.offsetWidth;
    const tall = chip.offsetHeight;
    const cursor = cellNow();
    const fits = (left, top) => left >= at.left - 0.5 && top >= at.top + INSET - 0.5;
    const over = (left, top) => Boolean(cursor && left < cursor.right && left + wide > cursor.left && top < cursor.bottom && top + tall > cursor.top);
    let left = at.right - INSET - wide;
    let top = at.bottom - INSET - tall;
    if (over(left, top)) {
      if (fits(cursor.left - INSET - wide, top)) left = cursor.left - INSET - wide;
      else if (fits(left, cursor.top - INSET - tall)) top = cursor.top - INSET - tall;
    }
    if (!fits(left, top) || over(left, top)) {
      const area = areaNow();
      left = at.right - wide;
      top = at.bottom + GAP;
      if (top + tall > area.bottom - GAP) top = Math.max(area.top + GAP, at.top - GAP - tall);
    }
    left = Math.max(EDGE, Math.min(left, innerWidth - wide - EDGE));
    chip.style.left = `${Math.round(left)}px`;
    chip.style.top = `${Math.round(top)}px`;
  }

  function draw() {
    const said = wanted?.said ?? null;
    // Shown: pressed open (F2, a double click) where the cell holds something; else a formula's, or words the grid cuts.
    const shows = Boolean(said && !said.empty && said.value && !wanted.dismissed && (wanted.forced || said.has || cutNow()));
    if (wanted) wanted.shows = shows;
    if (!shows) {
      card.hidden = true;
      return;
    }
    if (card.dataset.key !== wanted.key) {
      value.textContent = said.value;
      value.classList.toggle("formula", Boolean(said.formula));
      result.textContent = said.result;
      note.textContent = said.note;
      note.hidden = !said.note;
      card.dataset.state = wanted.answer?.state ?? (said.formula ? "formula" : "");
      card.dataset.key = wanted.key;
      card.scrollTop = 0;
    }
    // A formula's result under it only where the cell cuts it (its words wider than the cell, ###): else the cell shows it.
    result.hidden = !said.result || !cutNow();
    card.classList.toggle("held", Boolean(wanted.forced));
    placeCard();
  }

  return {
    element: card,
    chip,
    get open() {
      return Boolean(wanted?.shows);
    },
    /** The card of the cell the keys are at, whatever it holds (F2, a double click): false where there is none to show. */
    expand() {
      if (!wanted) return false;
      wanted.forced = true;
      wanted.dismissed = false;
      draw();
      return true;
    },
    /** Its card gone (Esc); false where none showed. */
    collapse() {
      if (!wanted?.shows) return false;
      wanted.forced = false;
      wanted.dismissed = true;
      wanted.shows = false;
      card.hidden = true;
      return true;
    },
    /**
     * The selection now: `at` { sheet, r, c (the sheet's own: its value asked), version, one (one cell, or one merged area), label
     * (the range's address) } or null (none).
     */
    show(at) {
      if (!at) {
        clearTimeout(timer);
        wanted = null;
        rangeLabel = "";
        card.hidden = true;
        chip.hidden = true;
        return;
      }
      rangeLabel = at.one ? "" : at.label;
      placeChip();
      if (!at.one || at.r === null || at.c === null) {
        clearTimeout(timer);
        wanted = null;
        card.hidden = true;
        return;
      }
      const key = `${at.version}:${at.sheet}:${at.r}:${at.c}`;
      // The same cell said again (a double click's second press, the grid drawn again): its question, if asked, left to come.
      if (wanted?.key === key) return void draw();
      clearTimeout(timer);
      wanted = { key, forced: false, dismissed: false, answer: null, said: null, shows: false };
      card.hidden = true;
      const kept = cache.get(key);
      if (kept) {
        wanted.answer = kept;
        wanted.said = saidOf(kept);
        return void draw();
      }
      // Asked once the keys rest (a held arrow asks for none of the cells it passes).
      timer = setTimeout(async () => {
        const answer = await ask(at.sheet, at.r, at.c).catch(() => null);
        if (answer && !answer.pending) {
          cache.set(key, answer);
          if (cache.size > 500) cache.delete(cache.keys().next().value);
        }
        if (wanted?.key !== key) return;
        wanted.answer = answer;
        wanted.said = saidOf(answer);
        draw();
      }, 60);
    },
    /** Placed again where the cell and the range are drawn now (the sheet scrolled, the view resized). */
    place() {
      placeCard();
      placeChip();
    },
    /** What was read is of another version now (the file changed): asked again. */
    forget() {
      cache.clear();
      wanted = null;
      delete card.dataset.key;
      card.hidden = true;
    },
  };
}
