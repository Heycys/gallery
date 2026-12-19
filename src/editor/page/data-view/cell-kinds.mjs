// A data file's cell by its column's kind (docs/folders.md "Kinds of a column"): what it shows, read from the file's words
// as the kind says and never written back for it (the words are the file's; the kind only how they are read: the table
// core's valueOf, src/shared/grid/types.mjs) — a status a pill in its option's color (words of none of its options a
// dashed pill, as written), a date as a reader reads it (8月28日, another year's with its year, 今天; its words as the
// file writes them its tip), a number as its format says once one is chosen (else as written: 647.50 stays 647.50), an
// address a link (pressed: the cell's field, as a database's; its own button opens it), words that read as nothing of the
// kind gray as written (isDirty) — and where it stands (alignOf: a number and a date centered unless the column says);
// and a status's or a date's editor, the core's (editors.mjs: its options under the cell, or its month), the words it
// chooses written as a field's are (the page's `write(words)`): an option's name, a day in the form the column writes its
// days in (dateInForm: 2026/8/28 stays of that form), a status typed that is none of its options one more of them
// (table.json's, after it is written).
import { openEditor } from "../../../shared/grid/editors.mjs";
import { dateInForm } from "../../../shared/grid/detect.mjs";
import { tip } from "../../../shared/grid/host.mjs";
import { alignOf, defaultNum, formatNumber, friendlyDate, isDirty, optionOf, safeHref, shortUrl, valueOf } from "../../../shared/grid/types.mjs";
import { pill } from "../../../shared/grid/values.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { ICONS } from "./icons.mjs";
import { el } from "./tree.mjs";

const DIRTY = { number: () => t("不是数字，照文件里的原样保留"), date: () => t("不是日期，照文件里的原样保留") };

/** The class of where column `prop`'s cells stand ("", "al-center", "al-right"). */
export function alignClass(prop) {
  if (!prop || prop.type === "value") return "";
  const align = alignOf(prop);
  return align === "left" ? "" : `al-${align}`;
}

/** Whether a column of `prop`'s kind has its cells edited in the core's editor (a status's options, a date's month). */
export const coreEdits = (prop) => prop?.type === "select" || prop?.type === "date";

// A number in the column's format (none chosen, or the default: null, its words shown as written). A BigInt (an
// integer past 2^53) as written: a format's arithmetic would round it.
function formatted(value, prop) {
  const format = prop.numberFormat;
  if (!format || typeof value !== "number") return null;
  const plain = defaultNum();
  if (format.format === plain.format && (format.decimals ?? null) === null) return null;
  return formatNumber(value, { ...plain, ...format });
}

/**
 * What cell words `words` (a CSV's cell, a JSONL's string or number as written; none: missing) show in a column of `prop`'s
 * kind: a node in .dv-core (the core's look) holding it, or null where the words show as they are (text, a number of no
 * format, a JSONL's object or array, nothing).
 */
export function cellView(prop, words) {
  if (!prop || words === null || words === undefined || prop.type === "text" || prop.type === "value") return null;
  const value = valueOf(words, prop);
  if (value === null) return null;
  const wrap = (node) => {
    const box = el("span", "dv-core dv-kind");
    box.append(node);
    return box;
  };
  if (isDirty(value, prop)) return wrap(tip(el("span", "v-dirty", String(words)), DIRTY[prop.type]?.() ?? null));
  switch (prop.type) {
    case "number": {
      const shown = formatted(value, prop);
      return shown === null ? null : wrap(el("span", "num", shown));
    }
    case "date": {
      const node = el("span", "v-date", friendlyDate(value));
      if (String(words).trim() !== node.textContent) node.title = String(words).trim();
      return wrap(node);
    }
    case "select": {
      const tags = el("span", "cell-tags");
      tags.append(pill(optionOf(prop, value), String(words).trim()));
      return wrap(tags);
    }
    case "url": {
      if (!safeHref(value)) return null;
      const link = el("a", "v-url", shortUrl(String(value)));
      link.href = String(value);
      link.target = "_blank";
      link.rel = "noreferrer";
      link.title = String(value);
      // A press on it is the cell's (its field); the address opens from the button beside it.
      link.addEventListener("click", (event) => event.preventDefault());
      return wrap(link);
    }
  }
  return null;
}

/** An address's open button over the cell's right end (shown while the pointer is over the cell), or null. */
export function openButton(prop, words) {
  if (prop?.type !== "url" || words === null || words === undefined) return null;
  const href = safeHref(String(words).trim());
  if (!href) return null;
  const open = el("a", "dv-url-open");
  open.href = href;
  open.target = "_blank";
  open.rel = "noreferrer";
  open.innerHTML = ICONS.open;
  open.title = t("打开链接");
  open.setAttribute("aria-label", open.title);
  open.addEventListener("mousedown", (event) => event.stopPropagation());
  return open;
}

/**
 * The core's editor of a status's or a date's cell, over `cell` (its words `words`, a CSV's cell or a JSONL's string): what
 * it chooses written as words (`write(words)`); a status typed that is none of the column's options one more of them
 * (`addOption(option)`, the server naming it); `onDone(direction)` once it closes ("down", "right", "left", or null).
 * `host` is the page's (grid-host.mjs). Returns { finish(how) (done: written as it stands; "cancel": nothing written),
 * key(desc) (a key typed before it opened, played into it) }.
 */
export function openCellEditor(host, { cell, prop, words, init, write, addOption, onDone }) {
  const id = "cell";
  const row = { id, values: { [prop.id]: valueOf(words, prop) } };
  const held = new Map();
  let closed = false;
  // The host the editor reads and writes through: this one cell's value, its writes the page's words.
  const grid = Object.create(host);
  grid.row = () => row;
  grid.hold = (key, run) => held.set(key, run);
  grid.release = (key) => held.delete(key);
  grid.flush = () => {
    for (const run of [...held.values()]) run();
    held.clear();
  };
  grid.setCell = (rowId, propId, value, created) => {
    row.values[prop.id] = value;
    if (prop.type === "select") {
      const made = (created ?? []).find((option) => option.id === value);
      const option = made ?? optionOf(host.byId[prop.id] ?? prop, value);
      if (made) addOption?.({ name: made.name, color: made.color });
      write(value === null ? "" : option ? option.name : String(value));
    } else write(value === null ? "" : dateInForm(value, prop.dateForm));
  };
  const place = el("div", "dv-core dv-edit-host");
  cell.append(place);
  let cancelled = false;
  const editor = openEditor(grid, {
    row,
    prop,
    place,
    surface: "table",
    init: init ?? undefined,
    onDone: (direction) => {
      closed = true;
      place.remove();
      onDone?.(cancelled ? null : direction);
    },
  });
  const input = () => place.querySelector("input");
  return {
    finish(how) {
      if (closed) return;
      if (how === "cancel") {
        cancelled = true;
        held.clear();
        input()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        if (!closed) editor.close();
      } else editor.close();
    },
    // A key the reader typed while the cell waited to open, played into the field as it would have gone.
    key(desc) {
      const field = input();
      if (!field || closed) return;
      if (!desc.ctrl && !desc.meta && !desc.alt && [...desc.key].length === 1) {
        field.value += desc.key;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      } else if (desc.key === "Backspace") {
        field.value = field.value.slice(0, -1);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      } else field.dispatchEvent(new KeyboardEvent("keydown", { key: desc.key, shiftKey: Boolean(desc.shift), ctrlKey: Boolean(desc.ctrl), metaKey: Boolean(desc.meta), bubbles: true, cancelable: true }));
    },
  };
}
