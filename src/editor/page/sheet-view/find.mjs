import { t } from "../../../shared/i18n/index.mjs";
import { UI_ICONS } from "../../../shared/ui-icons.mjs";

// An Excel workbook's find (docs/folders.md "Excel workbooks"): one line over the grid's top right (Ctrl+F, ⌘F, or the top bar's
// 查找), the words found in the sheet shown alone, in the cells' shown text, any case (the server's find: src/server/folder-
// sheets.mjs find, its hits in the file's order, asked again from where it was until it has read the whole sheet, 10,000 at
// most); where the reader is among them (3/12), Enter the next (after the last, the first), Shift+Enter the one before, Esc
// closes it and the hits are no more lit. Each hit's cell lit pale yellow, the one gone to selected and brought into view.
// Flat: the field gray, the arrows and × icon buttons with no line, a gray under the pointer.
// `search(q, after)` the server's answer, `show({ hits, now })` (the hits lit: [r, c, shown] of the sheet's; now an index or
// -1), `go(hit)` the hit gone to, `back()` the focus back to the grid.

/** ms the words rest before they are looked for. */
const TYPED_REST = 180;
/** ms before a find that has read all the sheet read so far asks again (a sheet still being read). */
const AGAIN = 400;

const icon = (name) => {
  const { box, body, fill } = UI_ICONS[name];
  return `<svg viewBox="0 0 ${box} ${box}" fill="${fill ? "currentColor" : "none"}" stroke="${fill ? "none" : "currentColor"}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
};

export function createFindBar({ search, show, go, back }) {
  const bar = document.createElement("div");
  bar.className = "sv-find";
  bar.hidden = true;
  bar.dataset.keepPopovers = "";
  bar.setAttribute("role", "search");
  const field = document.createElement("input");
  field.type = "text";
  field.className = "sv-find-field";
  field.placeholder = t("在这个工作表里查找");
  field.setAttribute("aria-label", t("查找"));
  field.spellcheck = false;
  const count = document.createElement("span");
  count.className = "sv-find-count";
  count.setAttribute("aria-live", "polite");
  const button = (name, label, glyph, run) => {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "sv-find-btn";
    node.name = name;
    node.title = label;
    node.setAttribute("aria-label", label);
    node.innerHTML = icon(glyph);
    node.addEventListener("mousedown", (event) => event.preventDefault());
    node.addEventListener("click", run);
    return node;
  };
  const previous = button("previous", t("上一个"), "arrowUp", () => step(-1));
  const next = button("next", t("下一个"), "arrowDown", () => step(1));
  const close = button("close", t("关闭"), "close", () => hide());
  bar.append(field, count, previous, next, close);

  let run = 0; // each find's own number: an answer of an older one dropped
  let hits = [];
  let total = 0;
  let done = true;
  let capped = false;
  let now = -1;
  let typed = 0;
  let again = 0;
  let searched = null; // the words of the last find

  function drawCount() {
    const words = field.value.trim();
    if (!words) count.textContent = "";
    else if (!hits.length) count.textContent = done ? t("无结果") : t("正在查找…");
    else count.textContent = `${now + 1}/${total.toLocaleString()}${done ? (capped ? "+" : "") : "…"}`;
    previous.disabled = next.disabled = !hits.length;
  }
  function lit() {
    show({ hits, now });
    drawCount();
  }
  async function find({ keep = false } = {}) {
    clearTimeout(again);
    const words = field.value.trim();
    searched = words;
    const mine = ++run;
    const was = keep && now >= 0 ? hits[now] : null;
    hits = [];
    total = 0;
    done = !words;
    capped = false;
    now = -1;
    lit();
    if (!words) return;
    for (;;) {
      const answer = await search(words, hits.length).catch(() => null);
      if (mine !== run) return;
      if (!answer?.ok || answer.superseded) {
        done = true;
        lit();
        return;
      }
      hits = hits.concat(answer.hits ?? []);
      total = Math.max(answer.total ?? 0, hits.length);
      done = answer.done === true;
      capped = answer.capped === true;
      if (now < 0 && hits.length) {
        // The file read again: the one gone to before kept where it is still a hit; else the first.
        const at = was ? hits.findIndex(([r, c]) => r === was[0] && c === was[1]) : -1;
        if (!was || at >= 0 || done) {
          now = Math.max(0, at);
          go(hits[now]);
        }
      }
      lit();
      if (done) return;
      // More to read: asked on at once where this answer brought hits, else in a while (a sheet still being read).
      if (!answer.hits?.length) {
        await new Promise((resolve) => (again = setTimeout(resolve, AGAIN)));
        if (mine !== run) return;
      }
    }
  }
  function step(by) {
    if (!hits.length) return;
    now = (now + by + hits.length) % hits.length;
    go(hits[now]);
    lit();
  }
  field.addEventListener("input", () => {
    clearTimeout(typed);
    typed = setTimeout(() => void find(), TYPED_REST);
  });
  field.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      clearTimeout(typed);
      if (field.value.trim() !== searched) return void find();
      step(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      hide();
    }
  });

  function open(words = null) {
    bar.hidden = false;
    if (words !== null && words !== field.value) {
      field.value = words;
      void find();
    }
    field.focus();
    field.select();
  }
  function hide() {
    if (bar.hidden) return false;
    bar.hidden = true;
    run += 1;
    clearTimeout(typed);
    clearTimeout(again);
    hits = [];
    now = -1;
    show({ hits, now });
    back();
    return true;
  }

  return {
    element: bar,
    open,
    hide,
    get shown() {
      return !bar.hidden;
    },
    /** The words looked for (kept with the sheet). */
    get words() {
      return bar.hidden ? "" : field.value;
    },
    /** Another sheet shown, or the file read again: its words looked for there (`words`: the sheet's own, else the field's). */
    again(words = null, { keep = false } = {}) {
      if (bar.hidden) return;
      if (words !== null) field.value = words;
      void find({ keep });
    },
  };
}
