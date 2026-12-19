import { t } from "../../../shared/i18n/index.mjs";
import { el } from "./tree.mjs";

// The data viewer's fields (docs/folders.md "Writing a data file"), as a database of Gallery's edits a value where it
// stands (src/shared/grid/editors.mjs): the cell is the field, its words as they show, the caret where it was pressed.
//   cellField   a cell's words edited in the cell (the database's table cell: framed in blue over the cell, the words
//               where they were, wrapped and the field grown down over the rows below once they are longer than the
//               cell): Enter done (and the cell below), Tab and Shift+Tab done (the cell beside), Esc gives it up, a
//               press elsewhere is done; Shift+Enter (a second line) moves it to the card
//   areaField   a card's words (longer than their cell or of more than a line): the card's own text made editable,
//               no box of its own, as high as its words; Ctrl+Enter done, Esc gives it up
//   valueField  a value or a key of a JSONL's tree edited where it shows: its words themselves made editable, not a
//               pixel moved, no box, ring or fill (the caret and the selection the only marks; the sidebar's rename,
//               docs/workbench.md "The title is content"); Enter done, Esc gives it up
// Each says once how it ended: onDone({ words, cancelled, move, card }); its keys never reach the page's (Ctrl+Z is the
// field's own undo while it is open). A cell's field and a card's words also take keys handed to them (`key(desc)`, desc
// { key, shift, ctrl, meta, alt }): the keys pressed while the field was on its way (index.mjs pendingOpen), done to them as
// the same keys typed would: words put in at the caret or taken out, the caret moved, Enter, Tab and Esc as theirs.

const composing = (event) => event.isComposing || event.keyCode === 229;

// ---------- keys handed to a field (pressed before it opened) ----------
export const charOf = (desc) => (!desc.ctrl && !desc.meta && !desc.alt && [...desc.key].length === 1 ? desc.key : null);
// Where a word starts before `at` (Ctrl+← and Ctrl+Backspace) or ends after it (Ctrl+→, Ctrl+Delete).
const wordBefore = (text, at) => {
  let to = at;
  while (to > 0 && /\s/.test(text[to - 1])) to--;
  while (to > 0 && !/\s/.test(text[to - 1])) to--;
  return to;
};
const wordAfter = (text, at) => {
  let to = at;
  while (to < text.length && /\s/.test(text[to])) to++;
  while (to < text.length && !/\s/.test(text[to])) to++;
  return to;
};
// One character's length back or on from `at` (a surrogate pair whole).
const charBack = (text, at) => (at >= 2 && /[\uDC00-\uDFFF]/.test(text[at - 1]) && /[\uD800-\uDBFF]/.test(text[at - 2]) ? 2 : at > 0 ? 1 : 0);
const charOn = (text, at) => (/[\uD800-\uDBFF]/.test(text[at] ?? "") && /[\uDC00-\uDFFF]/.test(text[at + 1] ?? "") ? 2 : at < text.length ? 1 : 0);

/**
 * Key `desc` done to textarea `area` as typed: a character put in for the selection, Backspace and Delete (Ctrl: a word),
 * ← → (Ctrl: a word), Home End, ↑ ↓ (the words' start and end: a cell's field is a line), Shift with them the selection
 * grown, Ctrl+A all. Returns whether it took the key (another one, as F5 or Ctrl+Z, does nothing here).
 */
export function typeInto(area, desc) {
  const text = area.value;
  const start = area.selectionStart;
  const end = area.selectionEnd;
  const mod = desc.ctrl || desc.meta;
  const char = charOf(desc);
  if (char !== null) {
    area.setRangeText(char, start, end, "end");
    return true;
  }
  if (mod && !desc.alt && desc.key.toLowerCase() === "a") {
    area.setSelectionRange(0, text.length);
    return true;
  }
  if (desc.key === "Backspace" || desc.key === "Delete") {
    let [from, to] = [start, end];
    if (from === to) {
      if (desc.key === "Backspace") from = mod ? wordBefore(text, from) : from - charBack(text, from);
      else to = mod ? wordAfter(text, to) : to + charOn(text, to);
    }
    area.setRangeText("", from, to, "end");
    return true;
  }
  // The caret's moves: the end the selection grows from (its focus) moved; without Shift the selection collapsed there.
  const backward = area.selectionDirection === "backward";
  const focus = backward ? start : end;
  const anchor = backward ? end : start;
  let to = null;
  if (desc.key === "ArrowLeft") to = !desc.shift && start !== end && !mod ? start : mod ? wordBefore(text, focus) : focus - charBack(text, focus);
  else if (desc.key === "ArrowRight") to = !desc.shift && start !== end && !mod ? end : mod ? wordAfter(text, focus) : focus + charOn(text, focus);
  else if (desc.key === "Home") to = mod ? 0 : text.lastIndexOf("\n", focus - 1) + 1;
  else if (desc.key === "End") to = mod ? text.length : text.indexOf("\n", focus) < 0 ? text.length : text.indexOf("\n", focus);
  else if (desc.key === "ArrowUp" || desc.key === "PageUp") to = 0;
  else if (desc.key === "ArrowDown" || desc.key === "PageDown") to = text.length;
  if (to === null) return false;
  if (desc.shift) area.setSelectionRange(Math.min(anchor, to), Math.max(anchor, to), to < anchor ? "backward" : "forward");
  else area.setSelectionRange(to, to);
  return true;
}
/** Key `desc` done to editable `node` (focused) as typed: as typeInto's, Enter a line break. */
function typeIntoEditable(node, desc) {
  const mod = desc.ctrl || desc.meta;
  const char = charOf(desc);
  const selection = getSelection();
  if (char !== null) return document.execCommand("insertText", false, char);
  if (desc.key === "Enter" && !mod) return document.execCommand("insertText", false, "\n");
  if (mod && !desc.alt && desc.key.toLowerCase() === "a") return void selection.selectAllChildren(node);
  if (desc.key === "Backspace" || desc.key === "Delete") {
    if (mod && selection.isCollapsed) selection.modify("extend", desc.key === "Backspace" ? "backward" : "forward", "word");
    return document.execCommand(desc.key === "Backspace" ? "delete" : "forwardDelete");
  }
  const how = desc.shift ? "extend" : "move";
  if (desc.key === "ArrowLeft" || desc.key === "ArrowRight") selection.modify(how, desc.key === "ArrowLeft" ? "backward" : "forward", mod ? "word" : "character");
  else if (desc.key === "ArrowUp" || desc.key === "ArrowDown") selection.modify(how, desc.key === "ArrowUp" ? "backward" : "forward", "line");
  else if (desc.key === "Home" || desc.key === "End") selection.modify(how, desc.key === "Home" ? "backward" : "forward", mod ? "documentboundary" : "lineboundary");
}

// ---------- words edited where they show (contenteditable, plain text) ----------
// A browser that takes "plaintext-only" pastes plain text, a line break kept; one that does not (Firefox before 136) has
// its paste made plain here.
const PLAIN = (() => {
  try {
    const probe = document.createElement("span");
    probe.contentEditable = "plaintext-only";
    return probe.contentEditable === "plaintext-only";
  } catch {
    return false;
  }
})();
function pastePlain(event) {
  event.preventDefault();
  document.execCommand("insertText", false, (event.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n"));
}
// `node` holding `text` (its line breaks LF, as a textarea holds them), editable. A last line break shows only with
// another after it (the line a caret stands on): put in here, as the browser puts one in when the reader types a last one.
function makeEditable(node, text) {
  const lines = text.replace(/\r\n?/g, "\n");
  node.textContent = lines.endsWith("\n") ? `${lines}\n` : lines;
  node.contentEditable = PLAIN ? "plaintext-only" : "true";
  node.spellcheck = false;
  if (!PLAIN) node.addEventListener("paste", pastePlain);
}
function endEditable(node) {
  node.removeAttribute("contenteditable");
  node.removeEventListener("paste", pastePlain);
  const selection = getSelection();
  if (selection?.rangeCount && node.contains(selection.anchorNode)) selection.removeAllRanges();
}
/** The words of an editable node: its text, a <br> or a block a line break, the line break shown after a last one left out. */
export function editedWords(node) {
  let out = "";
  const walk = (parent) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) out += child.data;
      else if (child.nodeName === "BR") out += "\n";
      else if (child.nodeType === Node.ELEMENT_NODE) {
        if (/^(DIV|P)$/.test(child.nodeName) && out && !out.endsWith("\n")) out += "\n";
        walk(child);
      }
    }
  };
  walk(node);
  return out.endsWith("\n") ? out.slice(0, -1) : out;
}
// The caret `at` characters into the words of `node` (its one text node; past them: their end).
function caretTo(node, at) {
  const range = document.createRange();
  const text = node.firstChild;
  if (text?.nodeType === Node.TEXT_NODE) range.setStart(text, Math.max(0, Math.min(at, text.length)));
  else range.setStart(node, 0);
  range.collapse(true);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Cell `host`'s words `text` edited in it (`right`: numbers, kept right; `caret`: where the caret goes, the words' end
 * when null; `init`: the key typed that opened it, which the words become). Returns { area, finish(how) }.
 */
export function cellField(host, { text, right = false, caret = null, init = null, onDone }) {
  const area = el("textarea", `dv-editor${right ? " right" : ""}`);
  area.rows = 1;
  area.spellcheck = false;
  area.value = init ?? text;
  area.setAttribute("aria-label", "");
  host.append(area);
  let done = false;
  // As high as its words wrapped (the cell's height at least: CSS min-height), as the database's grows.
  const fit = () => {
    if (area.classList.contains("mono")) return;
    area.style.height = "0px";
    area.style.height = `${area.scrollHeight}px`;
  };
  const finish = (how = {}) => {
    if (done) return;
    done = true;
    const words = area.value;
    area.remove();
    onDone({ words, ...how });
  };
  // Enter (Shift or Alt with it: a second line, on the card), Tab, Esc: how the field ends. Returns whether `desc` was one.
  const ends = (desc) => {
    if (desc.key === "Enter" && (desc.shift || desc.alt)) {
      const [start, end] = [area.selectionStart, area.selectionEnd];
      area.value = `${area.value.slice(0, start)}\n${area.value.slice(end)}`;
      finish({ card: true, caret: start + 1 });
    } else if (desc.key === "Enter") finish({ move: "down" });
    else if (desc.key === "Tab") finish({ move: desc.shift ? "left" : "right" });
    else if (desc.key === "Escape") finish({ cancelled: true });
    else return false;
    return true;
  };
  area.addEventListener("input", fit);
  area.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (composing(event)) return;
    if (ends({ key: event.key, shift: event.shiftKey, alt: event.altKey })) event.preventDefault();
  });
  area.addEventListener("blur", () => finish());
  area.addEventListener("mousedown", (event) => event.stopPropagation());
  area.focus({ preventScroll: true });
  const at = caret === null || init !== null ? area.value.length : Math.max(0, Math.min(caret, area.value.length));
  area.setSelectionRange(at, at);
  requestAnimationFrame(fit);
  // A key pressed before the field opened (index.mjs pendingOpen), done as typed.
  const key = (desc) => {
    if (done || ends(desc)) return;
    if (typeInto(area, desc)) fit();
  };
  return { area, finish, key };
}

/**
 * A card's words `text`, editable where the card shows them (as high as they are, `most` px at most, then scrolled).
 * `now`: focused at once (opened by a key: the next key typed is its, never the table's), else at the next frame.
 * Returns { area, finish(how), key(desc) }.
 */
export function areaField(card, { text, caret = null, most = 320, now = false, onDone }) {
  const area = el("div", "dv-area");
  area.style.maxHeight = `${most}px`;
  area.setAttribute("role", "textbox");
  area.setAttribute("aria-multiline", "true");
  area.dataset.placeholder = t("输入内容");
  makeEditable(area, text);
  card.append(area);
  let done = false;
  // Its line breaks as the file has them (the field holds LF alone; MF-7's valueField so too): words left as they were
  // given back as they were (a lone CR, CRLF and LF mixed: opened and closed, never written); changed, a cell whose breaks
  // were all CRLF (a Windows file's) gets them back; one of a lone CR or of breaks mixed cannot keep them: said on the
  // card as it opens (written LF).
  const lf = String(text).replace(/\r\n?/g, "\n");
  const breaks = String(text).match(/\r\n|\r|\n/g) ?? [];
  const crlf = breaks.length > 0 && breaks.every((each) => each === "\r\n");
  if (breaks.length && !crlf && !breaks.every((each) => each === "\n")) card.append(el("div", "dv-area-note", t("这一格的换行有单独的 CR 或几种混用；改过以后换行都写成 LF，不改就原样不动")));
  const blank = () => area.toggleAttribute("data-blank", editedWords(area) === "");
  const finish = (how = {}) => {
    if (done) return;
    done = true;
    const words = editedWords(area);
    endEditable(area);
    onDone({ words: words === lf ? text : crlf ? words.replace(/\r?\n/g, "\r\n") : words, ...how });
  };
  area.addEventListener("input", blank);
  area.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (composing(event)) return;
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      finish({ close: true });
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish({ cancelled: true, close: true });
    }
  });
  blank();
  // Opened by a key (`now`: Enter, F2, a key typed, a field that waited for its row): focused at once, the caret at the
  // words' end (their LF length), so that the keys handed on next are its, in one write; pressed: at the next frame.
  const focus = () => {
    if (done) return;
    area.focus({ preventScroll: true });
    caretTo(area, caret === null ? lf.length : caret);
  };
  if (now) focus();
  else requestAnimationFrame(focus);
  // A key pressed before the card opened (index.mjs pendingOpen), done as typed (the field focused: it is at once then).
  const key = (desc) => {
    if (done) return;
    if (desc.key === "Enter" && (desc.ctrl || desc.meta)) return void finish({ close: true });
    if (desc.key === "Escape") return void finish({ cancelled: true, close: true });
    if (document.activeElement !== area) {
      if (area.contains(getSelection()?.anchorNode ?? null)) area.focus({ preventScroll: true });
      else focus();
    }
    typeIntoEditable(area, desc);
    blank();
  };
  return { area, finish, key };
}

/**
 * A value's or a key's words `text` edited where `node` (its words in the tree) shows them: the words themselves (a
 * string's between its quotes, `.dv-s`) made editable. `multi`: a string's (a second line by Shift+Enter); `at`: the
 * caret's place (the press's), the words' end when null; `shown(words)`: the words as the tree shows them, put back once
 * done (given up: what it showed). Returns { field, finish(how) }.
 */
export function valueField(node, { text, multi = false, at = null, shown = (words) => words, onDone }) {
  const field = node.querySelector(".dv-s") ?? node;
  const was = field.textContent;
  node.classList.add("dv-editing");
  field.classList.add("dv-value-field");
  makeEditable(field, text);
  const listening = new AbortController();
  const signal = listening.signal;
  let done = false;
  // The field shows a CR as a line break (makeEditable): words left as they were are `text` itself (its CRs kept: nothing to write,
  // MF-7's review #1); words changed whose line breaks were all CRLF get them back (as areaField's).
  const lines = text.replace(/\r\n?/g, "\n");
  const crlf = /\r\n/.test(text) && !/\r(?!\n)|(?<!\r)\n/.test(text);
  const finish = (how = {}) => {
    if (done) return;
    done = true;
    listening.abort();
    const typed = editedWords(field);
    const words = typed === lines ? text : crlf ? typed.replace(/\r?\n/g, "\r\n") : typed;
    endEditable(field);
    field.classList.remove("dv-value-field");
    node.classList.remove("dv-editing");
    field.textContent = how.cancelled ? was : shown(words);
    onDone({ words, ...how });
  };
  field.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (composing(event)) return;
    if (event.key === "Enter" && !(multi && event.shiftKey)) {
      event.preventDefault();
      finish();
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish({ cancelled: true });
    }
  }, { signal });
  field.addEventListener("blur", () => finish(), { signal });
  field.addEventListener("click", (event) => event.stopPropagation(), { signal });
  field.addEventListener("mousedown", (event) => event.stopPropagation(), { signal });
  field.focus({ preventScroll: true });
  caretTo(field, at ?? text.length);
  return { field, finish };
}
