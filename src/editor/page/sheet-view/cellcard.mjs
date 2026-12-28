import { t } from "../../../shared/i18n/index.mjs";

// An Excel workbook's cell card (docs/folders.md "Excel workbooks" "The cell's card"; the user's 2026-12-17 item 27: the cell bar over
// the grid taken away): a small card under the cell the keys are at (Gallery's floating card, a hover card's size), holding what the
// file has in it, read from the server's cell route (src/server/folder-sheets.mjs cell: a cell's value as Excel's bar writes it, its
// formula), only where the grid cannot show it:
//   - the cell's words cut by its cell (longer than its column, of more than one line, past the 1,000 characters a window sends):
//     its value whole (a number at 15 digits, a date as 2026-12-15, a text whole, its words selectable);
//   - a formula: its text as it is typed (=A2*2, an array's {=…}, a shared one's as it reads in this cell), read only; the result the file keeps under it
//     only where the cell cuts it (the cell shows it whole otherwise: the user's “只显示内容”, the visual check of 2026-12-17);
//     none kept (Excel calculates it as it opens the workbook): said so; a workbook that asks for its formulas to be calculated
//     again: the result it kept, said as old; a formula past what is kept of them: its result, the formula not kept;
//   - F2 or a double click: the card of any cell with something in it, held (its words selectable, its own scroll: `held`; Esc:
//     gone, as a press elsewhere, the keys moving on).
// A card that comes by itself is a look alone: a press on it is the cell's under it (the cells under it as near as ever). Never
// over its own cell: under it, above where there is no room under it, inside the window; it follows the cell as the sheet
// scrolls (out of view: not shown, back as it comes back). A range: no card, its address straight under its last cell (the chip:
// what the cell bar's address box said of a range, B2:D5), its right at the range's: on none of the cells chosen, the ones being
// looked at (0.5.4, the user's 2026-12-23: inside the corner it stood on the cell left of the last one, whose words it hid), and
// never on the scrollbar and the foot under the cells (the visual check of 2026-12-17: at the view's bottom it sat on the
// scrollbar). `ask(sheet, r, c)` the cell's answer (the sheet's own row and column).

const GAP = 4; // px between the card and the cell
const EDGE = 8; // px the card keeps from the window's edges
const INSET = 3; // px the range's chip keeps from its last row's edges where it stands in that row (a row of 26 px, the chip of 20)

/** What the card says of an answer: { value, result, note, formula, empty }. */
export function saidOf(answer) {
  if (!answer || answer.pending || answer.hidden || answer.empty || !answer.ok) return { value: "", result: "", note: "", formula: false, empty: true };
  const formula = answer.formula;
  const shown = answer.value ?? answer.text ?? "";
  if (formula) {
    if (formula.type === "dropped") return { value: shown, result: "", note: t("公式太多，Gallery 没有留下这一格的公式原文；显示的是文件里保存的结果"), formula: false, has: true };
    if (!formula.typed) return { value: shown, result: "", note: t("共享公式，原文没有找到；显示的是文件里保存的结果"), formula: false, has: true };
    const written = formula.type === "array" ? `{${formula.typed}}` : formula.typed;
    if (answer.state === "uncalculated") {
      const note = answer.stored !== null && answer.stored !== undefined ? t("工作簿要求打开时重新计算，用 Excel 打开就会算；文件里保存的结果是 {0}", answer.stored) : t("这个公式还没有结果，用 Excel 打开就会算");
      return { value: written, result: "", note, formula: true, has: true };
    }
    return { value: written, result: answer.text ?? "", note: "", formula: true, has: true };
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

  let wanted = null; // { key, cell, forced, dismissed, answer, said, shows }
  let hushed = null; // the cell whose card was put away: none by itself again till the keys were at another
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
  // Where the chip stands: under the range's last cell, its right at the range's (the range's part in view: `rangeNow` cuts it to
  // the panes). Where the cells' view has no room under it (its last row, a range going on past it): right of that cell, in its
  // row; no room there either (whole rows): inside the range's corner, above the cell the keys are at where that is it.
  function placeChip() {
    if (!rangeLabel) return void (chip.hidden = true);
    const at = rangeNow();
    if (!at) return void (chip.hidden = true);
    chip.textContent = rangeLabel;
    chip.hidden = false;
    const wide = chip.offsetWidth;
    const tall = chip.offsetHeight;
    const area = areaNow();
    let left = at.right - wide;
    let top = at.bottom + GAP;
    if (top + tall > area.bottom) {
      left = at.right + GAP;
      top = at.bottom - INSET - tall;
      if (left + wide > area.right) {
        left = at.right - INSET - wide;
        const cursor = cellNow();
        if (cursor && left < cursor.right && left + wide > cursor.left && top < cursor.bottom && top + tall > cursor.top) top = Math.max(area.top + GAP, cursor.top - INSET - tall);
      }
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
      hushed = null;
      wanted.forced = true;
      wanted.dismissed = false;
      draw();
      return true;
    },
    /** Its card gone (Esc; the cell opened), one whose words are still on their way too; false where none showed. */
    collapse() {
      if (!wanted) return false;
      const showed = wanted.shows;
      hushed = wanted.cell;
      wanted.forced = false;
      wanted.dismissed = true;
      wanted.shows = false;
      card.hidden = true;
      return showed;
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
      const cell = `${at.sheet}:${at.r}:${at.c}`;
      const key = `${at.version}:${cell}`;
      // The same cell said again (a double click's second press, the grid drawn again): its question, if asked, left to come.
      if (wanted?.key === key) return void draw();
      clearTimeout(timer);
      // The same cell in the file as it is now (a change of the reader's written): its card stands till the new answer is here.
      const same = wanted?.cell === cell ? wanted : null;
      if (hushed !== cell) hushed = null;
      wanted = { key, cell, forced: same?.forced ?? false, dismissed: hushed === cell, answer: same?.answer ?? null, said: same?.said ?? null, shows: same?.shows ?? false };
      if (!same) card.hidden = true;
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
