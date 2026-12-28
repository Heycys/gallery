import { t } from "../../../shared/i18n/index.mjs";

// An Excel workbook's find (docs/folders.md "Excel workbooks"): its field stands in the workbench's top bar, in its button's place
// (Ctrl+F, ⌘F, or the button itself; the session's bar `find`, drawn by the workbench's FindField.tsx: a CSV's is the same one;
// till 2026-12-28 a line of this page's floating over the grid's top right). The words are found in the sheet shown alone, in the
// cells' shown text, any case (the server's find: src/server/folder-sheets.mjs find, its hits in the file's order, asked again
// from where it was until it has read the whole sheet, 10,000 at most); where the reader is among them (3/12), Enter the next
// (after the last, the first), Shift+Enter the one before, Esc or × closes it and the hits are no more lit. Each hit's cell lit
// pale yellow, the one gone to selected and brought into view.
// `search(q, after)` the server's answer, `show({ hits, now })` (the hits lit: [r, c, shown] of the sheet's; now an index or
// -1; the bar told again), `go(hit)` the hit gone to, `back()` the focus back to the grid.

/** ms the words rest before they are looked for. */
const TYPED_REST = 180;
/** ms before a find that has read all the sheet read so far asks again (a sheet still being read). */
const AGAIN = 400;

export function createFindBar({ search, show, go, back }) {
  let shown = false;
  let typedWords = "";
  let focus = 0; // when the field was asked to take the focus

  let run = 0; // each find's own number: an answer of an older one dropped
  let hits = [];
  let total = 0;
  let done = true;
  let capped = false;
  let now = -1;
  let typed = 0;
  let again = 0;
  let searched = null; // the words of the last find

  function said() {
    if (!typedWords.trim()) return "";
    if (!hits.length) return done ? t("无结果") : t("正在查找…");
    return `${now + 1}/${total.toLocaleString()}${done ? (capped ? "+" : "") : "…"}`;
  }
  const lit = () => show({ hits, now });
  async function find({ keep = false } = {}) {
    clearTimeout(again);
    const words = typedWords.trim();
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

  /** The field opened, or asked for the focus again; the words it had last are looked for again. */
  function open() {
    const was = shown;
    shown = true;
    focus = Date.now();
    window.parent.focus(); // (the field is the workbench's: a key pressed before it has the focus is none of the grid's)
    if (!was && typedWords.trim()) void find();
    else lit();
  }
  function hide(focused = true) {
    if (!shown) return false;
    shown = false;
    run += 1;
    clearTimeout(typed);
    clearTimeout(again);
    hits = [];
    now = -1;
    lit();
    // (The workbench's word may come once the reader is in the sheet already, a cell open: the focus is not taken from it.)
    if (focused && (!document.hasFocus() || document.activeElement === document.body)) {
      window.focus();
      back();
    }
    return true;
  }

  return {
    open,
    hide,
    get shown() {
      return shown;
    },
    /** The words looked for (kept with the sheet). */
    get words() {
      return shown ? typedWords : "";
    },
    /** The top bar's field (the workbench's protocol.ts BarFind), or null while it is closed. */
    get bar() {
      return shown ? { words: typedWords, hint: t("在这个工作表里查找"), said: said(), steps: hits.length > 0, focus } : null;
    },
    /** What was done in the field: `act` "type" (`words`), "enter", "next", "previous" or "close" (`back`: the focus to the grid). */
    use({ act, words = "", back: focused = false }) {
      if (act === "type") {
        typedWords = String(words);
        clearTimeout(typed);
        typed = setTimeout(() => void find(), TYPED_REST);
      } else if (act === "close") hide(focused);
      else {
        clearTimeout(typed);
        if (typedWords.trim() !== searched) return void find();
        step(act === "previous" ? -1 : 1);
      }
    },
    /** Another sheet shown, or the file read again: its words looked for there (`words`: the sheet's own, else the field's). */
    again(words = null, { keep = false } = {}) {
      if (!shown) return;
      if (words !== null) typedWords = words;
      void find({ keep });
    },
  };
}
