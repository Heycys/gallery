import { t } from "../../../shared/i18n/index.mjs";
import { REF_ASK_CHARS, REF_ASK_LINES, fenceTagOf, placesAlone, rangesSize, referenceText, selectionRanges } from "../../../shared/line-reference.mjs";
import { TEXT_LINE_SHOWN } from "../../../shared/text-tiers.mjs";
import { closeCard, closeMenu, menuOpen, openCard, openMenu } from "../data-view/cards.mjs";
import { el } from "../data-view/tree.mjs";
import { addStyle } from "../ui.mjs";
import { copyText } from "./cards.mjs";

// 复制引用给 Agent on the text page (docs/folders.md "Copying a reference"): the lines selected, with the file's path, their numbers,
// the version of the file they are of (or a word that they are the editor's draft) and the reader's note, as
// src/shared/line-reference.mjs writes it, onto the clipboard. Its ways in:
//   - Ctrl+Alt+C (⌘⌥C), the editor's key (`keys`): at once, no note;
//   - the editor's own menu, Gallery's menu card in place of the browser's (`attach`: a right press anywhere in the editor's scroller,
//     its line numbers too, never in its find bar; the menu key and Shift+F10 at the caret; Shift with the right button the browser's
//     own): 剪切, 复制, 粘贴, 全选, then 复制引用给 Agent and 写一句意见再复制… (a card with a field for the note: Enter copies, never
//     while an input method composes; Shift+Enter a new line; Esc closes it, nothing copied; the editor's focus and selection back
//     as it goes); rows of other parts of the page after them (addTextMenuRows);
//   - the page command `copy-ref` (the top bar's 更多: `command`, the text answered for the workbench to write).
// The selection read as it is that moment (CodeMirror's, never the place gallery status was told 250 ms later). Past REF_ASK_LINES
// lines or REF_ASK_CHARS characters, or with a line the page shows cut (config.cuts: a text shown read only), a card asks first:
// the whole of it (仍然复制, 复制看得到的部分) or the place alone (只复制位置); nothing is cut without the reader's word. The
// clipboard refusing: a card holding the text and a 复制 of its own (a press of the reader's is what the browser waits for).
// Those cards and the clipboard are referenceCopier's, which a JSON's tree's rows (./json.mjs, by copyRanges) and the page of a file
// past 20 MB (./stream.mjs, its whole lines) share; takeMenu is the menu in place of the browser's, the editor's and those rows'.

const STYLE = `
  /* The reference's cards (a note's, a question's, the text when the clipboard refused): Gallery's floating card, as the data
     viewer's (data-view/style.mjs .dv-card), its words the page's UI font; a field with no line round it, on the field's fill. */
  .lr-card { position: fixed; z-index: 30; box-sizing: border-box; width: 340px; max-width: calc(100vw - 16px); padding: 10px 12px 12px; border-radius: var(--ge-r-card);
    background: var(--ge-bg); color: var(--ge-tx); box-shadow: var(--ge-shadow-card); font: 14px/1.5 var(--tv-ui-font); }
  .lr-card * { box-sizing: border-box; }
  .lr-where { margin: 0 0 6px; overflow: hidden; color: var(--ge-tx2); font: 12px/1.5 var(--tv-font); text-overflow: ellipsis; white-space: nowrap; }
  .lr-said { margin: 0 0 6px; color: var(--ge-tx); font-size: 13.5px; }
  .lr-field { display: block; width: 100%; height: 68px; margin: 0; padding: 6px 8px; border: 0; border-radius: var(--ge-r-ctl); outline: 0; resize: none;
    background: var(--ge-field); color: var(--ge-tx); font: inherit; font-size: 13.5px; line-height: 1.5; box-shadow: none; }
  .lr-field:focus { outline: none; box-shadow: none; }
  .lr-field::placeholder { color: var(--ge-tx3); }
  .lr-field[readonly] { height: 120px; font: 12px/1.5 var(--tv-font); }
  .lr-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; }
  .lr-hint { flex: 1 1 auto; min-width: 0; color: var(--ge-tx3); font-size: 12px; }
  /* The editor's menu has rows of words alone: a row's note (why it is grey) starts where their words do. */
  .ge-pop[data-lr-menu] .ge-pop-note { padding-left: 9px; }
`;

// How near the window's bottom the lines copied may end, the workbench's toast standing there (clearOfToast).
const TOAST_CLEAR = 72;
// What scrolls `node`: it or the nearest element round it that scrolls, else null (the window).
function scrollerOf(node) {
  for (let at = node; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight + 1) return at;
  }
  return null;
}

const MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");
const KEY_SAID = MAC ? { mod: "⌘", alt: "⌥", shift: "⇧" } : { mod: "Ctrl", alt: "Alt", shift: "Shift" };
/** A key as the menu's hints say it: "mod+alt+c" is Ctrl+Alt+C (⌘⌥C on a Mac). */
export const keySaid = (combo) => {
  const text = combo.split("+").map((key) => KEY_SAID[key] ?? key.toUpperCase());
  return MAC ? text.join("") : text.join("+");
};

// The rows other parts of the page add to the editor's menu (a Markdown source's 批注…), in the order added.
const extraRows = [];
/**
 * More rows for the text page's menu: `rows(context)` gives menu.mjs rows (or none) each time it opens, after the reference's own,
 * apart by a line. `context`: { view (CodeMirror's), empty (no words selected), editable (the reader may type), reference() (the
 * reference of the selection now: src/shared/line-reference.mjs's object) }. Returns a function that takes them out again.
 */
export function addTextMenuRows(rows) {
  extraRows.push(rows);
  return () => {
    const at = extraRows.indexOf(rows);
    if (at >= 0) extraRows.splice(at, 1);
  };
}

let made = null;
/** The reference of the text page's selection now (src/shared/line-reference.mjs's object, no note), or null before its editor is. */
export const textReference = () => made?.reference() ?? null;

/**
 * A page's own menu in place of the browser's on `element` (the text page's editor, the rows of a file past 20 MB): a right press in
 * it, the menu key, Shift+F10; Shift with the right button the browser's own, as ever; `skip()` true (an input method composing):
 * nothing. `open({ point })`: `point` the pointer's (a rect of no size), null when the keyboard asked for it (the menu key, F10
 * pressed last in `keysOf`, or no place of the pointer's, or no right button: but a Mac's Control with a click is the pointer's).
 */
export function takeMenu(element, { keysOf = element, skip = () => false, open }) {
  // The key pressed last and when: a menu the keyboard asked for is told from Shift with the right button by it.
  let lastKey = { key: "", at: 0 };
  keysOf.addEventListener("keydown", (event) => {
    lastKey = { key: event.key, at: performance.now() };
  }, { capture: true });
  element.addEventListener("contextmenu", (event) => {
    if (event.defaultPrevented) return;
    const keyed = (lastKey.key === "ContextMenu" || lastKey.key === "F10") && performance.now() - lastKey.at < 600;
    const keys = keyed || (!event.clientX && !event.clientY) || (event.button !== 2 && !(MAC && event.ctrlKey));
    if (event.shiftKey && !keys) return;
    if (skip()) return;
    event.preventDefault();
    open({ point: keys ? null : { left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY }, event });
  });
}

/**
 * The cards and the clipboard of a reference whose ranges are read already: the text page's editor's (createLineRef), a JSON's
 * tree's rows (./json.mjs, by createLineRef's copyRanges) and the page of a file past 20 MB (./stream.mjs). `name` the file's name
 * (the toast says it for a whole path), `notice(text, tone)` the workbench's toast. Each call is given `at()` (where its cards stand:
 * a rect of the lines it is of) and `back()` (what has the focus again once a card goes). Returns { copy(ref, options), noteCard(…),
 * saidOf(ref) }.
 */
export function referenceCopier({ name = "", notice }) {
  addStyle(STYLE);
  // What the toast says once it is on the clipboard: the file and the lines (the first range's; how many more), a draft's word.
  function saidOf(ref) {
    const [first] = ref.ranges;
    const shown = ref.full ? name || ref.path : ref.path;
    const lines = first.endLine > first.startLine ? `${first.startLine}–${first.endLine}` : `${first.startLine}`;
    const said = ref.ranges.length > 1 ? t("已复制引用：{0} 第 {1} 行等 {2} 处", shown, lines, ref.ranges.length) : t("已复制引用：{0} 第 {1} 行", shown, lines);
    return ref.draft ? `${said}${t("（编辑器草稿）")}` : said;
  }

  /** Write `ref`'s text: { ok, text }; the clipboard refusing, the card that offers it again. */
  async function write(ref, { at, back }) {
    const text = referenceText(ref);
    const done = await copyText(text);
    back?.();
    if (done) {
      notice(saidOf(ref), "info");
      return { ok: true, text };
    }
    offerCard(ref, text, { at, back });
    return { ok: false, reason: "clipboard" };
  }
  /**
   * Copy reference `ref`: { ok, text } once on the clipboard; { ok: false, reason: "asking" } while a card asks (long, a line cut,
   * or past `most` lines: `ask` false copies it as it is); `answer` (a page command's): its text given back, nothing written. Past
   * `most` lines (a stream's REF_STREAM_MOST) its ranges carry their places alone, said first.
   */
  async function copy(ref, { at, back = null, ask = true, answer = false, most = Infinity } = {}) {
    const size = rangesSize(ref.ranges);
    const alone = size.lines > most;
    if (alone) ref = { ...ref, ranges: placesAlone(ref.ranges) };
    const long = !alone && (size.lines > REF_ASK_LINES || size.chars > REF_ASK_CHARS);
    const cut = alone ? [] : ref.ranges.flatMap((range) => range.cut.map(([line]) => line));
    if (ask && (long || cut.length || alone)) {
      askCard(ref, { long, cut, size, alone, most }, { at, back });
      return { ok: false, reason: "asking" };
    }
    if (answer) return { ok: true, text: referenceText(ref), said: saidOf(ref) };
    return write(ref, { at, back });
  }

  // ---------- the cards ----------
  const where = (ref) => {
    const [first] = ref.ranges;
    const lines = first.endLine > first.startLine ? `${first.startLine}-${first.endLine}` : `${first.startLine}`;
    return el("p", "lr-where", `${ref.path}:${lines}${ref.ranges.length > 1 ? ` …` : ""}`);
  };
  const button = (words, run, { primary = false, act = null } = {}) => {
    const made = el("button", "ge-btn", words);
    made.type = "button";
    if (primary) made.setAttribute("data-primary", "");
    if (act) made.dataset.lrAct = act;
    made.addEventListener("mousedown", (event) => event.preventDefault());
    made.addEventListener("click", () => void run());
    return made;
  };
  /** 写一句意见再复制…: a card for the note of reference `ref` (its place said), then `done(note)` (the copy, asked first as any). */
  function noteCard(ref, { at, back, done }) {
    if (!ref) return;
    let field = null;
    const finish = async () => {
      const note = field.value;
      closeCard();
      await done(note);
    };
    openCard(at(), (card) => {
      card.classList.add("lr-card");
      card.dataset.lrCard = "note";
      card.setAttribute("aria-label", t("写一句意见再复制"));
      field = el("textarea", "lr-field");
      field.placeholder = t("意见（可以不写）");
      field.setAttribute("aria-label", t("意见"));
      field.rows = 3;
      field.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
        if (event.isComposing || event.keyCode === 229) return; // an input method's Enter takes its word
        event.preventDefault();
        void finish();
      });
      const foot = el("div", "lr-foot");
      foot.append(el("span", "lr-hint", t("Enter 复制，Shift+Enter 换行")), button(t("复制"), finish, { primary: true, act: "copy" }));
      card.append(where(ref), field, foot);
    }, { onClose: () => back?.() });
    field?.focus({ preventScroll: true });
  }
  // Long, or with lines the page shows cut: what it is, then the whole of it or the place alone; past `most` lines the place alone.
  function askCard(ref, { long, cut, size, alone, most }, { at, back }) {
    let first = null;
    openCard(at(), (card) => {
      card.classList.add("lr-card");
      card.dataset.lrCard = "ask";
      card.setAttribute("aria-label", t("复制引用给 Agent"));
      card.append(where(ref));
      if (alone) card.append(el("p", "lr-said", t("选中了 {0} 行，超过 {1} 行只能复制位置，不带代码。", size.lines.toLocaleString("en-US"), most.toLocaleString("en-US"))));
      if (long) {
        const chars = size.chars >= 10_000 ? Math.round(size.chars / 1000) * 1000 : size.chars;
        card.append(el("p", "lr-said", t("选中了 {0} 行（约 {1} 字），整段给 Agent 会很长。", size.lines.toLocaleString("en-US"), chars.toLocaleString("en-US"))));
      }
      if (cut.length) {
        const named = cut.slice(0, 5).join(t("、"));
        card.append(el("p", "lr-said", cut.length > 5 ? t("第 {0} 等 {1} 行在这页只显示了前 {2} 字，引用里这几行不完整。", named, cut.length, TEXT_LINE_SHOWN) : t("第 {0} 行在这页只显示了前 {1} 字，引用里这一行不完整。", named, TEXT_LINE_SHOWN)));
      }
      const foot = el("div", "lr-foot");
      const places = async () => {
        closeCard();
        await write({ ...ref, ranges: placesAlone(ref.ranges) }, { at, back });
      };
      if (alone) {
        first = button(t("只复制位置"), places, { primary: true, act: "places" });
        foot.append(first);
      } else {
        first = button(cut.length ? t("复制看得到的部分") : t("仍然复制"), async () => {
          closeCard();
          await write(ref, { at, back });
        }, { primary: true, act: "whole" });
        foot.append(first, button(t("只复制位置"), places, { act: "places" }));
      }
      card.append(foot);
    }, { onClose: () => back?.() });
    first?.focus({ preventScroll: true });
  }
  // The clipboard refused (a browser that wants a press of the reader's first, its permission off): the text, and a 复制 of its own.
  function offerCard(ref, text, { at, back }) {
    openCard(at(), (card) => {
      card.classList.add("lr-card");
      card.dataset.lrCard = "offer";
      card.append(where(ref), el("p", "lr-said", t("没能写进剪贴板。再按一次「复制」，或者自己选中下面的字复制。")));
      const field = el("textarea", "lr-field");
      field.readOnly = true;
      field.value = text;
      const foot = el("div", "lr-foot");
      foot.append(button(t("复制"), async () => {
        if (!(await copyText(text))) return;
        closeCard();
        notice(saidOf(ref), "info");
      }, { primary: true, act: "copy" }));
      card.append(field, foot);
    }, { onClose: () => back?.() });
  }
  return { copy, noteCard, saidOf };
}

/**
 * The reference's parts of the text page. Given: `config` (the page's: `path`, `name`, `ref` (R2: { path, full }), `view`, `cuts`,
 * `cut`, `fetch`), `view()` (CodeMirror's EditorView, null before it is), `state()` ({ draft, version }: what the lines are of now),
 * `editable()` (the reader may type), `lockedSaid()` (why not, in the reader's words), `notice(text, tone)` (the workbench's
 * toast). Returns { keys (CodeMirror's key bindings for the editor), attach(view) (its menu), reference(note), copy(options),
 * command() (the page command copy-ref's answer), openMenuAt(rect), copyRanges(options) (a reference of offsets of a text of its own:
 * a JSON's tree's node) }.
 */
export function createLineRef({ config, view, state, editable, lockedSaid, notice }) {
  const name = String(config.name ?? "");
  const fence = fenceTagOf(config.path ?? name);
  const copier = referenceCopier({ name, notice });

  // What of line `line` (from 1) the page does not show (a text shown read only, its lines cut at TEXT_LINE_SHOWN: config.cuts,
  // [[line from 0, characters cut]]), else undefined; past the cuts the server named (config.cut counts them all), a line as long
  // as a cut one is taken for one.
  function cutAt() {
    if (!config.view) return null;
    const cuts = new Map((config.cuts ?? []).map(([line, more]) => [line + 1, more]));
    const unnamed = (Number(config.cut) || 0) > cuts.size;
    if (!cuts.size && !unnamed) return null;
    return (line, text) => (cuts.has(line) ? cuts.get(line) : unnamed && typeof text === "string" && text.length >= TEXT_LINE_SHOWN - 1 ? null : undefined);
  }
  // A reference of `ranges` (a selection's, of `doc`: CodeMirror's Text or a string), its note `note`, `extra` after its lines.
  function referenceOf(doc, ranges, { note = "", extra = null } = {}) {
    const { draft = null, version = null } = state() ?? {};
    return {
      path: config.ref?.path ?? config.path ?? name,
      full: Boolean(config.ref?.full),
      ranges: selectionRanges(doc, ranges, { cutAt: cutAt() }),
      language: fence,
      version: draft ? null : version ? String(version).slice(0, 8) : null,
      draft,
      extra,
      note,
    };
  }
  /** The reference of the selection now, its note `note`. */
  function reference(note = "") {
    const editor = view();
    if (!editor) return null;
    return referenceOf(editor.state.doc, editor.state.selection.ranges, { note });
  }
  // Where a card of the reference stands: under the selection (at its end's left) where it is drawn, above it when there is no
  // room below (the lines it is of left in view), else near the window's top.
  function anchorOf(editor) {
    const main = editor.state.selection.main;
    const box = editor.coordsAtPos(main.head) ?? editor.coordsAtPos(main.to);
    if (box && box.bottom > 0 && box.top < innerHeight) {
      if (main.empty) return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      const first = editor.coordsAtPos(main.from); // null: above what is drawn
      const last = editor.coordsAtPos(main.to);
      const top = Math.max(0, Math.min(first ? first.top : 0, box.top));
      const bottom = Math.min(innerHeight, Math.max(last ? last.bottom : innerHeight, box.bottom));
      return { left: box.left, right: box.right, top, bottom };
    }
    const scroller = editor.scrollDOM.getBoundingClientRect();
    const left = Math.max(8, scroller.left + 56);
    return { left, right: left, top: 48, bottom: 48 };
  }
  // The editor's focus back (its selection with it) once a card goes, unless the window lost it (a press in the workbench).
  const refocus = () => {
    if (document.hasFocus()) view()?.focus();
  };
  // The editor's cards' place and focus.
  const here = (editor) => ({ at: () => anchorOf(editor), back: refocus });
  // The lines just copied clear of the workbench's toast that says so (components.css .toast: centred, 24px over the window's
  // bottom, some 36px tall; this page's frame reaches that bottom): their last line nearer the bottom than TOAST_CLEAR, what scrolls
  // the editor (the window: style.mjs, the editor as tall as its text) scrolled up as little as clears it, never past their first
  // line's place at its top (a selection taller than that stays). Elsewhere in the window nothing moves (the visual check of
  // 2026-12-16: lines 40-42 at the window's bottom were under the toast).
  function clearOfToast(editor) {
    const main = editor.state.selection.main;
    const last = editor.coordsAtPos(main.to, -1);
    if (!last || last.bottom <= innerHeight - TOAST_CLEAR || last.top >= innerHeight) return;
    const first = editor.coordsAtPos(main.from, 1);
    const scroller = scrollerOf(editor.scrollDOM);
    const top = scroller ? scroller.getBoundingClientRect().top : 0;
    const by = Math.min(last.bottom - (innerHeight - TOAST_CLEAR), first ? Math.max(0, first.top - top - 8) : 0);
    if (by < 1) return;
    let calm = false;
    try {
      calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {}
    (scroller ?? window).scrollBy({ top: by, behavior: calm ? "auto" : "smooth" });
  }

  /**
   * Copy the selection's reference with note `note`: { ok, text } once on the clipboard; { ok: false, reason: "asking" } while a card
   * asks (long, or a line cut: `ask` false copies it whole as it is); `answer` (the page command's): its text given back, nothing
   * written.
   */
  async function copy({ note = "", ask = true, answer = false } = {}) {
    const editor = view();
    if (!editor) return { ok: false, reason: "missing" };
    if (config.fetch) {
      notice(t("还在读取文件，稍后再复制"), "info");
      return { ok: false, reason: "loading" };
    }
    const done = await copier.copy(reference(note), { ...here(editor), ask, answer });
    if (done.ok && view() === editor) clearOfToast(editor); // `answer`: the workbench writes it and says so the same way
    return done;
  }
  /**
   * Copy a reference of `text`'s offsets `from` to `to` (a string of the file's text, no byte order mark: a JSON's tree's node, its
   * place in the text its edits make), `extra` after its lines (the node's path), its cards at `at()` and the focus back to `back()`.
   * Its draft or version the page's (state()), as the editor's lines are.
   */
  function copyRanges({ text, from, to, extra = null, at, back = null, answer = false }) {
    if (config.fetch) {
      notice(t("还在读取文件，稍后再复制"), "info");
      return Promise.resolve({ ok: false, reason: "loading" });
    }
    return copier.copy(referenceOf(String(text ?? ""), [{ from, to }], { extra }), { at, back, answer });
  }

  // 写一句意见再复制…: the note, then the reference with it (asked first as any when long or cut).
  const noteCard = (editor) => copier.noteCard(reference(), { ...here(editor), done: (note) => copy({ note }) });

  // ---------- the editor's menu ----------
  let ours = false; // the menu open is this one (a scroll of the page closes it, as a menu at the pointer stands where it was pressed)
  async function edit(kind) {
    const editor = view();
    if (!editor) return;
    editor.focus();
    let done = false;
    try {
      done = document.execCommand(kind); // CodeMirror's own copy and cut (its clipboard events): what a key does
    } catch {}
    if (done) return;
    const { state: now } = editor;
    const text = now.selection.ranges.filter((range) => !range.empty).map((range) => now.sliceString(range.from, range.to)).join("\n");
    if (!text || !(await copyText(text))) return;
    if (kind === "cut" && editable()) editor.dispatch(now.replaceSelection(""), { userEvent: "delete.cut" });
    refocus();
  }
  async function paste() {
    const editor = view();
    if (!editor) return;
    let text = null;
    try {
      text = await navigator.clipboard.readText();
    } catch {}
    if (text === null) return void notice(t("浏览器没让网页读剪贴板，按 {0} 粘贴", keySaid("mod+v")), "info");
    if (!editable() || view() !== editor) return;
    editor.dispatch(editor.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true });
    editor.focus();
  }
  function selectAll() {
    const editor = view();
    if (!editor) return;
    editor.dispatch({ selection: { anchor: 0, head: editor.state.doc.length }, userEvent: "select" });
    editor.focus();
  }
  /** The editor's menu, standing at `rect` (the pointer's point, or the caret's box). */
  async function openMenuAt(rect) {
    const editor = view();
    if (!editor) return;
    const empty = editor.state.selection.ranges.every((range) => range.empty);
    const writes = editable();
    const loading = Boolean(config.fetch);
    const locked = writes ? null : lockedSaid?.() ?? null;
    const items = [
      { label: t("剪切"), hint: keySaid("mod+x"), disabled: !writes || empty, run: () => void edit("cut") },
      { label: t("复制"), hint: keySaid("mod+c"), disabled: empty, run: () => void edit("copy") },
      { label: t("粘贴"), hint: keySaid("mod+v"), disabled: !writes, run: () => void paste(), ...(locked ? { note: locked } : {}) },
      { label: t("全选"), hint: keySaid("mod+a"), run: selectAll },
      { separator: true },
      { label: t("复制引用给 Agent"), hint: keySaid("mod+alt+c"), disabled: loading, run: () => void copy() },
      { label: t("写一句意见再复制…"), disabled: loading, run: () => noteCard(editor), ...(loading ? { note: t("还在读取文件") } : {}) },
    ];
    const context = { view: editor, empty, editable: writes, reference: () => reference() };
    const more = extraRows.flatMap((rows) => {
      try {
        return rows(context) ?? [];
      } catch {
        return []; // another part's rows that throw: the menu without them
      }
    });
    if (more.length) items.push({ separator: true }, ...more);
    ours = true;
    const label = t("文本的菜单");
    await openMenu(rect, items, { label, icons: false, least: 240, gap: 2, onClose: () => {
      ours = false;
    } });
    document.querySelector(`.ge-pop[aria-label="${CSS.escape(label)}"]`)?.setAttribute("data-lr-menu", ""); // its own look (STYLE)
  }
  addEventListener("scroll", () => {
    if (ours && menuOpen()) closeMenu();
  }, { capture: true, passive: true });

  /** The editor's menu in place of the browser's: a right press in its scroller (its numbers too), the menu key, Shift+F10. */
  function attach(editor) {
    takeMenu(editor.scrollDOM, {
      keysOf: editor.dom,
      skip: () => editor.composing,
      open: ({ point }) => void openMenuAt(point ?? anchorOf(editor)),
    });
  }

  const keys = [{ key: "Mod-Alt-c", preventDefault: true, run: () => (void copy(), true) }];
  made = {
    keys,
    attach,
    reference,
    copy,
    copyRanges,
    /** The page command copy-ref: { ok, text, said } for the workbench to write; { ok: false, reason: "asking" } while the page asks. */
    command: () => copy({ answer: true }),
    openMenuAt,
  };
  return made;
}
