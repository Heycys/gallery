import { t } from "../../../shared/i18n/index.mjs";
import { imeKey } from "../../../shared/type-catch.mjs";
import { LINE, ROW } from "./style.mjs";

// A workbook's cell edited where it stands (docs/folders.md "Editing a workbook"), and the sentence said at a cell.
//   createCellField   one textarea over the cell: its words where the cell's are, the blue frame the cell's own; wider to the right as
//                     the words need it, as far as the view goes, then down (a cell its file wraps, a merged area: down alone, as
//                     Excel). In a layer of its own over the grid, clipped by the cell's pane, never among the cells drawn (the grid
//                     draws those anew as it scrolls and as a write is answered).
//   createSaid        one small line under the cell, a card's look: why something is not done there. Gone as the selection moves, with
//                     Esc, and by itself after a while.
// The field's keys: Enter done and down (Shift: up), Tab done and right (Shift: left), Esc gives it up, Alt+Enter a line break in the
// cell, Ctrl+Enter done where it stands. Opened by typing (`typed`), the arrows are done too and move on, as a spreadsheet's do; F2 or a
// press in it, and they are the text's. Its Ctrl+Z is its own. An input method's keys are the input method's. What a formula has more (its
// colours, the cells pressed for their addresses, the names offered) is ./formula.mjs's.

/** px between one line of words and its row's top and bottom. */
const INSET = (ROW - 1 - LINE) / 2;
/** The least lines a field at the view's bottom shows before it grows upward. */
const LINES_LEAST = 5;
/** ms a sentence at a cell stands. */
const SAID_FOR = 7000;

/**
 * The field, its layer put in `host` (positioned: the grid's box). `boxNow()` the cell's box and its pane's in the window
 * ({ left, top, width, height, clip: { left, top, right, bottom } }, null: not laid out), `done(how, move)` the reader is done ("enter",
 * "tab", "arrow", "leave"; `move` [dr, dc] or null): the caller closes it, or leaves it open; `given()` Esc; `typing()` each change; `keys(event)`
 * whether a key is another's (what is offered under the cell: ./formula.mjs, ./choices.mjs), asked before the field's own; `press(event)`
 * whether a press outside it is (a cell's address put into a formula: ./formula.mjs), asked before the field is done by it; `ink(words)` its
 * words in colours ([[text, tone or null]…], null: drawn plain).
 */
export function createCellField({ host, boxNow, done, given, typing = () => {}, keys = () => false, press = () => false, ink = () => null }) {
  const layer = document.createElement("div");
  layer.className = "sv-field-layer";
  layer.hidden = true;
  const area = document.createElement("textarea");
  area.className = "sv-field";
  area.rows = 1;
  area.spellcheck = false;
  area.setAttribute("aria-label", t("单元格"));
  for (const name of ["autocomplete", "autocapitalize", "autocorrect"]) area.setAttribute(name, "off");
  const mirror = document.createElement("div");
  mirror.className = "sv-field-mirror";
  mirror.setAttribute("aria-hidden", "true");
  // The words in colours: over the field's own, those then unseen (its caret and its selection are the field's all the same).
  const inked = document.createElement("div");
  inked.className = "sv-field-ink";
  inked.hidden = true;
  inked.setAttribute("aria-hidden", "true");
  layer.append(area, mirror, inked);
  host.append(layer);

  let open = false;
  let typed = false; // the arrows leave it
  let look = { align: "left", valign: "bottom", wrap: false, bold: false, italic: false };
  let expecting = false; // the cell's own words on their way
  let late = null; // come, while an input method composed
  let composing = false;

  function place() {
    if (!open) return;
    const box = boxNow();
    if (!box) return;
    const from = host.getBoundingClientRect();
    const { clip } = box;
    layer.style.cssText = `left:${clip.left - from.left}px;top:${clip.top - from.top}px;width:${Math.max(0, clip.right - clip.left)}px;height:${Math.max(0, clip.bottom - clip.top)}px`;
    const left = box.left - clip.left;
    const top = box.top - clip.top;
    mirror.textContent = `${area.value || area.placeholder}\u200b`;
    const natural = Math.ceil(mirror.getBoundingClientRect().width) + 2;
    const width = look.wrap ? box.width : Math.max(box.width, Math.min(natural, clip.right - box.left));
    area.style.width = `${width}px`;
    area.style.textAlign = width > box.width + 0.5 ? "left" : look.align;
    area.style.paddingTop = `${INSET}px`;
    area.style.height = "0px";
    const words = area.scrollHeight; // its lines and a row's room over and under them
    const tall = clip.bottom - box.top;
    const least = Math.min(words, LINES_LEAST * LINE + 2 * INSET, clip.bottom - clip.top);
    const high = Math.max(box.height, Math.min(words, Math.max(tall, least)));
    area.style.height = `${high}px`;
    area.style.overflowY = words > high + 1 ? "auto" : "hidden";
    // Its words down where the cell has them, in a merged area taller than they are.
    const spare = box.height - words;
    if (spare > 1) area.style.paddingTop = `${INSET + (look.valign === "bottom" ? spare : look.valign === "center" ? spare / 2 : 0)}px`;
    area.style.left = `${left}px`;
    area.style.top = `${box.top + high > clip.bottom && high > box.height ? Math.max(0, clip.bottom - clip.top - high) : top}px`;
    paint();
  }
  // (An input method's word is the browser's to draw, its line under it: no colours while one is made.)
  function paint() {
    const parts = ink(open ? area.value : null);
    const drawn = Boolean(parts) && !composing;
    inked.hidden = !drawn;
    area.classList.toggle("inked", drawn);
    if (!drawn) return;
    inked.replaceChildren(...parts.map(([text, tone]) => {
      if (tone === null) return text;
      const part = document.createElement("span");
      part.className = `sv-tone-${tone}`;
      part.textContent = text;
      return part;
    }), "\u200b");
    const { left, top, height, paddingTop, textAlign } = area.style;
    // (As wide as the field's words have: its scrollbar takes room where it has one.)
    Object.assign(inked.style, { left, top, height, paddingTop, textAlign, width: `${area.clientWidth}px` });
    inked.scrollTop = area.scrollTop;
  }
  area.addEventListener("scroll", () => { inked.scrollTop = area.scrollTop; });

  // `text` put in over the selection, by the browser's own command: its Ctrl+Z takes it back.
  function put(text) {
    if (document.execCommand?.(text ? "insertText" : "delete", false, text)) return; // (its input event does the rest)
    area.setRangeText(text, area.selectionStart, area.selectionEnd, "end");
    place();
    typing();
  }
  function drawLook() {
    for (const node of [area, mirror, inked]) {
      node.classList.toggle("b", look.bold);
      node.classList.toggle("i", look.italic);
    }
  }
  function takeLate() {
    if (late === null) return;
    const words = late;
    late = null;
    expecting = false;
    area.placeholder = "";
    const { selectionStart, selectionEnd } = area;
    if (words) {
      area.setRangeText(words, 0, 0, "preserve");
      area.setSelectionRange(selectionStart + words.length, selectionEnd + words.length);
    }
    place();
  }

  area.addEventListener("compositionstart", () => {
    composing = true;
    if (open) paint();
  });
  area.addEventListener("compositionend", () => {
    composing = false;
    if (open) paint();
    // (The word is put in after this event in Safari: the cell's own words then come after it is.)
    setTimeout(takeLate);
  });
  area.addEventListener("input", () => {
    place();
    typing();
  });
  area.addEventListener("mousedown", () => { typed = false; });
  area.addEventListener("keydown", (event) => {
    event.stopPropagation(); // the grid's keys and the page's are not asked
    if (imeKey(event) || composing || keys(event)) return;
    const mod = event.ctrlKey || event.metaKey;
    const end = (how, move) => {
      event.preventDefault();
      done(how, move);
    };
    if (event.key === "Enter") {
      if (event.altKey) {
        event.preventDefault();
        return put("\n");
      }
      return end("enter", mod ? null : [event.shiftKey ? -1 : 1, 0]);
    }
    if (event.key === "Tab" && !mod) return end("tab", [0, event.shiftKey ? -1 : 1]);
    if (event.key === "Escape") {
      event.preventDefault();
      return given();
    }
    if (event.key === "F2") {
      event.preventDefault();
      typed = !typed;
      return;
    }
    if (typed && !mod && !event.shiftKey && !event.altKey) {
      const move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[event.key];
      if (move) end("arrow", move);
    }
  });
  // The focus gone to something else of the page (the find): done. Gone with the window's (another window, the workbench): it stays.
  area.addEventListener("focusout", () => {
    if (!open || !document.hasFocus()) return;
    setTimeout(() => {
      if (open && document.hasFocus() && document.activeElement !== area) done("leave", null);
    });
  });
  // A press elsewhere in the page: done, before the press is anything else's.
  document.addEventListener("mousedown", (event) => {
    if (open && !layer.contains(event.target) && !event.target.closest?.(".sv-say, .sv-choices, .sv-choose") && !press(event)) done("leave", null);
  }, true);

  return {
    element: area,
    get open() {
      return open;
    },
    get words() {
      return area.value;
    },
    /** Whether the cell's own words are still on their way (setWords). */
    get waiting() {
      return expecting;
    },
    composing: () => composing,
    /** Whether the arrows are the sheet's (the cell typed into anew), not the words'. */
    get arrowsLeave() {
      return typed;
    },
    /** What is selected of its words: [from, to]. */
    get selection() {
      return [area.selectionStart, area.selectionEnd];
    },
    select(from, to = from) {
      area.setSelectionRange(from, to);
    },
    /** Its words from `from` to `to` replaced by `text`, the caret after it. */
    replace(from, to, text) {
      area.setSelectionRange(from, to);
      put(text);
    },
    /**
     * Opened with `words` in it, the caret after them; `typed`: by a key or an input method's word (it starts the cell anew);
     * `expecting`: the words to edit are on their way (setWords), `placeholder` those the cell shows meanwhile; `look` { align, valign, wrap, bold, italic }.
     */
    show(words, { typed: anew = false, expecting: wait = false, placeholder = "", look: as = {} } = {}) {
      look = { align: "left", valign: "bottom", wrap: false, bold: false, italic: false, ...as };
      open = true;
      typed = anew;
      late = null;
      expecting = wait;
      composing = false;
      layer.hidden = false;
      drawLook();
      area.placeholder = wait ? placeholder : "";
      area.value = words;
      place();
      area.focus({ preventScroll: true });
      area.setSelectionRange(words.length, words.length);
      if (area.scrollHeight > area.clientHeight) area.scrollTop = area.scrollHeight;
      inked.scrollTop = area.scrollTop;
    },
    /** Bold, italic and the side as the cell has them, known after the field opened. */
    restyle({ bold, italic, align }) {
      const side = align === "center" || align === "right" ? align : look.align;
      if (!open || (look.bold === bold && look.italic === italic && look.align === side)) return;
      Object.assign(look, { bold, italic, align: side });
      drawLook();
      place();
    },
    /** The cell's own words, come after the field opened: put before what was typed meanwhile (never into an input method's word). */
    setWords(words) {
      if (!open || !expecting) return;
      late = words;
      if (!composing) takeLate();
    },
    /** The field's words, others now: the caret after them. */
    set(words) {
      expecting = false;
      area.placeholder = "";
      area.value = words;
      area.setSelectionRange(words.length, words.length);
      place();
    },
    hide() {
      open = false;
      expecting = false;
      layer.hidden = true;
      area.value = "";
      area.placeholder = "";
      paint();
    },
    place,
    /** The field's box in the window, for the sentence under it. */
    box: () => area.getBoundingClientRect(),
    focus: () => area.focus({ preventScroll: true }),
  };
}

/** `node` (fixed) put under the cell's box `at` in the cells' view `view`: over it where there is no room, and on the other side of `card`. */
export function besideCell(node, { at, view, card = null }) {
  const { offsetWidth: wide, offsetHeight: tall } = node;
  const [under, over] = [at.bottom + 4, at.top - 4 - tall];
  const down = card && over >= view.top && card.top >= at.bottom ? false : under + tall <= view.bottom || over < view.top;
  const top = down ? (card && card.top >= at.bottom ? card.bottom + 4 : under) : over;
  node.style.left = `${Math.round(Math.max(8, Math.min(at.left, innerWidth - wide - 8)))}px`;
  node.style.top = `${Math.round(Math.min(top, innerHeight - tall - 8))}px`;
}

/**
 * The sentence at a cell, in `root` (fixed): `boxNow()` where the cell (or its field) is in the window, `areaNow()` the cells' view,
 * `cardNow()` where the cell's card stands (or null): the sentence on the cell's other side; `changed()` as one comes or goes.
 */
export function createSaid({ root, boxNow, areaNow, cardNow = () => null, changed = () => {} }) {
  const node = document.createElement("div");
  node.className = "sv-say";
  node.hidden = true;
  node.setAttribute("role", "status");
  const words = document.createElement("span");
  node.append(words);
  root.append(node);
  let timer = 0;
  function place() {
    if (node.hidden) return;
    const at = boxNow();
    node.style.visibility = at ? "" : "hidden";
    if (!at) return;
    besideCell(node, { at, view: areaNow(), card: cardNow() });
  }
  const hide = () => {
    clearTimeout(timer);
    if (node.hidden) return false;
    node.hidden = true;
    changed();
    return true;
  };
  return {
    element: node,
    get shown() {
      return !node.hidden;
    },
    say(text) {
      clearTimeout(timer);
      words.textContent = text;
      node.hidden = false;
      place();
      changed();
      timer = setTimeout(hide, SAID_FOR);
    },
    hide,
    place,
  };
}
