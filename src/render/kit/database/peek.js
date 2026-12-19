// A record's details: at the window's right side (the view's 打开记录 侧边: a panel the window's height, a line and
// a faint shadow at its left, nothing behind it dimmed) or in its middle (居中: a card over a veil). A bar at their
// top: at the side 收起, 居中打开, the record before and after (↑ ↓) and which one it is of how many, ··· (the
// record's menu) at its right; in the middle 在侧边打开, ↑ ↓, which one, ··· and 关闭 at its right. Then the
// title, each column's value (its label pressed: the column's menu, its name typed where it stands; its value
// pressed: edited where it stands, as a table's cell is) and, under a line, the body. At the side the first six
// columns show and the others fold under 另外 N 个属性 (open or folded the reader's own, kept in the page's state);
// in the middle every column shows, in two columns of them where there is room, and so at the side too where the
// details are TWO wide or wider (the user's 2026-11-29), switching as a drag of their edge or the window goes past it,
// in the same frame; at the side they are half the window wide by default (WIDTH to WIDEST), so a wide one gives
// that. At the side the left edge drags to change the width (the reader's own too) and, pressed without a drag, puts the details away; Esc does too. The edge
// is drawn as the workbench's sidebar's is (the user's 2026-11-29: the same gray line, as wide, shown as the pointer
// comes onto it and while it drags, from the window's top to its bottom): 4px across the details' left edge, fixed
// against the window, its 2px line inside them over their own line. In the workbench its part over the top bar is
// the workbench's (doc-record-band's `edge`), the two lit together and either dragged (doc-record-edge: the
// workbench's pointer on its part, as a hover, a press, a move and a release). The details stand in the top layer (a
// popover) so that nothing of the page (the editor's buttons beside a block, an annotation's mark) covers them; at
// the side they slide in from the window's right edge and out again as the workbench's sidebar does (its clock and
// its curve), the page's own scrollbar out of sight meanwhile, so that the one scrollbar at the window's right is the
// details' own (the page under it still scrolls by the wheel).
//
// In the workbench the details at the side reach the window's top: their bar is lent to whoever shows the page
// (doc-record-band, cancelable: the page's session hands it to the workbench, which draws it in its top bar, at
// the details' width over its right end, and says so by cancelling it), and the details start under it at the
// page's top. What the bar says (its tools, their words, which are off, which one of how many), the details'
// width, colors and shadow, and their coming and going (told as they start to slide, so that the workbench's part
// slides in the same frame) are told again as they change; a press on a tool there comes back as
// doc-record-tool and is run as a press on the bar's own. Nothing takes the bar (a page alone, a presentation, an
// export): it is drawn in the details at their top.
//
// A record's body is the document's own blocks (src/shared/database.mjs: a slot of the database's pages, which
// the page editor edits as any flow): the details are drawn in the pages element itself, made the details for as
// long as they show (the slot stays where the file has it, the others hidden, the details' head drawn before it),
// and marked a surface of the document (data-doc-surface), so that the editor draws its tools there, over the
// details. A record with none yet is drawn so too, around the body the page makes for it (doc-database-body,
// `provisional`: a slot holding an empty paragraph, or one of its old notes, which the file has not got): the same
// editor, nothing written by opening it or clicking in it; the first change made there makes it the file's, one step
// of undo with the drawing's write that gives its row an id and takes its notes away (`write`), and nothing on the
// screen moves as it does (the same slot, the same paragraph, the caret where it is). The details going, or going to
// another record, it is taken away again (`drop`) where it is still none. Where nothing takes edits (an export) a
// body shows as it is, read only, and a record with none its notes.
//
// Its record template (a slot of its pages named "template", src/shared/database.mjs templateOf: the body each record
// made on the page starts with) is shown in the same details where the page edits (store.ui.template: 视图设置 › 记录模板,
// app.js openTemplate): their bar at the side 收起, 居中打开 and, where which one of how many would be, 记录模板 in gray,
// ··· holding 删除模板 alone; in the middle 在侧边打开, 记录模板, ··· and 关闭; no title and no values, a gray line
// (新建的记录会带上这里的正文。) over its blocks, which the page edits as any body's. A record's blank body (none yet, or
// empty paragraphs alone) shows 使用记录模板 over it where there is a template holding something, the page copying it in
// (doc-database-template `apply`), gone as the body holds words.
import { titleProp } from "../../../shared/grid/types.mjs";
import { defaultOpen } from "./layouts.js";
import { headNameInput } from "../../../shared/grid/name-field.mjs";
import { newPropMenu, propMenu } from "../../../shared/grid/column-menu.mjs";
import { isInlineEditable, openEditor } from "../../../shared/grid/editors.mjs";
import { attr, fit, h, text, toggle, kids } from "../../../shared/grid/dom.mjs";
import { icon, sharedIcon, typeIcon } from "../../../shared/grid/icons.mjs";
import { anyOpen, item, pop } from "../../../shared/grid/menu.mjs";
import { valueView } from "../../../shared/grid/values.mjs";
import { gridHost } from "./grid-host.js";
import { w } from "./words.js";
import { RECORD_ATTRIBUTE, bodyOf, databasePages, newRecordId, templateOf } from "../../../shared/database.mjs";
import { PROVISIONAL } from "../../../shared/provisional.mjs";
import { isTypeCatch } from "../../../shared/type-catch.mjs";

// px, the side's width by default: as Notion's side peek (its getSidePeekWidth), half the page's window (in the
// workbench its frame's), no narrower than WIDTH and no wider than WIDEST, so that a wide window gives details wide
// enough for their values two to a row (TWO) without a drag (the user's 2026-12-04: at 560px whatever the window
// they never were). It follows the window as it changes, where the reader has no width of their own.
const WIDTH = 560;
const WIDEST = 980;
const LEAST = 380;
const DRAG = 3; // px a press on the edge moves before it drags
const SLIDE = 280; // ms, the workbench's sidebar's (--sbDur)
const EASE = "cubic-bezier(.32, .72, 0, 1)"; // its curve (--easeSheet)
const FADE = 120; // ms, the details coming and going for a reader who asks for less motion: their opacity alone
const FIRST = 6; // the columns the details at the side show before 另外 N 个属性
// px, the details at the side this wide or wider show every column, two to a row as in the middle. 750 until the
// user's 2026-12-04, each of the two then as wide as one of the middle's card (310px; its padding 48px a side, its line
// 1px, 32px between); 620 so that a 1920 screen at 125% (a 1536px window) with the sidebar open, 633px of details,
// stands two to a row, each column about 245px at 620 (the user chose it knowing the columns are narrower).
const TWO = 620;
let peeks = 0; // each database's details their own name among the page's, in what they lend
/** What the details of a database's record template go by where a record's id would (no record's id may hold a "#"). */
export const TEMPLATE = "#template";
// Whether a body holds nothing a reader wrote: empty paragraphs alone (none at all too), what the kit drew in it aside.
const blankBody = (slot) => [...slot.children].filter((child) => !child.hasAttribute("data-doc-dev")).every((child) => child.localName === "p" && !child.textContent.trim() && !child.querySelector("img, [data-ge-atom], .doc-math-inline"));
/** The mark on the slot of the body shown, and on the pages element while it is the details. */
export const SHOWN = "data-doc-shown";
export const PEEK = "data-doc-peek";
export const SURFACE = "data-doc-surface";

const still = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

// The page's own scrollbar while details stand at the side (one of any database of the page): out of sight, its
// room the page's padding on its right meanwhile (--doc-page-bar, as a detail card's: what is fixed against the
// window's right side stands where it was), so that nothing of the page moves and the details reach the window's
// edge, their scrollbar where the page's was. The room the details take on the page's right besides (--doc-side-room,
// their width): what stands at the page's bottom beside its content (the editor's bar of an Agent's changes, its notices
// and panels) stands in what is left, not under them (2026-11-29), said again as it changes (doc-side-room: as they come,
// as a drag of their edge ends, as they start to go, so that what moved aside goes back as they slide away). In a sheet
// the document adopts, so none of it is in the markup; written only then (a rule on the root restyles the whole page).
let sides = 0;
let barSheet = null;
let pageRoom = 0; // px, the page's scrollbar's
let sideWidth = 0; // px, the details' at the side
function writeSheet() {
  try {
    if (!barSheet) {
      barSheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, barSheet];
    }
    barSheet.replaceSync(`@media screen { :root.doc-peek-side { scrollbar-width: none; --doc-side-room: ${sideWidth}px; } :root.doc-peek-side::-webkit-scrollbar { display: none; } :root.doc-peek-side.doc-peek-gutter { padding-right: ${pageRoom}px; --doc-page-bar: ${pageRoom}px; } }`);
  } catch {}
}
function pageBar(on) {
  const root = document.documentElement;
  sides = Math.max(0, sides + (on ? 1 : -1));
  if (on && sides === 1) {
    pageRoom = innerWidth - root.clientWidth;
    writeSheet();
    root.classList.add("doc-peek-side");
    root.classList.toggle("doc-peek-gutter", pageRoom > 0);
  } else if (!on && sides === 0) root.classList.remove("doc-peek-side", "doc-peek-gutter");
}
function sideRoom(width) {
  const room = Math.max(0, Math.round(width));
  if (room === sideWidth) return;
  sideWidth = room;
  writeSheet();
  dispatchEvent(new Event("doc-side-room"));
}

/** The details of the record open (store.ui.peek), drawn in the store's layer or in its database's pages: { update(change), destroy() }. */
export function createPeek(store, db) {
  let shown = null; // { id, mode, slot, root, panel, pin, chrome, ... } of the record drawn
  let editing = null; // { propId, handle } a value edited
  let renaming = null; // { propId, input } a label's name typed
  let menu = null; // the column's menu open from a label
  const leaving = new Set(); // details sliding away: { panel, end }
  let spare = null; // the body the page made for a record with none yet, drawn in its details: { row, record, slot }
  let keeping = null; // the slot details are being drawn in again, which no details sliding away take with them
  let rowMenu = null; // the record's menu open from the bar's ···
  const key = `database-${++peeks}`; // what these details are called in what they lend

  const order = () => store.rowsOf().rows.map((row) => row.id);
  const modeOf = () => store.view.open || defaultOpen(store.view.layout);
  const widthOf = () => Math.max(LEAST, Math.min(maxWidth(), store.reading.peekWidth || byDefault()));
  const byDefault = () => Math.round(Math.max(WIDTH, Math.min(WIDEST, innerWidth / 2)));
  const maxWidth = () => Math.max(LEAST, Math.min(1100, innerWidth - 320));
  const notesOf = () => store.doc.props.find((prop) => prop.notes) ?? null;

  function close() {
    store.flush();
    store.setUi({ peek: null, template: false });
  }

  function go(id) {
    if (!id) return;
    endEdit();
    store.flush();
    store.setUi({ peek: id });
  }

  // 居中打开 / 在侧边打开: the view's 打开记录 switched, as its settings switch it (written where the reader's changes are).
  function switchMode() {
    const next = modeOf() === "side" ? "center" : "side";
    endEdit();
    store.flush();
    db.updateView({ open: next === defaultOpen(store.view.layout) ? undefined : next });
  }

  // ···: the record's menu (its row's), at the button or where the workbench says its own is; pressed again, closed.
  function openMore(anchor) {
    if (rowMenu?.open) {
      rowMenu.close();
      rowMenu = null;
      return;
    }
    if (shown?.template) rowMenu = store.editable ? pop(store.layer, anchor, { width: 200, build: (card, api) => card.append(item({ icon: "trash", label: w("删除模板"), danger: true, onClick: () => { api.close(); removeTemplate(); } })) }) : null;
    else if (shown) rowMenu = db.openRowMenu(shown.id, anchor) ?? null;
  }

  // ---------- its record template ----------
  // 删除模板: the page takes it away with its blocks (one step); the details go as it does (bodies).
  function removeTemplate() {
    store.flush();
    store.host.dispatchEvent(new CustomEvent("doc-database-template", { bubbles: true, cancelable: true, detail: { remove: true } }));
  }
  // Whether the database has a template holding something to copy (the page copies nothing of one of empty paragraphs).
  const templateHolds = () => {
    const slot = templateOf(store.host);
    return Boolean(slot) && !blankBody(slot);
  };
  // 使用记录模板 shown over a record's blank body where the page edits and there is a template to copy.
  function useShown(part = shown) {
    if (!part?.use) return;
    part.use.hidden = !(store.editable && part.slot && templateHolds() && blankBody(part.slot));
  }
  // 使用记录模板 pressed: the page puts a copy of the template in the body (one step; the record's id on its row where its body
  // was made for it before its first word: giveId), or says why not.
  function useTemplate() {
    if (!shown?.slot || shown.template) return;
    const record = spare && spare.slot === shown.slot ? spare.record : shown.id;
    const detail = { apply: { record } };
    if (store.host.dispatchEvent(new CustomEvent("doc-database-template", { bubbles: true, cancelable: true, detail }))) {
      if (detail.refused === "size") store.snack(w("正文合起来太大，没能带上模板。"));
      else if (detail.refused === "unsaved") store.snack(w("模板里有块还没保存，没能带上模板。"));
      else if (detail.refused === "copy") store.snack(w("模板里有{0}：文档自己的块不能在页面上复制，没能带上模板。", detail.kind || w("组件")));
      return;
    }
    useShown();
  }

  // A popover shown in the top layer (over what was there before it).
  const lift = (node) => {
    node.setAttribute("popover", "manual");
    try {
      node.showPopover();
    } catch {
      node.removeAttribute("popover");
    }
  };

  /**
   * The details of record `id` drawn anew, `mode` "side" or "center", in its body's pages where it has one (`slot`); `slide`:
   * coming in. `id` TEMPLATE: those of its record template (`slot`), no title, no values.
   */
  function build(id, mode, slot, { slide = false } = {}) {
    const template = id === TEMPLATE;
    const scrolled = shown?.id === id ? shown.panel.scrollTop : 0;
    takeDown();
    // Details still sliding away in the pages these are drawn in: gone at once.
    keeping = slot;
    for (const each of [...leaving]) if (slot && each.panel === slot.parentElement) each.end();
    keeping = null;
    const side = mode === "side";
    // The bar's tools: a button each, its icon and its words (a tip, and what it is called), what it does.
    const tool = (name, glyph, words, run) => {
      const node = h("button", { type: "button", class: "icon-btn", "aria-label": words, "data-doc-tip": words, data: { tool: name, icon: sharedIcon(glyph) } }, icon(glyph, 16));
      node.addEventListener("click", () => run(node));
      return node;
    };
    const shut = tool("close", side ? "chevronsRight" : "x", side ? w("收起（Esc）") : w("关闭（Esc）"), () => close());
    const swap = tool("switch", "arrowsDiagonal", side ? w("居中打开") : w("在侧边打开"), () => switchMode());
    const prev = tool("prev", "chevronUp", w("上一条（↑）"), () => go(neighbours().prev));
    const next = tool("next", "chevronDown", w("下一条（↓）"), () => go(neighbours().next));
    const more = tool("more", "more", w("更多"), (node) => openMore(node));
    const count = h("span", { class: "peek-count num" });
    const flag = h("span", { class: "peek-flag", hidden: true }, w("已不符合当前筛选"));
    const split = h("span", { class: "peek-split", "aria-hidden": "true" });
    const gap = h("span", { class: "peek-gap" });
    // The template's: which one it is, where which one of how many would be.
    if (template) text(count, w("记录模板"));
    const middle = template ? [count] : [prev, next, count, flag];
    const nav = h("div", { class: "peek-nav", role: "toolbar" }, ...(side ? [shut, swap, split, ...middle, gap, more] : [swap, split, ...middle, gap, more, shut]));
    const title = h("textarea", { class: "peek-title", rows: "1", placeholder: w("无标题"), spellcheck: "false" });
    const props = h("div", { class: "peek-props" });
    const sep = h("div", { class: "peek-sep" });
    // Where its body would be, for a record with none that no editor takes edits of: its notes, read only.
    const field = slot ? null : h("div", { class: "peek-body-new" });
    // 使用记录模板, over a blank body the page edits (useShown).
    const use = slot && !template ? h("button", { type: "button", class: "peek-use-template", hidden: true }, icon("template", 16), h("span", null, w("使用记录模板"))) : null;
    use?.addEventListener("click", () => useTemplate());
    // What stands still as the details scroll (sticky, the first thing in them): the bar at their top, the edge at their left.
    const pin = h("div", { class: "db-peek-pin" }, nav);
    const chrome = template ? h("div", { class: "db-peek-chrome" }, h("div", { class: "peek-template-note" }, w("新建的记录会带上这里的正文。"))) : h("div", { class: "db-peek-chrome" }, title, props, sep, use, field);
    for (const node of [pin, chrome]) node.addEventListener("mousedown", (event) => event.stopPropagation());
    let panel;
    let root;
    let mask = null;
    if (slot) {
      // Its database's pages are the details: what is drawn in them is the kit's (generated, data-doc-dev), the
      // slot of this record shown, the others hidden.
      panel = slot.parentElement;
      for (const node of [pin, chrome]) {
        node.classList.add("doc-database-app");
        node.setAttribute("data-doc-dev", "");
      }
      panel.prepend(pin, chrome);
      slot.setAttribute(SHOWN, "");
      panel.setAttribute(PEEK, mode);
      // At the side the page beside them is still in sight: what stands at its bottom stays the page's (the editor's SURFACE_SIDE).
      panel.setAttribute(SURFACE, mode === "side" ? "side" : "");
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", template ? w("记录模板") : w("记录详情"));
    } else {
      panel = h("div", { class: `peek ${mode}`, role: "dialog", "aria-label": w("记录详情") }, pin, chrome);
    }
    let edge = null;
    if (mode === "side") {
      edge = { node: h("div", { class: "peek-edge", "aria-hidden": "true", "data-doc-tip": w("拖动调整宽度，点击收起") }), hover: false, other: false, drag: null };
      pin.append(edge.node);
      setWidth(panel, widthOf());
      edge.node.addEventListener("pointerdown", (event) => resize(event, panel, edge));
      // The pointer on it told to the workbench, which lights its part with it.
      edge.node.addEventListener("pointerenter", () => { edge.hover = true; lit(edge); });
      edge.node.addEventListener("pointerleave", () => { edge.hover = false; lit(edge); });
    }
    if (mode === "center") {
      mask = h("div", { class: "peek-mask" });
      mask.addEventListener("pointerdown", (event) => {
        if (event.target === mask && !anyOpen(store.layer)) close();
      });
      if (!slot) mask.append(panel);
      store.layer.append(mask);
      lift(mask);
      root = mask;
    } else {
      if (!slot) store.layer.append(panel);
      root = panel;
    }
    if (slot) lift(panel);
    else if (mode === "side") lift(panel);
    if (mode === "side") {
      pageBar(true);
      sideRoom(Math.min(widthOf(), innerWidth));
    }
    panel.scrollTop = scrolled;
    shown = { id, template, mode, slot, root, panel, mask, pin, nav, chrome, title, props, sep, field, use, split, prev, next, count, flag, more, edge, two: false, lent: false };
    if (!template) wireTitle(shown);
    // One the page could not make a body for yet (a database made a moment ago, its first save on its way): asked again as it is pressed.
    field?.addEventListener("pointerdown", () => { if (store.editable) update(); });
    const moving = slide && mode === "side" && panel.animate;
    if (moving) {
      const frames = still() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: "translateX(100%)", opacity: 0 }, { transform: "none", opacity: 1 }];
      panel.animate(frames, { duration: still() ? FADE : SLIDE, easing: EASE });
    }
    // Lent as it starts to slide (in the same task: the workbench's part of it slides from the same frame).
    if (side) lend(shown, moving ? "in" : null);
  }

  // ---------- the bar lent to the workbench (at the side) ----------
  // What the bar holds, as data: its tools (name, the shared icon, words, off), its line, which one of how many, the flag, the room before ···.
  const toolsOf = (nav) => [...nav.children].flatMap((node) => {
    if (node.hidden) return [];
    if (node.matches("button")) return [{ tool: node.dataset.tool, icon: node.dataset.icon, words: node.getAttribute("aria-label"), off: node.disabled }];
    if (node.classList.contains("peek-split")) return [{ split: true }];
    if (node.classList.contains("peek-gap")) return [{ gap: true }];
    if (node.classList.contains("peek-flag")) return [{ flag: node.textContent }];
    return node.textContent ? [{ text: node.textContent }] : [];
  });

  /**
   * The details at the side (`part`) told to whoever shows the page, which draws their bar in its top bar where it
   * takes it: `motion` "in" or "out" as they start to slide (null: at once). Taken, the bar is not drawn in them.
   * `part` null: they are gone. While a database stands over the whole page nothing of the workbench's top bar stands over
   * the frame (it gives way to the database's head: the workbench's Topbar.tsx), so they keep their bar, one lent before
   * taken back, and lend it again as the page is back (doc-database-full-change).
   */
  let told = null; // what was lent last, but its motion
  function lend(part, motion = null) {
    let detail = { key, open: false };
    if (part && !document.documentElement.classList.contains("doc-database-full")) {
      // Its width as its style says (no layout asked for as it is drawn), no wider than the window.
      const style = getComputedStyle(part.panel);
      const width = Math.min(parseFloat(part.panel.style.width) || part.panel.getBoundingClientRect().width, innerWidth);
      detail = { key, open: true, width, fill: style.backgroundColor, line: style.borderLeftColor, shadow: style.boxShadow, tools: toolsOf(part.nav) };
      // Its edge, which the workbench draws over its top bar too: lit where the pointer is on the page's part or drags it.
      if (part.edge) detail.edge = { lit: part.edge.hover || Boolean(part.edge.drag), tip: part.edge.node.getAttribute("data-doc-tip") };
    }
    const said = JSON.stringify(detail);
    if (!motion && said === told) return;
    told = said;
    const taken = !dispatchEvent(new CustomEvent("doc-record-band", { cancelable: true, detail: { ...detail, motion: motionOf(motion) } }));
    if (!part) return;
    part.lent = taken;
    toggle(part.pin, "lent", taken);
  }
  const onFull = () => {
    if (shown?.mode === "side") lend(shown);
  };
  addEventListener("doc-database-full-change", onFull);
  const motionOf = (motion) => (motion ? { way: motion, duration: still() ? FADE : SLIDE, easing: EASE, fade: still() } : null);
  // Told again where what it says may have changed (the theme: its colors; the window: its width, by which its values
  // may stand two to a row or one). The window changed (in the workbench its frame, as its sidebar opens or closes),
  // their width follows it (half of it by default, the reader's own no wider than it allows), but while their edge drags.
  const tellAgain = (event) => {
    if (shown?.mode !== "side") return;
    if (event?.type === "resize" && !shown.edge?.drag) {
      setWidth(shown.panel, widthOf());
      sideRoom(Math.min(widthOf(), innerWidth));
    }
    arrange();
    if (shown.lent) lend(shown);
  };
  addEventListener("doc-theme-change", tellAgain);
  addEventListener("resize", tellAgain);
  // A press on a tool of the bar the workbench draws: as a press on the bar's own (···: its card where the workbench's button is).
  const onTool = (event) => {
    const { key: whose, tool: name, anchor } = event.detail ?? {};
    if (whose !== key || !shown?.lent) return;
    const node = shown.nav.querySelector(`[data-tool="${CSS.escape(String(name))}"]`);
    if (!node || node.disabled || node.hidden) return;
    // The press took no focus (the workbench's button keeps it where it was): the keys after it are the details' (↑ ↓, Esc), as
    // after a press on the bar's own, not those of what held the focus behind them (a table's cell).
    const held = document.activeElement;
    if (held instanceof HTMLElement && held !== document.body && !shown.root.contains(held) && !shown.panel.contains(held)) held.blur();
    if (name !== "more") {
      rowMenu?.close();
      rowMenu = null;
      node.click();
    } else if (anchor && Number.isFinite(anchor.left) && Number.isFinite(anchor.bottom)) openMore(anchor);
  };
  addEventListener("doc-record-tool", onTool);

  /** What the details drew taken off; `slide`: at the side, slid out and faded first; `release`: the body made for a record with none taken away then. */
  function takeDown({ slide = false, release = false } = {}) {
    endEdit();
    endRename();
    menu?.close();
    menu = null;
    rowMenu?.close();
    rowMenu = null;
    if (!shown) return;
    const part = shown;
    shown = null;
    const sliding = slide && part.mode === "side" && Boolean(part.panel.animate);
    // The bar lent goes as they do: sliding out from this frame, else at once; the room they took on the page's right is given back now.
    if (part.lent) lend(null, sliding ? "out" : null);
    if (part.mode === "side") sideRoom(0);
    const away = () => {
      // Gone (slid away, or cut short): the workbench's part too, unless newer details at the side lent it again.
      if (part.lent && !shown?.lent) {
        told = null;
        lend(null);
      }
      if (part.mode === "side") pageBar(false);
      if (part.slot) {
        try {
          part.panel.hidePopover?.();
        } catch {}
        for (const name of ["popover", PEEK, SURFACE, "role", "aria-label", "style"]) part.panel.removeAttribute(name);
        part.slot.removeAttribute(SHOWN);
      }
      for (const node of part.slot ? [part.pin, part.chrome] : []) node.remove();
      if (!part.slot) {
        try {
          part.panel.hidePopover?.();
        } catch {}
        part.panel.remove();
      }
      if (part.mask) {
        try {
          part.mask.hidePopover?.();
        } catch {}
        part.mask.remove();
      }
      if (release && spare && spare.slot === part.slot && keeping !== part.slot) letGo();
    };
    if (!sliding) return away();
    const frames = still() ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: "none", opacity: 1 }, { transform: "translateX(100%)", opacity: 0 }];
    const motion = part.panel.animate(frames, { duration: still() ? FADE : SLIDE, easing: EASE, fill: "forwards" });
    const entry = { panel: part.panel, end: null };
    let gone = false;
    entry.end = () => {
      if (gone) return;
      gone = true;
      leaving.delete(entry);
      away();
      motion.cancel();
    };
    leaving.add(entry);
    motion.onfinish = entry.end;
  }

  const neighbours = () => {
    const ids = order();
    const at = ids.indexOf(shown?.id);
    return { at, total: ids.length, prev: at > 0 ? ids[at - 1] : null, next: at >= 0 && at < ids.length - 1 ? ids[at + 1] : null };
  };

  // ---------- its title: written a character at a time (one step of undo for the typing) ----------
  function wireTitle(part) {
    const area = part.title;
    const write = () => {
      const prop = titleProp(store.doc.props);
      const words = area.value.replace(/\n/g, "");
      if (words !== area.value) area.value = words;
      fit(area);
      if (!prop) return;
      const id = part.id;
      store.commit((d) => ({ ...d, rows: d.rows.map((row) => (row.id === id ? { ...row, values: { ...row.values, [prop.id]: words } } : row)) }), `peek-${id}-${prop.id}`);
    };
    area.addEventListener("input", (event) => { if (!event.isComposing) write(); else fit(area); });
    area.addEventListener("compositionend", write);
    area.addEventListener("blur", () => store.flush());
    area.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") {
        event.preventDefault();
        store.flush();
        area.blur();
      }
    });
  }

  // ---------- its body, where it has none yet ----------
  const notesWords = (row) => {
    const notes = notesOf();
    return notes ? String(row?.values[notes.id] ?? "") : "";
  };
  // The body the page made for record `id` (by its id now, or the one it is to have), while it is still none.
  const spareOf = (id) => (spare && (spare.row === id || spare.record === id) && spare.slot.isConnected && spare.slot.hasAttribute(PROVISIONAL) && spare.slot.parentElement?.parentElement === store.host ? spare.slot : null);
  // What the details of record `id` are drawn around now: its body, or the body made for it (TEMPLATE: the template, where the page edits).
  const slotNow = (id) => (id === TEMPLATE ? (store.editable ? templateOf(store.host) : null) : bodyOf(store.host, id) ?? spareOf(id));

  /**
   * The slot the details of `row` are drawn in: its body, or where no editor takes edits none; else the body the page
   * makes for it (doc-database-body, `provisional`: { record, the id its row is to have, text, its notes, which the
   * page's first paragraph holds, and write }), or null where the page makes none (then its notes are drawn, read only).
   */
  function slotOf(row) {
    const body = bodyOf(store.host, row.id);
    if (body || !store.editable) return body;
    const made = spareOf(row.id);
    if (made) return made;
    const taken = new Set([...store.doc.rows.map((each) => each.id), ...databasePages(store.host).slots.map((slot) => slot.record).filter(Boolean)]);
    const record = row.named ? row.id : newRecordId(taken);
    const from = row.id;
    const detail = { provisional: { record, text: notesWords(row), write: () => giveId(from, record) } };
    if (store.host.dispatchEvent(new CustomEvent("doc-database-body", { bubbles: true, cancelable: true, detail })) || !detail.slot) return null;
    spare = { row: from, record, slot: detail.slot };
    return detail.slot;
  }

  /**
   * The first change made in a record's body before its first word (the page's step, which this write is part of):
   * its row given the id its body goes by (data-record), what this reading holds of it following (renameRecord, and
   * the details', so that they are not drawn anew), its notes taken away (they are its body's words now).
   */
  function giveId(from, id, { keepNotes = false } = {}) {
    const row = store.doc.rows.find((each) => each.id === id) ?? store.doc.rows.find((each) => each.id === from);
    if (!row) return;
    if (row.id !== id) {
      const was = row.id;
      store.renameRecord(was, id);
      if (shown?.id === was) shown.id = id;
      if (spare?.row === was) spare.row = id;
    }
    const notes = keepNotes ? null : notesOf();
    const named = (each) => ({
      ...each,
      named: true,
      values: notes ? { ...each.values, [notes.id]: "" } : each.values,
      attrs: { row: [...(each.attrs?.row ?? []).filter(({ name }) => name !== RECORD_ATTRIBUTE), { name: RECORD_ATTRIBUTE, value: id }], cells: each.attrs?.cells ?? {} },
    });
    store.commit((d) => ({ ...d, rows: d.rows.map((each) => (each.id === id ? named(each) : each)) }));
  }

  /**
   * Record `rowId` given an id of its own where its row says none (a link to it copied: app.js copyLink), as its body's
   * first word gives it one (giveId: one step of undo, what this reading holds of it following), its notes kept: the
   * id the body made for it before its first word goes by where there is one. Its id; null for no such record.
   */
  function nameRecord(rowId) {
    const row = store.doc.rows.find((each) => each.id === rowId);
    if (!row) return null;
    if (row.named) return row.id;
    const taken = new Set([...store.doc.rows.map((each) => each.id), ...databasePages(store.host).slots.map((slot) => slot.record).filter(Boolean)]);
    const id = spare?.row === rowId ? spare.record : newRecordId(taken);
    giveId(rowId, id, { keepNotes: true });
    return store.doc.rows.some((each) => each.id === id && each.named) ? id : null;
  }

  // The body made for a record with none taken away again by the page, where it is still none (doc-database-body, `drop`).
  function letGo() {
    const was = spare;
    spare = null;
    if (was?.slot.hasAttribute(PROVISIONAL)) store.host.dispatchEvent(new CustomEvent("doc-database-body", { bubbles: true, cancelable: true, detail: { drop: was.record } }));
  }

  // Its notes, read only: what stands where its body would be when no editor takes edits.
  function fillField(part, row) {
    const { field } = part;
    const words = notesWords(row);
    if (field.textContent !== words.replace(/\n/g, "")) field.replaceChildren(...words.split("\n").flatMap((line, at) => [...(at > 0 ? [h("br")] : []), line]));
    field.hidden = !words;
  }

  // ---------- its values ----------
  // Whether details at the side are wide enough for their values two to a row (TWO): their width as their style says
  // (a drag's, before the reader's width is written), no wider than the window.
  const twoOf = (part) => part.mode === "side" && Math.min(parseFloat(part.panel.style.width) || widthOf(), innerWidth) >= TWO;
  // Their values laid out anew where the width took them past TWO, either way (a drag of the edge, the window).
  function arrange() {
    if (!shown || twoOf(shown) === shown.two) return;
    const row = store.doc.rows.find((each) => each.id === shown.id);
    if (row) drawProps(row);
  }

  function drawProps(row) {
    const { props } = shown;
    // Its notes among its values where it has a body besides them (written so): a column of words as any. Before its
    // first word its body holds them (the page's first paragraph).
    const list = store.doc.props.filter((prop) => prop.type !== "title" && (!prop.notes || (shown.slot && !shown.slot.hasAttribute(PROVISIONAL) && String(row.values[prop.id] ?? "").trim())));
    // At the side the first six, the others folded under 另外 N 个属性 (the reader's own whether they show); there TWO
    // wide or wider all of them, two to a row as in the middle.
    shown.two = twoOf(shown);
    toggle(props, "two", shown.two);
    const folded = shown.mode === "side" && !shown.two ? Math.max(0, list.length - FIRST) : 0;
    const open = folded > 0 && Boolean(store.reading.peekMore);
    const keep = new Map([...props.querySelectorAll(":scope > .peek-prop")].map((node) => [node.dataset.prop, node]));
    const nodes = (folded && !open ? list.slice(0, FIRST) : list).map((prop) => {
      const node = keep.get(prop.id) ?? makeProp(prop.id);
      fillProp(node, prop, row);
      return node;
    });
    let fold = props.querySelector(":scope > .peek-more");
    if (folded && !fold) {
      fold = h("button", { type: "button", class: "peek-more" }, h("span", { class: "peek-more-ic" }), h("span", { class: "peek-more-words" }));
      fold.addEventListener("click", () => store.setReading({ peekMore: !store.reading.peekMore }));
    }
    if (fold) {
      fold.setAttribute("aria-expanded", String(open));
      const glyph = fold.firstElementChild;
      if (glyph.dataset.way !== (open ? "up" : "down")) {
        glyph.dataset.way = open ? "up" : "down";
        glyph.replaceChildren(icon(open ? "chevronUp" : "chevronDown", 14));
      }
      text(fold.lastElementChild, open ? w("收起 {0} 个属性", folded) : w("另外 {0} 个属性", folded));
    }
    let add = props.querySelector(":scope > .peek-add");
    if (!add) {
      add = h("button", { type: "button", class: "peek-add" }, icon("plus", 14), w("添加属性"));
      add.addEventListener("click", () => {
        newPropMenu(gridHost(store, db), { anchor: add, onCreated: (id, type) => {
          if (type !== "formula") return;
          requestAnimationFrame(() => {
            const label = shown?.props.querySelector(`.peek-prop[data-prop="${CSS.escape(id)}"] .peek-label`);
            if (label) openMenu(id, label, {});
          });
        } });
      });
    }
    // 添加属性 where every column shows (a column added would stand among those folded).
    add.hidden = !store.editable || (folded > 0 && !open);
    // Put in order where they stand: a value edited keeps its element in place. replaceChildren takes every value out and
    // puts it back, which blurred the field typed in, and its editor closed after the first letter or word written.
    const want = kids(...nodes, folded ? fold : null, add);
    want.forEach((node, at) => {
      if (props.children[at] !== node) props.insertBefore(node, props.children[at] ?? null);
    });
    while (props.children.length > want.length) props.lastElementChild.remove();
  }

  function makeProp(id) {
    const type = h("span", { class: "peek-type" });
    const name = h("span", { class: "peek-name ellipsis" });
    const label = h("div", { class: "peek-label", role: "button", tabindex: "-1" }, type, name);
    const value = h("div", { class: "peek-value" });
    const node = h("div", { class: "peek-prop", "data-prop": id }, label, value);
    label.addEventListener("click", (event) => {
      if (!store.editable || event.target.closest(".th-input-wrap")) return;
      openMenu(id, label, { page: event.target.closest(".peek-type") ? "type" : undefined });
    });
    value.addEventListener("click", (event) => {
      if (!store.editable || event.target.closest("a, .cell-editor")) return;
      const prop = store.byId[id];
      const row = store.doc.rows.find((each) => each.id === shown?.id);
      if (!prop || !row || prop.type === "formula") return;
      if (prop.type === "checkbox") {
        store.setCell(row.id, prop.id, row.values[prop.id] !== true);
        return;
      }
      startEdit(prop, row, value);
    });
    return node;
  }

  function fillProp(node, prop, row) {
    const label = node.querySelector(".peek-label");
    const type = label.querySelector(".peek-type");
    attr(type, "data-doc-tip", store.editable ? w("更改类型") : null);
    if (type.dataset.type !== prop.type) {
      type.dataset.type = prop.type;
      type.replaceChildren(...kids(typeIcon(prop.type, 14)));
    }
    if (renaming?.propId !== prop.id) text(label.querySelector(".peek-name") ?? label, prop.name);
    label.setAttribute("data-doc-tip-cut", "");
    toggle(label, "open", menu?.propId === prop.id);
    const value = node.querySelector(".peek-value");
    value.className = `peek-value t-${prop.type}${prop.type === "formula" || !store.editable ? " readonly" : ""}${editing?.propId === prop.id ? " editing" : ""}`;
    if (editing?.propId === prop.id && value.querySelector(":scope > .cell-editor")) return;
    value.replaceChildren(...kids(valueView(store, row, prop, "peek") ?? ""));
  }

  function startEdit(prop, row, place) {
    if (!isInlineEditable(prop)) return;
    endEdit();
    place.classList.add("editing");
    place.replaceChildren();
    editing = { propId: prop.id, handle: null };
    let handle = null;
    handle = openEditor(gridHost(store, db), { row, prop, place, surface: "peek", onDone: () => {
      if (editing?.handle && handle && editing.handle !== handle) return;
      editing = null;
      const now = store.doc.rows.find((each) => each.id === row.id);
      if (shown && now) drawProps(now);
    } });
    if (!handle) {
      editing = null;
      place.classList.remove("editing");
      return;
    }
    editing.handle = handle;
  }

  function endEdit() {
    const was = editing;
    editing = null;
    was?.handle?.close();
  }

  function openMenu(propId, label, { page } = {}) {
    endRename();
    const prop = store.byId[propId];
    if (!prop) return;
    if (!page) {
      const input = headNameInput(gridHost(store, db), prop, { onEnter: () => menu?.close() });
      renaming = { propId, input };
      label.classList.add("head-edit");
      label.querySelector(".peek-name").replaceWith(input.element);
      input.input.focus();
      input.input.select();
    }
    const card = propMenu(gridHost(store, db), {
      propId,
      anchor: label,
      inlineName: !page,
      startPage: page,
      onFilter: (each) => db.filterBy(each),
      onClose: () => {
        if (menu === card) menu = null;
        if (renaming?.propId === propId) endRename();
        label.classList.remove("open");
      },
    });
    menu = card;
    menu.propId = propId;
    label.classList.add("open");
  }

  function endRename() {
    if (!renaming) return;
    const { propId, input } = renaming;
    renaming = null;
    input.end();
    const node = shown?.props.querySelector(`.peek-prop[data-prop="${CSS.escape(propId)}"]`);
    const label = node?.querySelector(".peek-label");
    if (label) {
      label.classList.remove("head-edit");
      label.querySelector(".th-input-wrap")?.replaceWith(h("span", { class: "peek-name ellipsis" }, store.byId[propId]?.name ?? ""));
    }
  }

  // ---------- its width: its left edge dragged (pressed alone, it puts the details away) ----------
  // Its width, as its style says (and so its edge's place, --peek-w: fixed against the window, at the details' left).
  function setWidth(panel, width) {
    panel.style.width = `${width}px`;
    panel.style.setProperty("--peek-w", `${width}px`);
  }

  // The edge lit (.on) while it drags or the workbench's part of it has the pointer; what the workbench lights told again.
  function lit(edge) {
    toggle(edge.node, "on", edge.other || Boolean(edge.drag));
    if (shown?.edge === edge && shown.lent) lend(shown);
  }

  /**
   * A drag of the edge begun (by the page's pointer on it, or the workbench's on its part: doc-record-edge): `move(dx)`
   * the pointer that far right of where it was pressed, `end()` let go, pressed alone putting the details away.
   */
  function dragOf(panel, edge) {
    const from = panel.getBoundingClientRect().width;
    let width = from;
    let dragging = false;
    const app = store.layer.parentElement;
    const drag = {
      move(dx) {
        if (edge.drag !== drag) return;
        if (!dragging && Math.abs(dx) < DRAG) return;
        if (!dragging) {
          dragging = true;
          app.classList.add("is-resizing");
        }
        // The edge follows the pointer from where it was pressed: no jump as the drag begins.
        width = Math.round(Math.max(LEAST, Math.min(maxWidth(), from - dx)));
        setWidth(panel, width);
        // Its values two to a row past TWO, one past it back, and the bar lent, in the same task: the workbench's part
        // of it as wide in the same frame.
        if (shown?.panel === panel) {
          arrange();
          if (shown.lent) lend(shown);
        }
      },
      end() {
        if (edge.drag !== drag) return;
        edge.drag = null;
        app.classList.remove("is-resizing");
        lit(edge);
        if (!dragging) {
          close();
          return;
        }
        store.setReading({ peekWidth: width === byDefault() ? 0 : width });
      },
    };
    edge.drag?.end();
    edge.drag = drag;
    lit(edge);
    return drag;
  }

  function resize(event, panel, edge) {
    if (event.button !== 0) return;
    event.preventDefault();
    const x0 = event.clientX;
    const node = edge.node;
    node.setPointerCapture?.(event.pointerId);
    const drag = dragOf(panel, edge);
    const move = (moved) => drag.move(moved.clientX - x0);
    const up = () => {
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("pointercancel", up);
      drag.end();
    };
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", up);
  }

  // The workbench's part of the edge (over its top bar, doc-record-band's `edge`): the pointer on it lights the page's
  // part too, and a press, its moves (`dx` from where it was pressed) and its release drag the edge as the page's own.
  const onEdge = (event) => {
    const { key: whose, phase, on, dx } = event.detail ?? {};
    const edge = shown?.edge;
    if (whose !== key || !edge || !shown.lent) return;
    if (phase === "hover") {
      edge.other = Boolean(on);
      lit(edge);
    } else if (phase === "press") dragOf(shown.panel, edge);
    else if (phase === "move" && Number.isFinite(dx)) edge.drag?.move(dx);
    else if (phase === "release") edge.drag?.end();
  };
  addEventListener("doc-record-edge", onEdge);

  // ---------- the keys: ↑ ↓ the record before and after, Esc puts it away ----------
  const onKey = (event) => {
    if (!shown || event.isComposing || event.keyCode === 229 || event.defaultPrevented || anyOpen(store.layer) || editing) return;
    const target = event.target instanceof Element ? event.target : null;
    const field = target?.closest("input, textarea, [contenteditable=\"true\"]");
    const typing = field && !isTypeCatch(field) ? field : null; // a table's own field (shared/type-catch.mjs): no typing
    if (event.key === "Escape") {
      // A field of the details' own left; in the body, the page editor's keys (it selects the block).
      if (typing && (shown.chrome.contains(typing) || shown.pin.contains(typing))) typing.blur();
      else if (!typing && !(shown.slot && target && shown.slot.contains(target))) close();
      return;
    }
    if (typing) return;
    // The arrows of a table the focus is in are its own (its cells), and those of the body the page editor's.
    if (target && shown.slot?.contains(target)) return;
    if (target && !shown.root.contains(target) && !shown.panel.contains(target) && target !== document.body && target !== document.documentElement) return;
    if (event.key === "ArrowUp" && neighbours().prev) {
      event.preventDefault();
      go(neighbours().prev);
    } else if (event.key === "ArrowDown" && neighbours().next) {
      event.preventDefault();
      go(neighbours().next);
    }
  };
  addEventListener("keydown", onKey);

  // The details of its record template (store.ui.template, no record open): gone where it has none, or nothing edits.
  function showTemplate() {
    const slot = slotNow(TEMPLATE);
    if (!slot) {
      store.ui.template = false;
      takeDown({ slide: true, release: true });
      return;
    }
    if (spare) letGo();
    const mode = modeOf();
    if (!shown || shown.id !== TEMPLATE || shown.mode !== mode || shown.slot !== slot) build(TEMPLATE, mode, slot, { slide: !shown });
    const part = shown;
    part.more.hidden = false;
    if (part.mode === "side") {
      setWidth(part.panel, widthOf());
      sideRoom(Math.min(widthOf(), innerWidth));
      lend(part);
    }
  }

  function update() {
    if (store.ui.template && !store.ui.peek) return showTemplate();
    const id = store.ui.peek;
    const row = id ? store.doc.rows.find((each) => each.id === id) : null;
    if (!row) {
      takeDown({ slide: true, release: true });
      return;
    }
    const mode = modeOf();
    const slot = slotOf(row);
    // The body made for another record (the details gone to one with a body, or to one drawn read only): taken away.
    if (spare && spare.slot !== slot) letGo();
    if (!shown || shown.id !== id || shown.mode !== mode || shown.slot !== slot) {
      build(id, mode, slot, { slide: !shown });
      shown.fresh = true;
    }
    const part = shown;
    const editable = store.editable;
    // Its title, where the reader is not typing in it.
    const titleWords = String(row.values[titleProp(store.doc.props)?.id] ?? "");
    part.title.readOnly = !editable;
    if (document.activeElement !== part.title && part.title.value !== titleWords) part.title.value = titleWords;
    if (part.field) fillField(part, row);
    part.sep.hidden = !part.slot && part.field.hidden;
    drawProps(row);
    const { at, total, prev, next } = neighbours();
    part.prev.disabled = !prev;
    part.next.disabled = !next;
    text(part.count, at >= 0 ? `${at + 1} / ${total}` : "");
    // A record the view does not show (a link to it opened it: app.js reveal) has no place among its records: no record
    // before it or after it, no count.
    for (const node of [part.split, part.prev, part.next, part.count]) node.hidden = at < 0;
    part.flag.hidden = !store.rowsOf().stale.has(id);
    // ···: the record's menu, where the reader's changes are written.
    part.more.hidden = !editable;
    useShown(part);
    if (part.mode === "side") {
      setWidth(part.panel, widthOf());
      sideRoom(Math.min(widthOf(), innerWidth));
      arrange();
      lend(part);
    }
    requestAnimationFrame(() => {
      if (shown !== part) return;
      fit(part.title);
      // A record just made, no title yet: its title typed at once.
      if (part.fresh && editable && !part.title.value) part.title.focus();
      part.fresh = false;
    });
  }

  return {
    update,
    nameRecord,
    /** Its records' bodies changed (one made or taken away: the page's step, its undo, someone else's write): drawn again. */
    bodies() {
      if (shown && shown.slot !== slotNow(shown.id)) update();
      else useShown();
    },
    /** Words typed in its bodies (its template's too): 使用记录模板 shown or not. */
    bodyWords: () => useShown(),
    destroy() {
      removeEventListener("keydown", onKey);
      removeEventListener("doc-theme-change", tellAgain);
      removeEventListener("resize", tellAgain);
      removeEventListener("doc-record-tool", onTool);
      removeEventListener("doc-record-edge", onEdge);
      removeEventListener("doc-database-full-change", onFull);
      takeDown();
      for (const each of [...leaving]) each.end();
      letGo();
    },
  };
}
