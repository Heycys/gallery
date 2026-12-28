import { t, told } from "../../../shared/i18n/index.mjs";
import { TEXT_ENCODINGS } from "../../../shared/text-tiers.mjs";
import { TEXT_STEP_LEAST, TEXT_STEP_MOST, defaultTextFont, streamLineOf, textKindOf, textLookOf, textStep, textStepOf } from "../../../shared/text-size.mjs";
import { textDigest } from "../../../shared/text-units.mjs";
import { UI_ICONS } from "../../../shared/ui-icons.mjs";
import { closeMenu, openMenu } from "../data-view/cards.mjs";
import { encodingSaid } from "../data-view/model.mjs";
import { el } from "../data-view/tree.mjs";

// How the plain text page reads (docs/folders.md "Plain text"), what the
// editor page (./index.mjs) and the streaming page (./stream.mjs) share:
//   - the font: a .log (a JSON, a YAML and a code file too) in the code's monospace, a .txt in the text font of the page, either changed
//     from the top bar's 显示 (kept in this browser, once for each of the .log, the .json, the YAML, the code files and the .txt);
//   - the size of the text (docs/folders.md "The size of the text"): a step of one pixel from the font's default (shared/text-size.mjs),
//     the 显示 card's one row 字体大小 with ＋, the px it shows and − (the user's of 2026-12-16), kept for the file in Gallery's data
//     folder (the runtime's text-look route: meta.json's textSize, never the file), its 设置为全局默认 applying the same px
//     to all text and source pages (appearance.json's text: text-looks); the page given it in its config (config.look) and told it as it
//     changes (its stream's "text-look <step> [basis]": another tab of it, the default changed);
//   - an encoding other than UTF-8 (a text the server read as GB18030, UTF-16… and shows read only): a line over the text says so
//     ("按 GB18030 显示，只能看；要改请在外部编辑器打开") with a button for the other encodings (kept in this browser per file);
//   - the lines too long (past 10,000 characters: cut by the server): a line over the text says how many, each cut line its own mark
//     ("…还有 N 字", src/editor/surface/cuts.mjs);
//   - a text past 1 MB (TEXT_INLINE_LIMIT), fetched by the page before it draws (its markup carries none): its text, version, hash
//     and whether it edits all of that one read, checked whole (its hash the version's and the text's), else it edits nothing;
//   - a JSON's or YAML's line past 100 KB: the text shown simplified (no syntax colors, no wrapping), a line over the text saying so.

const KEY = "gallery-text-font";
const CHOSEN = "gallery-text-encoding";
const FONTS = ["sans", "mono"];
/** The height of a line of the stream page (./stream.mjs: its rows a height each, whatever the font) at step `step`. */
export const streamLine = streamLineOf;
// The ＋ and − of 字体大小 (the shared plus; a minus its across stroke), in the card's 20px glyphs of 1.25px lines.
const PLUS = `<svg viewBox="0 0 20 20" aria-hidden="true">${UI_ICONS.plus.body}</svg>`;
const MINUS = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.25 10h11.5"/></svg>';

/** The names of the encodings in the line that says a text is shown as one (the data viewer's, with its notes in brackets, apart). */
const NAMES = { "utf-8": "UTF-8", gb18030: "GB18030", big5: "Big5", shift_jis: "Shift_JIS", "utf-16le": "UTF-16 LE", "utf-16be": "UTF-16 BE", "windows-1252": "Windows-1252" };
export const encodingName = (id) => NAMES[id] ?? id;

const store = (action) => {
  try {
    return action();
  } catch {
    return null; // storage off: the default
  }
};
/** The font kind of a file named `name` (its `format`: a code file's is "code", a LaTeX source's "latex"): "mono" (a .log, a .json, a YAML, a code file, a LaTeX source) or "sans" (the rest) unless the reader chose. */
export function fontOf(name, format = null) {
  const kind = textKindOf(name, format);
  const chosen = store(() => localStorage.getItem(`${KEY}:${kind}`));
  return FONTS.includes(chosen) ? chosen : defaultTextFont(kind);
}
function keepFont(name, font, format = null) {
  const kind = textKindOf(name, format);
  store(() => localStorage.setItem(`${KEY}:${kind}`, font));
}
/** The encoding the reader chose for this file before (or null). */
export const chosenOf = (slug) => {
  const kept = store(() => localStorage.getItem(`${CHOSEN}:${slug}`));
  return TEXT_ENCODINGS.includes(kept) ? kept : null;
};
function keepChosen(slug, id) {
  store(() => (id ? localStorage.setItem(`${CHOSEN}:${slug}`, id) : localStorage.removeItem(`${CHOSEN}:${slug}`)));
}

/** The page's look of a text, once (its own sheet: the reading font, the notes). */
export const READING_STYLE = `
  /* A .txt reads in the page's text font; a .log (and any text the reader chose it for) in the code's monospace, 13px on 20px lines
     (./style.mjs; 14px until T3: the reader found a JSON's text large beside its tree's 13px; GitHub shows code at 12px on 20px).
     Either at the window's full width, its line numbers at the left edge and its text after them, as a source reads (the reader's of
     2026-12-13: a measure centring the .txt left its numbers far from the window and from their text). The surface reads these
     variables (src/editor/surface/index.mjs LOOK). 字体大小 (data-size, its step: shared/text-size.mjs textLookOf) sets them on the
     page's root in its own style, a step off the default; at the default these: the monospace 13px on 20px, the text font 15.5px on
     27px, the line numbers 12px. */
  .tv[data-font="sans"] {
    --tv-font: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", Helvetica, Arial, sans-serif;
    --tv-size: 15.5px;
    --tv-line: 27px;
    --tv-number-size: 12px;
  }
  /* 显示's 字体大小 (the user's of 2026-12-16): one row as tall as the card's others, its words where theirs are (9px in), then at its
     right ＋, the px shown and − (in that order, the user's), the two buttons square icon buttons of the card's (no line, no fill at
     rest, the card's row grey under the pointer or the keys, a step deeper pressed, an end reached grey and off), the number between
     them in the card's words' color at 13px, its figures of one width (13 and 15.5 take the same room); 7px in at the right, so that
     −'s line ends where the › of 字体 above it does (its 16px box 9px in, its tip 6px inside it). */
  .tv-size-row { display: flex; align-items: center; gap: 2px; height: 28px; padding: 0 7px 0 9px; }
  .tv-size-words { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tv-step { flex: none; display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; margin: 0; padding: 0; border: 0; border-radius: var(--ge-r-ctl);
    background: none; color: var(--ge-ico); cursor: pointer; }
  .tv-step svg { display: block; width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; stroke-linejoin: round; }
  .tv-step[data-active]:not(:disabled) { background: var(--ge-hover-row); }
  .tv-step:active:not(:disabled) { background: var(--ge-press); }
  .tv-step:disabled { cursor: default; opacity: var(--ge-off); }
  .tv-step:focus-visible { outline: none; background: var(--ge-hover-row); }
  .tv-size-number { flex: none; min-width: 34px; text-align: center; color: var(--ge-tx); font-size: 13px; font-variant-numeric: tabular-nums; }
  /* 预览条's row (./strip.mjs): a row of the card's own (menu.mjs .ge-pop-row) with Gallery's switch at its right (30 x 18, its knob 14, as board/settings.mjs has it). */
  .tv-switch { position: relative; flex: none; width: 30px; height: 18px; border-radius: 9px; background: var(--ge-switch-track); transition: background 160ms cubic-bezier(.32, .72, 0, 1); }
  .tv-switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 7px; background: #fff; transition: left 160ms cubic-bezier(.32, .72, 0, 1), width 160ms cubic-bezier(.32, .72, 0, 1); }
  [aria-checked="true"] > .tv-switch { background: var(--ge-control-blue); }
  [aria-checked="true"] > .tv-switch::after { left: 14px; }
  :active > .tv-switch::after { width: 17px; }
  [aria-checked="true"]:active > .tv-switch::after { left: 11px; }
  @media (prefers-reduced-motion: reduce) { .tv-switch, .tv-switch::after { transition: none; } }
  .tv-sizes { display: flex; gap: 4px; padding: 0 3px; }
  .tv-size { flex: 1 1 0; min-width: 0; display: flex; align-items: center; justify-content: center; height: 28px; margin: 0; padding: 0 4px; border: 0; border-radius: var(--ge-r-ctl);
    background: none; color: var(--ge-tx); font: inherit; font-size: 14px; white-space: nowrap; cursor: pointer; }
  .tv-size[data-active] { background: var(--ge-hover-row); }
  .tv-size:active { background: var(--ge-press); }
  .tv-size[aria-checked="true"] { color: var(--ge-accent-text); }
  .tv-size:focus-visible { outline: none; background: var(--ge-hover-row); }
  .ge-pop-sep:has(+ .tv-sizes-apply) { margin: 8px 9px 4px; }
  .tv-note { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; margin: 0; padding: 8px 24px; font: 13px/1.5 var(--tv-ui-font); color: var(--ge-tx2); background: var(--ge-fill); }
  .tv-note-words { flex: 1 1 auto; min-width: 0; }
  .tv-note-button { flex: none; height: 26px; padding: 0 8px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-tx); font: inherit; cursor: pointer; }
  .tv-note-button:hover, .tv-note-button[aria-expanded="true"] { background: var(--ge-hover); }
  .tv-note-button:active { background: var(--ge-press); }
  .tv-note-button:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ge-focus); }
  .tv-cut { margin-left: 6px; color: var(--ge-tx3); font: italic 12px/1 var(--tv-ui-font); user-select: none; white-space: nowrap; }
`;
let installed = false;
export function installReadingStyle() {
  if (installed) return;
  installed = true;
  const style = document.createElement("style");
  style.textContent = READING_STYLE;
  document.head.append(style);
}

/** The words of a cut line's mark. */
export const cutSaid = (more) => t("…还有 {0} 字", Number(more).toLocaleString("en-US"));

/**
 * The line over the text that says what the page shows it as (an encoding other than UTF-8; lines cut; a long line shown
 * simplified), or null for a UTF-8 text with no cut shown as ever: `config.encoding` ({ id, guessed, chosen, partial }),
 * `config.cut`, `config.simple` (said while the text shows: `textShown()`, false in a JSON's tree); `choose` its button opens the
 * encodings.
 */
export function noteOf(config, { choose, textShown = () => true }) {
  const info = config.encoding;
  const cut = Number(config.cut) || 0;
  const simple = Boolean(config.simple) && !config.view && textShown();
  if (!info && !cut && !simple) return null;
  const note = el("div", "tv-note");
  note.setAttribute("role", "note");
  note.dataset.tvNote = "";
  const words = [];
  if (info) {
    const name = encodingName(info.id);
    words.push(info.chosen ? t("按 {0} 显示，只能看；要改请在外部编辑器打开", name)
      : info.partial ? t("这个文件的末尾是半个字符（可能正在写入），按 UTF-8 显示，只能看；要改请在外部编辑器打开")
      : info.guessed ? t("这个文件不是 UTF-8，按 {0} 显示，只能看；要改请在外部编辑器打开", name)
      : t("这个文件是 {0} 编码，只能看；要改请在外部编辑器打开", name));
  }
  if (cut) words.push(t("有 {0} 行太长，每行只显示前 10,000 字", Number(cut).toLocaleString("en-US")));
  if (simple) words.push(t("长行用了简化显示：有一行超过 100 KB，不着色、不自动换行"));
  note.append(el("span", "tv-note-words", words.join(" ")));
  if (info) {
    const button = el("button", "tv-note-button", t("切换编码"));
    button.type = "button";
    button.setAttribute("aria-haspopup", "menu");
    button.addEventListener("click", () => choose(button));
    note.append(button);
  }
  return note;
}

/** The rows of the menu of encodings: each of TEXT_ENCODINGS, the one now shown ticked, then 自动识别 (the file's own). */
export function encodingRows(config, run) {
  const now = config.encoding?.id ?? "utf-8";
  const chosen = Boolean(config.encoding?.chosen);
  return [
    { title: t("编码") },
    ...TEXT_ENCODINGS.map((id) => ({ label: encodingSaid(id), current: id === now, run: () => run(id) })),
    { separator: true },
    { label: chosen ? t("恢复自动识别") : t("自动识别（现在用的）"), disabled: !chosen, run: () => run(null) },
  ];
}

/** Where a top bar button is, in this frame's coordinates (the session's anchor), as a rect a menu stands under. */
export function rectOf(anchor) {
  return anchor && ["left", "top", "right", "bottom"].every((side) => Number.isFinite(anchor[side]))
    ? { left: anchor.left, right: anchor.right, top: Math.max(anchor.top, -40), bottom: Math.max(anchor.bottom, 2), width: anchor.right - anchor.left, height: 0 }
    : { left: innerWidth - 48, right: innerWidth - 8, top: 0, bottom: 2, width: 40, height: 0 };
}

/**
 * What a page shows its text by: { root (the element whose data-font and data-size are the look), font, size (its step), setFont(kind),
 * setSize(step), toldSize(step), menu(anchor), menuOpen, closeMenu(), showNote… } — `config` the page's, `name` its file's name,
 * `post(route, body)` its requests (字体大小 kept: none, it is not), `notice(text, tone)` the workbench's toast, `onFont()` after
 * the font or its size changed (the editor measures again), `onEncoding(id|null)` the reader chose one (the page reads the file
 * again by it), `onMenu(open)` the 显示 card opened or closed (the top bar told: its button pressed while it is open closes it),
 * `strip` the page's preview strip (./strip.mjs createStrip: its switch 预览条 in the card, where the pane has room for one), if any.
 */
export function createReading({ config, root, name, slug, post = null, notice = () => {}, onFont = () => {}, onEncoding = () => {}, onMenu = () => {}, textShown = () => true, strip = null }) {
  installReadingStyle();
  let font = fontOf(name, config.format);
  root.dataset.font = font;
  // 字体大小: the step that shows (shared/text-size.mjs), what the server said last (a choice it refused goes back to that), the
  // choices sent and not answered (in order, one after the other: the last one's answer is what shows), the row of the card open
  // (its number and its two buttons follow).
  let size = textStep(config.look?.size);
  let basis = config.look?.basis;
  let kept = { size, basis };
  let sending = 0;
  let sends = Promise.resolve();
  let sizeRow = null; // { number, up, down } of the card open
  // The step's sizes on the page's root (its own style: a step off the default; the default the sheet's), its row of the card told.
  const paint = () => {
    root.dataset.size = String(size);
    const look = textLookOf(size, font, basis);
    for (const [name, value] of [["--tv-size", look.px], ["--tv-line", look.line], ["--tv-number-size", look.number]]) {
      if (size === 0 && !basis) root.style.removeProperty(name);
      else root.style.setProperty(name, `${value}px`);
    }
    if (!sizeRow) return; // (made before its card shows: its number from the first frame)
    sizeRow.number.textContent = String(look.px);
    sizeRow.up.disabled = size >= TEXT_STEP_MOST;
    sizeRow.down.disabled = size <= TEXT_STEP_LEAST;
  };
  paint();
  const showSize = (next) => {
    if (next.size === size && next.basis === basis) return;
    size = next.size;
    basis = next.basis;
    paint();
    onFont(font);
  };
  // The stream reports our writes in order, including a newer change from another tab.
  // Only use the HTTP reply if no stream update arrived while it was in flight.
  const saveSize = async (route, body) => {
    const before = kept;
    const answer = await post(route, body);
    if (answer?.ok && kept === before) kept = answer.look;
    return answer;
  };
  // A size chosen in the card (＋, −): shown at once, then kept for the file (one request after another); refused, the size the
  // server keeps shows again and the workbench says why.
  const chooseSize = (next) => {
    if (textStepOf(next) === null || !post) return;
    showSize({ size: next, basis });
    sending++;
    sends = sends.then(async () => {
      const answer = await saveSize("/__gallery/folder/text-look", { size: next });
      sending--;
      if (!answer?.ok) notice(told(answer) ? t("字体大小没有保存：{0}", told(answer)) : t("字体大小没有保存"), "error");
      if (!sending) showSize(kept);
      return Boolean(answer?.ok);
    });
  };
  // 设置为全局默认: wait for pending steps, then apply the visible number across all folders.
  const applySize = () => {
    if (!post) return;
    const shown = { font, size, basis: basis ?? font };
    const needsSave = sending > 0;
    sends = sends.then(async (saved) => {
      if (needsSave && !saved) return false; // preserve the error and other files' choices
      const answer = await saveSize("/__gallery/folder/text-looks", shown);
      if (answer?.ok && !sending) showSize(kept);
      notice(answer?.ok ? t("已同步所有文件夹的源码和纯文本字号") : told(answer) ? t("全局默认设置失败：{0}", told(answer)) : t("全局默认设置失败"), answer?.ok ? "info" : "error");
      return Boolean(answer?.ok);
    });
  };
  // A row of the menu card: `cells` buttons side by side (menu.mjs's grid: the pointer and the keys move over them, Enter clicks).
  const row = (cells, className = "") => {
    const node = el("div", `tv-sizes${className ? ` ${className}` : ""}`);
    node.append(...cells);
    return { node, cells, columns: cells.length };
  };
  // 字体大小's row: its words, then ＋ (a step up), the px shown, − (a step down); the two buttons the card's grid of two (the
  // pointer and ← → move over them, Enter presses one), the card staying open as they are pressed.
  const stepButton = (way) => {
    const button = el("button", "tv-step");
    button.type = "button";
    button.dataset.textStep = way;
    button.innerHTML = way === "up" ? PLUS : MINUS;
    button.setAttribute("role", "menuitem");
    button.setAttribute("aria-label", way === "up" ? t("增大字号") : t("减小字号"));
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      const next = Math.min(TEXT_STEP_MOST, Math.max(TEXT_STEP_LEAST, size + (way === "up" ? 1 : -1)));
      if (next !== size) chooseSize(next);
    });
    return button;
  };
  const sizeRowItem = () => {
    const node = el("div", "tv-size-row");
    const words = el("span", "tv-size-words", t("字体大小"));
    const up = stepButton("up");
    const down = stepButton("down");
    const number = el("span", "tv-size-number");
    number.dataset.textSizeNumber = "";
    number.setAttribute("aria-live", "polite");
    node.setAttribute("role", "group");
    node.setAttribute("aria-label", t("字体大小"));
    node.append(words, up, number, down);
    sizeRow = { number, up, down };
    paint();
    return { node, cells: [up, down], columns: 2 };
  };
  // 预览条: on or off for every text, the card staying open.
  const stripRow = () => {
    const button = el("button", "ge-pop-row");
    button.type = "button";
    button.dataset.textStrip = "";
    button.setAttribute("role", "menuitemcheckbox");
    button.setAttribute("aria-checked", String(strip.on));
    button.append(el("span", "ge-pop-label", t("预览条")), el("span", "tv-switch"));
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      strip.turn(!strip.on);
      button.setAttribute("aria-checked", String(strip.on));
    });
    return { node: button, cells: [button], columns: 1 };
  };
  const applyButton = () => {
    const button = el("button", "tv-size tv-size-apply", t("设置为全局默认"));
    button.type = "button";
    button.dataset.textSizeApply = "";
    button.setAttribute("role", "menuitem");
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => applySize());
    // Its tooltip (the menu's own module, loaded with the menu: never on the page's first load).
    void import("../tooltip.mjs").then(({ tooltip }) => tooltip(button, t("应用到所有文件夹的源码和纯文本视图，替换单独设置的字号")), () => {});
    return button;
  };
  let menuShown = false; // the 显示 card open (its own: the encodings' menu of the note is another)
  let menus = 0; // the 显示 cards opened
  let note = null;
  const showNote = (anchorRoot) => {
    note?.remove();
    note = noteOf(config, { textShown, choose: (button) => openMenu(button, encodingRows(config, (id) => choose(id)), { label: t("编码"), least: 240, icons: false, align: "end" }) });
    if (note) anchorRoot.prepend(note);
  };
  function choose(id) {
    keepChosen(slug, id);
    onEncoding(id);
  }
  return {
    get font() {
      return font;
    },
    setFont(kind) {
      if (!FONTS.includes(kind) || kind === font) return;
      font = kind;
      keepFont(name, kind, config.format);
      root.dataset.font = kind;
      paint(); // the step in the other font's px
      onFont(kind);
    },
    /** The step shown (shared/text-size.mjs). */
    get size() {
      return size;
    },
    get basis() {
      return basis;
    },
    /** 字体大小 chosen (a step): shown at once and kept for the file. */
    setSize: (value) => chooseSize(textStepOf(value)),
    /** The step the server says the page shows now (its stream's "text-look <step> [basis]"): taken unless a choice of this page is on its way. */
    toldSize(value) {
      const [raw, basis] = String(value).split(" ");
      const step = textStepOf(raw);
      if (step === null || (basis !== undefined && !FONTS.includes(basis))) return;
      kept = { size: step, basis };
      if (!sending) showSize(kept);
    },
    /** Whether the 显示 card is open. */
    get menuOpen() {
      return menuShown;
    },
    /** The 显示 card closed (the top bar's 显示 pressed while it is open). */
    closeMenu() {
      if (menuShown) closeMenu();
    },
    /** The line over the text drawn again from `config` (its encoding or cut changed), inside `parent`. */
    showNote,
    /** The menu of the top bar's 显示, under `anchor` (the session's), `done` once it closes. */
    menu(anchor, done = () => {}) {
      const rows = [
        { title: t("显示") },
        { label: t("字体"), hint: font === "mono" ? t("等宽") : t("比例"), submenu: () => [
          { label: t("比例字体"), current: font === "sans", run: () => this.setFont("sans") },
          { label: t("等宽字体"), current: font === "mono", run: () => this.setFont("mono") },
        ], icons: false, compact: true },
        ...(config.encoding ? [{ label: t("编码"), hint: encodingName(config.encoding.id), submenu: () => encodingRows(config, (id) => choose(id)).slice(1), icons: false }] : []),
        ...(strip?.fits && textShown() ? [stripRow()] : []),
        // 字体大小 (T3; one row since the user's of 2026-12-16, no title over it): a page that cannot keep it (no requests) has none.
        ...(post ? [
          sizeRowItem(),
          { separator: true },
          row([applyButton()], "tv-sizes-apply"),
        ] : []),
      ];
      // As wide as a document's 字体与布局 card (224px).
      // Open from now (a card of before closing as this one opens says nothing: it is not the one open).
      const opened = ++menus;
      menuShown = true;
      onMenu(true);
      void openMenu(rectOf(anchor), rows, { label: t("显示"), least: 224, icons: false, align: "end", onClose: () => {
        if (opened === menus) {
          sizeRow = null;
          menuShown = false;
          onMenu(false);
        }
        done();
      } });
    },
  };
}

// The page made again at most once in RELOAD_QUIET for a text whose read was of another shape than its page (the file changed in
// between): a file changing all the while says so on the page (`problem` "read") rather than loading it again and again.
const RELOADED = "gallery-text-reloaded";
const RELOAD_QUIET = 5000;
function reloadOnce(config, reload) {
  const key = `${RELOADED}:${config.slug}`;
  const last = Number(store(() => sessionStorage.getItem(key))) || 0;
  if (Date.now() - last < RELOAD_QUIET) return false;
  store(() => sessionStorage.setItem(key, String(Date.now())));
  reload();
  return true;
}
// The page's text not read (`failed`: why): the page that says so, nothing of it edits (no text, no version, no hash).
function unread(config, failed) {
  Object.assign(config, { text: "", version: null, sse: null, editable: false, why: "read", problem: "read", failed, fetch: false, tree: false, treeEdit: false });
}
/** Whether a read `got` is of another shape than page `config` drew for (its tier, shown or edited, its tree built): a long line simplified or not is taken as it is (the editor not made yet). */
export const shapeMoved = (config, got) => (got.tier ?? "edit") !== (config.tier ?? "edit") || Boolean(got.view) !== Boolean(config.view) || Boolean(got.tree) !== Boolean(config.tree);

/**
 * The text of a page that is not in its markup (past TEXT_INLINE_LIMIT: `config.fetch`) or is to be read by an encoding the
 * reader chose before: fetched with `post` (the page's) and put in `config`, with its version, its hash and whether it edits, all
 * of that one read (the size tiers of 2026-12-12). A read refused while the file is busy or the server away is asked again a few
 * times; a read that fails, or whose text is not whole (its hash not the version's, or not its text's: `digest`, WebCrypto's), is
 * a page that says so and edits nothing (`problem` "read"). A read of another shape (shapeMoved: the file changed since the page
 * was made) makes the page again, once (`reload`).
 */
export async function loadText(config, post, { digest = textDigest, reload = () => location.reload(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), tries = 3 } = {}) {
  const before = config.encoding ? chosenOf(config.slug) : null;
  const again = before && !config.encoding?.chosen && before !== config.encoding?.id;
  if (!config.fetch && !again) return;
  let got = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt) await wait(400 * attempt);
    got = await post("/__gallery/folder/text-read", again ? { encoding: before } : {});
    if (got?.ok || (got?.reason !== "busy" && got?.reason !== "offline")) break;
  }
  if (!got?.ok) {
    if (config.fetch) unread(config, got?.reason ?? "failed");
    return;
  }
  if (shapeMoved(config, got)) {
    if (reloadOnce(config, reload)) return;
    return void unread(config, "moved");
  }
  if (config.fetch && !got.view && !got.problem) {
    const hashed = typeof got.version?.source === "string" && got.version.source === `h:${got.sse}`;
    const whole = hashed && typeof got.text === "string" && (await digest(got.text).catch(() => null)) === got.sse;
    if (!whole) return void unread(config, "version");
  }
  Object.assign(config, { text: got.text, version: got.version ?? null, sse: got.sse, editable: Boolean(got.editable), why: got.why ?? null, size: got.size, problem: got.problem ?? null, encoding: got.encoding ?? null, cuts: got.cuts ?? [], cut: got.cut ?? 0, treeEdit: Boolean(got.treeEdit), simple: Boolean(got.simple), opens: got.opens ?? config.opens, fetch: false });
}
