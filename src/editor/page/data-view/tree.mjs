import { t } from "../../../shared/i18n/index.mjs";
import { bigInteger, editWords } from "../../../shared/json-tree.mjs";
import { readableOf } from "../../../shared/long-text.mjs";
import { ICONS } from "./icons.mjs";
import { problemSaid } from "./model.mjs";

// A JSONL value drawn as the file says it (shared/json-tree.mjs's tree): on one line (a record's preview) or as a tree of
// its keys, each object and array opened and closed by its arrow. A number is its own text (12345678901234567890 whole,
// 1.50 as written), a key written twice is there twice, the second marked 重复的键. Every word is text, never markup.
// Edited (docs/folders.md "Writing a data file": a record opened, a cell's card): each value and each key pressed is
// edited where it shows (editors.mjs valueField), told by its path (each step an entry's or an item's place). A string of
// more than a few lines and a dialogue (an array of { role, content }) carry a button, 展开阅读 (MF-10: long-text.mjs's panel).

export const el = (tag, className = "", text = null) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
};
const words = (className, text) => el("span", className, text);
const quoted = (text, most = Infinity) => JSON.stringify(text.length > most ? `${text.slice(0, most)}…` : text);
// A string's words as JSON spells them between its quotes (what a tree shows, and what a value edited shows once done).
const spelt = (text) => JSON.stringify(text).slice(1, -1);
// A string of a tree, whole: its quotes and its words apart (edited, the words alone are the field, the quotes stay).
function stringOf(text) {
  const span = el("span", "dv-v-s");
  span.append(el("span", "dv-q", '"'), el("span", "dv-s", spelt(text)), el("span", "dv-q", '"'));
  return span;
}
// Where in `target`'s words a press is (a character's place), or null.
function pressedAt(target, event) {
  const position = document.caretPositionFromPoint?.(event.clientX, event.clientY);
  const range = position ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const node = position?.offsetNode ?? range?.startContainer;
  const offset = position?.offset ?? range?.startOffset;
  return node?.nodeType === Node.TEXT_NODE && node.parentNode === target ? offset ?? null : null;
}

// What a value's 修改 does: its words pressed where they stand (false: they are not on the page now, a card shut or a row drawn again).
const pressing = (span) => () => {
  if (!span.isConnected) return false;
  span.click();
  return true;
};
// 展开阅读: the button at the end of a value's line (hidden but under the pointer), handing the value to `read`.
function readButton(value, path, read, press) {
  const button = el("button", "dv-read");
  button.type = "button";
  button.innerHTML = ICONS.expand;
  button.title = t("展开阅读");
  button.setAttribute("aria-label", button.title);
  button.addEventListener("mousedown", (event) => event.stopPropagation());
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    event.preventDefault();
    read(value, { path, press, button });
  });
  return button;
}

/** A value's words on one line: a string quoted, a number's text, {…} and [n] for what holds more. */
function inline(node, room = 80) {
  switch (node?.[0]) {
    case "s": return room === Infinity ? stringOf(node[1]) : words("dv-v-s", quoted(node[1], room));
    case "n": {
      const span = words("dv-v-n", node[1]);
      if (bigInteger(node[1])) span.title = t("超过 JavaScript 能精确表示的范围，按文件里写的原样显示");
      return span;
    }
    case "b": return words("dv-v-b", node[1] ? "true" : "false");
    case "z": return words("dv-v-z", "null");
    case "o": return words("dv-p", node[1].length ? `{${node[1].length}}` : "{}");
    case "a": return words("dv-p", node[1].length ? `[${node[1].length}]` : "[]");
    default: return words("dv-v-x", "");
  }
}

/** A record's value on one line: an object's keys and values side by side, anything else as it reads. */
export function previewOf(node) {
  const line = el("span", "dv-preview");
  if (node?.[0] === "o") {
    if (!node[1].length) line.append(words("dv-p", "{}"));
    node[1].slice(0, 24).forEach(([key, value], at) => {
      if (at) line.append(words("dv-p", ",  "));
      line.append(words("dv-k", `${key}: `), inline(value, 60));
    });
    if (node[1].length > 24) line.append(words("dv-p", ` … ${t("还有 {0} 个键", node[1].length - 24)}`));
  } else if (node?.[0] === "a") {
    line.append(words("dv-p", "["));
    node[1].slice(0, 30).forEach((value, at) => {
      if (at) line.append(words("dv-p", ", "));
      line.append(inline(value, 40));
    });
    line.append(words("dv-p", node[1].length > 30 ? ", …]" : "]"));
  } else line.append(inline(node, 400));
  return line;
}

/** A bad line's words as they are, the character the reading stopped at marked. */
export function rawOf(row) {
  const raw = el("span", "dv-raw");
  const text = row.raw ?? "";
  const at = row.bad && row.bad.reason !== "bytes" ? Math.min(row.bad.at, text.length) : -1;
  if (at < 0 || at >= text.length) {
    raw.textContent = text;
    if (at >= text.length && at >= 0) raw.append(el("mark", "", " "));
  } else {
    raw.append(document.createTextNode(text.slice(0, at)), el("mark", "", text[at]), document.createTextNode(text.slice(at + 1)));
  }
  if (row.rawCut) raw.append(words("dv-p", " …"));
  return raw;
}

/** The badge and words of a row that is not a value: a bad line (why in its tip), an empty one, one too long. */
export function oddRow(row) {
  const parts = [];
  if (row.blank) parts.push(el("span", "dv-blank", t("空行")));
  else if (row.cut) {
    const badge = el("span", "dv-badge quiet", t("太长"));
    badge.title = t("这一行有 {0}，只显示开头", sizeWords(row.size));
    parts.push(badge, rawOf(row));
  } else if (row.bad) {
    const badge = el("span", "dv-badge", t("无法解析"));
    badge.title = problemSaid(row.bad);
    const raw = rawOf(row);
    raw.title = problemSaid(row.bad);
    parts.push(badge, raw);
  }
  return parts;
}
const sizeWords = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);

/** The words a value is edited as (shared/json-tree.mjs's, the server checks a write against the same). */
export { editWords };

/**
 * Value `node` as a tree (`open`: how many levels open as it is first drawn; a container of more than 30 entries
 * starts closed). `edit`: { path (where `node` is in its line), value(path, words), key(path, words) }, each value and
 * key edited where it shows; `opened`: a Set of the paths opened (kept by the caller, so that the tree drawn again after
 * a write is as the reader left it). `read`: (value, { path, press, button }) called when a value's 展开阅读 is pressed (`press()`: the
 * value's own edit where it shows, false when that is gone; none when it has no edit). Returns the element.
 */
export function treeOf(node, { open = 1, edit = null, opened = null, read = null } = {}) {
  const root = el("div", "dv-tree");
  const base = edit?.path ?? [];
  const entries = node?.[0] === "o" ? node[1] : node?.[0] === "a" ? node[1].map((value, at) => [String(at), value, true]) : null;
  if (!entries) {
    const line = el("div", "dv-node-words");
    const span = editable(inline(node, Infinity), node, base, edit);
    line.append(span);
    if (read && readableOf(node)) line.append(readButton(node, base, read, edit ? pressing(span) : null));
    root.append(line);
    return root;
  }
  if (!entries.length) root.append(words("dv-p", node[0] === "o" ? "{}" : "[]"));
  append(root, entries, open, 0, { edit, opened, base, read });
  return root;
}

// A value's words made editable (pressed: its field; done: told by its path).
function editable(span, value, path, edit) {
  if (!edit || value?.[0] === "o" || value?.[0] === "a") return span;
  span.classList.add("dv-edit");
  span.title = t("点一下修改");
  span.addEventListener("click", (event) => {
    event.stopPropagation();
    if (span.classList.contains("dv-editing")) return;
    const text = editWords(value);
    const target = span.querySelector(".dv-s") ?? span;
    // The caret where it was pressed, when the words shown are the words edited (a string spelt with escapes: their end).
    const at = target.textContent === text ? pressedAt(target, event) : null;
    edit.field(span, { text, multi: value[0] === "s", path, at, shown: value[0] === "s" ? spelt : undefined, then: (words, before) => edit.value(path, words, before) });
  });
  return span;
}

function append(parent, entries, open, depth, { edit = null, opened = null, base = [], read = null } = {}) {
  const seen = new Set();
  let place = -1;
  for (const [key, value, index] of entries) {
    place++;
    const path = [...base, place];
    const pathKey = path.join(".");
    const holder = value[0] === "o" || value[0] === "a";
    const count = holder ? value[1].length : 0;
    const node = el("div", "dv-node");
    const line = el("div", "dv-node-line");
    if (holder && count) {
      const caret = el("button", "dv-caret");
      caret.type = "button";
      caret.innerHTML = ICONS.caret;
      caret.setAttribute("aria-label", t("展开或收起"));
      line.append(caret);
    } else line.append(el("span", "dv-gap"));
    const said = el("span", "dv-node-words");
    const keyWords = words(index ? "dv-p" : "dv-k", key);
    if (edit && !index) {
      keyWords.classList.add("dv-edit");
      keyWords.title = t("点一下改键名");
      keyWords.addEventListener("click", (event) => {
        event.stopPropagation();
        if (keyWords.classList.contains("dv-editing")) return;
        edit.field(keyWords, { text: key, path, at: pressedAt(keyWords, event), then: (next, before) => edit.key(path, next, before) });
      });
    }
    said.append(keyWords, words("dv-p", ": "));
    let press = null;
    if (holder) said.append(words("dv-p", value[0] === "o" ? `{${count}}` : `[${count}]`));
    else {
      const span = editable(value[0] === "s" ? stringOf(value[1]) : inline(value, Infinity), value, path, edit);
      said.append(span);
      if (edit) press = pressing(span);
    }
    if (!index && seen.has(key)) {
      const tag = words("dv-tag", t("重复的键"));
      tag.title = t("这个键在同一个对象里写了不止一次，Gallery 照文件原样都显示出来");
      said.append(tag);
    }
    seen.add(key);
    line.append(said);
    if (read && readableOf(value)) line.append(readButton(value, path, read, press));
    node.append(line);
    if (holder && count) {
      const kids = el("div", "dv-kids");
      node.append(kids);
      let drawn = false;
      const draw = () => {
        if (drawn) return;
        drawn = true;
        append(kids, value[0] === "o" ? value[1] : value[1].map((each, at) => [String(at), each, true]), open, depth + 1, { edit, opened, base: path, read });
      };
      // Open as the reader left it (opened: pathKey open, !pathKey closed), else the first levels.
      const starts = opened?.has(pathKey) ? true : opened?.has(`!${pathKey}`) ? false : depth < open && count <= 30;
      if (starts) {
        node.setAttribute("data-open", "");
        draw();
      }
      line.querySelector(".dv-caret").addEventListener("click", (event) => {
        event.stopPropagation();
        draw();
        const now = node.toggleAttribute("data-open");
        if (opened) {
          opened.delete(now ? `!${pathKey}` : pathKey);
          opened.add(now ? pathKey : `!${pathKey}`);
        }
      });
    }
    parent.append(node);
  }
}
