import { blocksText, partOwner, plainText } from "./core.mjs";
import { said as whose } from "./outside.mjs";
import { typeLabel } from "./convert.mjs";
import { reveal } from "./folded.mjs";
import { wordDiff } from "./word-diff.mjs";
import { PANEL_STYLE, panelGone, panelShown } from "./panel.mjs";
import { addStyle, element, fadeIn, fadeOut, mount, still, textButton } from "./ui.mjs";
import { t } from "../../shared/i18n/index.mjs";

// The conflicts the page holds back (docs/editor.md, "Conflicts"), each a card in one panel: what
// happened, the reader's version and the file's where there are two (where they differ, marked in each), and
// what can be done about it. Only the block or operation concerned waits; the rest of the page goes
// on saving, and the reader may leave the page (what waits is in the crash buffer). The block
// concerned is flagged (data-ge-flag="conflict"); a click on it shows its card.
//
// An entry is { key, kind, reason, ... }: kind "text" (block, mine: its text and the blocks split
// off it, written with it; theirs), "unit" (unit, change),
// "insert" (element, mine), "reverted" (mine, theirs: someone else's write put the reader's committed
// text back), "reverted-unit" (unit, gone, mine: it took out a block the reader made, or moved one
// the reader moved back) or "reverted-source" (unit, written: it put back parts of what the block's
// component wrote); "property" (name, mine, theirs, step: a local folder's front matter's property table's change or
// undo the file refused, front-bar/, settled by its own decide). act(entry, action) does what the reader chose; it
// resolves with whether the card goes.
//
// What a component wrote (a unit's `change.source`, or what someone else put back of it) is no text:
// the reader's version is the block as it stands on the page, flagged, and the card prints none of it.
// What it offers to keep is that block, copied as Ctrl+C copies it selected, which pastes as a block of
// the same package holding what the page holds, whatever the reader then chooses.

// The card is the editor's one bottom panel (panel.mjs, shared with the lost texts):
// a popover like the workbench's, no colored frame, the flagged block is what stands out. Where the
// reader's version and the file's differ, each marks its own words in place (a design review,
// 2026-11-17): the reader's on a neutral gray (red, on the page, is what the Agent took out), the file's
// as the Agent's words added look on the page (the green under a 2px green line); the text in both stays
// the text's color.
const STYLE = `
  /* The card looked at, among several: one alone is the one anyway. */
  .ge-conflicts:has(.ge-conflict ~ .ge-conflict) .ge-conflict[data-ge-current] { background: var(--ge-hover); }
  .ge-conflict-label { display: flex; gap: 6px; margin: 10px 0 3px; color: var(--ge-tx2); font-size: 12px; }
  .ge-conflict :is(ins, del) { border-radius: 3px; color: inherit; text-decoration: none; }
  .ge-conflict del { background: var(--ge-diff-mine); }
  .ge-conflict ins { background: var(--ge-diff-add); text-decoration: underline 2px var(--ge-diff-add-line); text-decoration-skip-ink: none; }
  .ge-conflict-quiet { display: flex; gap: 2px; margin-left: auto; }
  .ge-conflict .ge-conflict-link { text-decoration: underline; text-underline-offset: 2px; }
  .ge-conflict .ge-version code { padding: 0 3px; border-radius: 3px; background: var(--ge-hover); font-size: 0.92em; }
  /* 全部恢复我的 and 全部接受 Agent 的 over the cards, where two or more offer them. */
  .ge-conflicts-all { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 16px 10px; border-bottom: 1px solid var(--ge-edge); }
  .ge-conflicts-all .ge-btn { padding: 0 10px; }
  /* Many cards (COMPACT_FROM): one bar instead, as the bar of the Agent's changes looks (changes/bar.mjs): what happened,
     逐条查看, and the two for all of them; 44px high, wrapping on a narrow window. */
  .ge-conflicts[data-compact] { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; width: auto; max-width: calc(100vw - 32px - var(--doc-page-bar, 0px) - var(--doc-side-room, 0px)); min-height: 44px; max-height: none; overflow: visible; padding: 6px 6px 6px 16px; box-shadow: var(--ge-shadow-bar); }
  .ge-conflicts[data-compact][hidden] { display: none; }
  .ge-conflicts[data-compact] .ge-conflicts-head { position: static; flex: 1 1 auto; padding: 0 6px 0 0; background: none; color: var(--ge-tx); font-size: 13px; font-weight: 400; }
  .ge-conflicts[data-compact] .ge-btn { height: 32px; padding: 0 12px; }
  .ge-conflicts[data-compact] .ge-btn[data-quiet] { padding: 0 10px; }
`;

// From this many cards on, the panel is one bar (the user's feedback of 2026-12-04: an Agent tool that went back to an
// earlier conversation wrote the document back too, and 113 cards stood one under another, to be answered one by one):
// a card takes 100 to 150px, the panel holds four or five before it scrolls, and past that the list is no longer read
// card by card. 逐条查看 shows them all the same.
export const COMPACT_FROM = 6;

// Which of a card's actions keeps the reader's side, and which the file's: what 全部恢复我的 and 全部接受 Agent 的 do of it.
const MINE_SIDE = new Set(["mine", "force", "restore", "nearby"]);
const THEIRS_SIDE = new Set(["theirs", "accept", "undo"]);

// The server's reasons for what the file cannot hold, whatever stands in it now (source/checks.mjs; markdown: what a
// local folder's Markdown file cannot say exactly, editor/formats.mjs and service.mjs handleCommit; html: what a Gallery
// HTML document's file cannot take in place, src/editor/source/in-place/put.mjs).
const UNFIT = new Set(["invalid", "fixed", "empty", "no-package", "markdown", "html"]);

/** Whether a held entry is what the file cannot hold, no conflict with a newer version of it. */
export const unfit = (entry) => UNFIT.has(entry.reason);

/** Whether a held entry was refused for what became of its component's package, the file as it was. */
export const packageChanged = (entry) => entry.reason === "package";

// Whether what the reader wrote is a block a component writes, kept by copying the block: no text.
const holdsBlock = (entry) => (entry.kind === "unit" && Boolean(entry.change?.source)) || entry.kind === "reverted-source";

// What the card says and offers, by kind and reason.
function describe(entry, restorable) {
  const copy = holdsBlock(entry) ? [t("复制这一块"), "copy-block"] : [t("复制我的文字"), "copy"];
  // A change of a local folder's front matter's property table the file refused (front-bar/, stage P2f: the bar flagged,
  // 定位 going to it): its front matter changed meanwhile (`changed`), or an undo or a redo of it whose lines someone else
  // changed since (`clash`, `step`); the property named. 用文件里的 draws the file's; what the reader typed can be copied.
  if (entry.kind === "property") {
    const text = entry.step === "undo" ? whose(t("属性「{0}」没有撤销：它在那之后被 Agent 改过了。", entry.name), t("属性「{0}」没有撤销：它在那之后在外部改过了。", entry.name))
      : entry.step === "redo" ? whose(t("属性「{0}」没有重做：它在那之后被 Agent 改过了。", entry.name), t("属性「{0}」没有重做：它在那之后在外部改过了。", entry.name))
      : whose(t("属性「{0}」没有保存：文件里的属性在你改的时候被 Agent 改过了。", entry.name), t("属性「{0}」没有保存：文件里的属性在你改的时候在外部改过了。", entry.name));
    return { text, both: Boolean(entry.theirs), actions: [[t("用文件里的"), "theirs", true], ...(entry.mine ? [copy] : [])] };
  }
  if (entry.kind === "reverted") {
    return { text: whose(t("Agent 的写入把你之前保存的这段修改改回去了。"), t("外部修改把你之前保存的这段修改改回去了。")), both: true, actions: [[t("恢复我的"), "mine", true], [whose(t("接受 Agent 的"), t("接受外部的")), "theirs"]] };
  }
  if (entry.kind === "reverted-unit") {
    return { text: entry.gone ? whose(t("Agent 的写入删掉了你这次新建的这一块。"), t("外部修改删掉了你这次新建的这一块。")) : whose(t("Agent 的写入把你移动的这一块放回了原处。"), t("外部修改把你移动的这一块放回了原处。")), actions: [[t("恢复我的"), "mine", true], [whose(t("接受 Agent 的"), t("接受外部的")), "theirs"], ...(entry.mine ? [copy] : [])] };
  }
  if (entry.kind === "reverted-source") {
    return { text: t("Agent 的写入把你在这个组件里保存的修改改回去了。"), actions: [[t("恢复我的"), "mine", true], [whose(t("接受 Agent 的"), t("接受外部的")), "theirs"], copy] };
  }
  // What a local folder's Markdown file cannot say exactly (its writer refused it, nothing of it written): undone, the
  // file's words or the block made taken off again, or copied.
  if (entry.reason === "markdown") return { text: t("这处改动没法用 Markdown 准确表示，没有保存"), actions: [[t("撤销这处改动"), entry.kind === "insert" ? "undo" : "theirs", true], [t("复制内容"), holdsBlock(entry) ? "copy-block" : "copy"]] };
  // What a Gallery HTML file cannot take in place, the rest of the file as it is (src/editor/source/in-place/put.mjs: never
  // written whole behind the reader's back): undone, or copied.
  if (entry.reason === "html") return { text: t("这处改动没法只改原文的这一处，没有保存"), actions: [[t("撤销这处改动"), entry.kind === "insert" ? "undo" : "theirs", true], [t("复制内容"), holdsBlock(entry) ? "copy-block" : "copy"]] };
  if (unfit(entry)) return { text: entry.reason === "no-package" ? t("这个组件已经不在 Gallery 里，这一块没有保存。") : t("这一处的内容文档存不下，没有保存。"), actions: [entry.kind === "insert" ? [t("撤销这一块"), "undo", true] : [t("用文件里的"), "theirs", true], ...(entry.mine || holdsBlock(entry) ? [copy] : [])] };
  if (entry.kind === "text") {
    if (entry.reason === "changed") return { text: whose(t("这一段你和 Agent 同时改了同一处。"), t("这一段你和外部修改同时改了同一处。")), both: true, actions: [[t("保留我的"), "mine", true], [t("用文件里的"), "theirs"]] };
    if (entry.reason === "missing") return { text: whose(t("你修改的这一块已被 Agent 删除。"), t("你修改的这一块已在外部被删除。")), actions: [...(restorable ? [[t("恢复我的"), "restore", true]] : []), [t("接受删除"), "accept"], copy] };
    if (entry.reason === "structure") return { text: whose(t("你修改的这一处所在的组件已被 Agent 改过结构，没法确定对应的位置。"), t("你修改的这一处所在的块已在外部改过结构，没法确定对应的位置。")), actions: [[t("用文件里的"), "theirs"], copy] };
    if (packageChanged(entry)) return { text: t("这个自定义块刚刚变了，这处文字不再能修改，你的修改没有写进文件。"), actions: [[t("用文件里的"), "theirs"], copy] };
    return { text: t("这一处在文件里找不到唯一对应的位置，没有保存。"), actions: [[t("用文件里的"), "theirs"], copy] };
  }
  if (entry.kind === "unit") {
    const what = entry.change?.remove ? t("删除") : entry.change?.replace || entry.change?.retag ? t("转换类型") : entry.change?.move ? t("移动") : t("调整");
    const words = entry.mine || holdsBlock(entry) ? [copy] : []; // a conversion carries the block's text, a component's write the block
    const verb = what.toLowerCase(); // in a sentence (English writes it in lower case there)
    // Refused again after 仍然… (`again`): written again since the reader was shown it, which the card says,
    // so that the next word is seen to be a new decision. The block's words as the file holds them (`theirs`)
    // stand beside the reader's: what 仍然… writes over, and, of a block deleted, which one it is.
    if (entry.reason === "changed") return { text: entry.again ? whose(t("Agent 在你看到之后又改了这一块，这次{0}没有保存。", verb), t("外部在你看到之后又改了这一块，这次{0}没有保存。", verb)) : whose(t("你{0}的这一块已被 Agent 修改。", verb), t("你{0}的这一块已在外部被修改。", verb)), both: true, actions: [[t("仍然{0}", what), "force", true], [whose(t("保留 Agent 的"), t("保留外部的")), "theirs"], ...words] };
    if (entry.reason === "missing") return { text: whose(t("你{0}的这一块已被 Agent 删除。", verb), t("你{0}的这一块已在外部被删除。", verb)), actions: [[t("接受删除"), "accept", true], ...words] };
    if (entry.reason === "referenced") return { text: t("你删除的这一块现在被脚本或页面其他地方引用了，不能删除。"), actions: [[t("保留它"), "theirs", true]] };
    if (entry.reason === "ambiguous") return { text: whose(t("你{0}的这一块在文件里找不到唯一对应的一块（Agent 写了一样的内容），没有保存。", verb), t("你{0}的这一块在文件里找不到唯一对应的一块（外部写了一样的内容），没有保存。", verb)), actions: [[t("用文件里的"), "theirs", true], ...words] };
    return { text: whose(t("你{0}的这一块没能写进文件（周围的内容已被 Agent 改动）。", verb), t("你{0}的这一块没能写进文件（周围的内容已在外部改动）。", verb)), actions: [[t("用文件里的"), "theirs", true], ...words] };
  }
  return { text: whose(t("你新建（或放回）的这一块没法放进文件（周围的块已被 Agent 改动或删除）。"), t("你新建（或放回）的这一块没法放进文件（周围的块已在外部改动或删除）。")), actions: [[t("放到附近"), "nearby", true], [t("撤销这一块"), "undo"], copy] };
}

// The word diff (word-diff.mjs).
export { wordDiff };

// What of a version's markup the card shows where the two read the same (the feedback of 2026-12-04: 你的版本 and 文件里的
// both said 举例说明, one bold, the other not): its inline formatting, by the name the reader knows it by; a link is its
// words underlined, a color the kit's class; nothing else (no attribute, no other element; a formula its TeX).
const BOLD = t("加粗");
const ITALIC = t("斜体");
const STRUCK = t("删除线");
const FORMATS = { STRONG: BOLD, B: BOLD, EM: ITALIC, I: ITALIC, U: t("下划线"), S: STRUCK, DEL: STRUCK, STRIKE: STRUCK, CODE: t("行内代码"), A: t("链接"), SUB: t("下标"), SUP: t("上标") };
const COLOR = t("颜色");
const COLOR_CLASS = /^doc-(?:text|highlight)-[a-z]+$/;
const COLORED = new Set(["SPAN"]); // where a color stands
const LINKS = new Set(["A"]);

/** A version's inline HTML as the card prints it with its formatting: { nodes, formats } (the names of those it uses). */
export function formattedVersion(html, doc = document) {
  const template = doc.createElement("template");
  template.innerHTML = html;
  const formats = new Set();
  const copy = (node) => {
    if (node.nodeType === 3) return [doc.createTextNode(node.data)];
    if (node.nodeType !== 1) return [];
    const children = [...node.childNodes].flatMap(copy);
    const colors = COLORED.has(node.tagName) ? [...node.classList].filter((name) => COLOR_CLASS.test(name)) : [];
    const name = FORMATS[node.tagName] ?? (colors.length > 0 ? COLOR : null);
    if (!name) return children;
    formats.add(name);
    const own = LINKS.has(node.tagName) ? element("span", { class: "ge-conflict-link" }) : colors.length > 0 ? element("span", { class: colors.join(" ") }) : doc.createElement(node.tagName.toLowerCase());
    own.append(...children);
    return [own];
  };
  return { nodes: [...template.content.childNodes].flatMap(copy), formats };
}

/** The type a block's shape names (source/commit.mjs shapeOf: "h4", "p.doc-note"), by its label, or null. */
export function shapeLabel(shape, doc = document) {
  if (typeof shape !== "string" || !/^[a-z][a-z0-9]*(\.[^.\s]+)*$/.test(shape)) return null;
  const [tag, ...classes] = shape.split(".");
  const probe = doc.createElement(tag);
  if (classes.length > 0) probe.className = classes.join(" ");
  return typeLabel(probe);
}

/**
 * The two versions as the card prints them, each with the words it alone has marked in place: the reader's in
 * <del>, the file's in <ins> ([mine's nodes, theirs' nodes]). Null, both printed plain, where more than half of
 * either is its own word for word (a rewrite, not an edit: the marks would cover it whole; counted before the diff joins
 * a phrase's words into one run, or "milk and eggs" for "bread and butter" would lose its marks in a short text) or where
 * the diff does not give either back whole (it reads the first 1500 words of each).
 */
export function markedVersions(mine, theirs) {
  const runs = wordDiff(mine, theirs);
  const side = (own) => runs.filter(({ tag }) => tag === null || tag === own);
  const ours = side("del");
  const file = side("ins");
  const text = (list) => list.map((run) => run.text).join("");
  const apart = wordDiff(mine, theirs, { phrases: false });
  const alone = (own) => apart.reduce((sum, run) => sum + (run.tag === own ? run.text.length : 0), 0);
  if (text(ours) !== mine || text(file) !== theirs || alone("del") > mine.length / 2 || alone("ins") > theirs.length / 2) return null;
  const nodes = (list) => list.map(({ tag, text }) => (tag ? element(tag, { text }) : document.createTextNode(text)));
  return [nodes(ours), nodes(file)];
}

/** Whether a held entry is someone else's write putting back what the reader saved (its card says 改回去了). */
export const wasPutBack = (entry) => entry.kind === "reverted" || entry.kind === "reverted-unit" || entry.kind === "reverted-source";

/**
 * act(entry, action) -> Promise<boolean>: do what the reader chose ("mine", "theirs", "force",
 * "restore", "accept", "undo", "nearby"; "copy" and "copy-block" are done here); true when the card goes.
 * actMany([{ entry, action }]) -> Promise<Set of keys>: the same for many cards at once (全部恢复我的, 全部接受 Agent 的),
 * the keys of the cards that go; one by one with act where none is given. nodeOf(entry): the
 * block it is about, or null; restorable(entry): whether a text the file lost can be made again
 * as a new block; copyBlock(node): the block to the clipboard as the editor copies one selected (clipboard/
 * copyBlocks), whether it went; say(text, kind): the status line. heldWith(collected): the blocks held with a card's
 * text other than its own (split off it: commits `heldSplits`, of collected, the commits' collect() or theirs now),
 * flagged with it. ownerOf(node): the block a block split off one is written with (core.mjs partOwner, as the commits ask
 * it: commits `partOwner`, none beside a block the file has none of), or null.
 */
export function createConflicts({ act, actMany = null, nodeOf, restorable, copyBlock, say, heldWith = () => [], ownerOf = (node) => partOwner(node)?.owner ?? null }) {
  addStyle(PANEL_STYLE);
  addStyle(STYLE);
  const cards = new Map(); // key -> { entry, node }
  let panel = null;
  let leaving = null; // the panel fading out, the last card gone (taken back when a card comes meanwhile)
  let serial = 0;
  let listed = false; // 逐条查看 pressed: the cards, however many, until the panel goes
  let busy = false; // 全部… under way: every button of the panel waits
  // The action of a card's that keeps the reader's side (`mine`) or the file's, or null where it offers none.
  const sideAction = (entry, side) => describe(entry, restorable(entry)).actions.find(([, action]) => (side === "mine" ? MINE_SIDE : THEIRS_SIDE).has(action))?.[1] ?? null;
  const offering = (side) => [...cards.values()].filter(({ entry }) => sideAction(entry, side) !== null);
  // Shown again (收起, or fading out): it fades in, as it came (the bottom panels' one entrance, ui.mjs fadeIn).
  const reshow = () => {
    if (panel && (panel.hidden || panel.getAnimations?.().length)) fadeIn(panel);
  };

  const flag = (entry, on) => {
    const node = nodeOf(entry);
    if (on) node?.setAttribute("data-ge-flag", "conflict");
    else if (node?.getAttribute("data-ge-flag") === "conflict") node.removeAttribute("data-ge-flag");
  };

  function render() {
    if (cards.size === 0) {
      listed = false;
      // It fades out (100ms ease-in, as the bar); the room it took is given back once it has gone.
      if (panel) {
        const gone = panel;
        leaving = gone;
        fadeOut(gone, 100, () => {
          if (leaving !== gone) return;
          leaving = null;
          gone.remove();
          panelGone(gone);
        });
      }
      panel = null;
      return;
    }
    if (!panel && leaving) {
      panel = leaving;
      leaving = null;
      fadeIn(panel);
    } else if (!panel) {
      // role alert on its first show: a screen reader says it (nothing about what the card decides changes).
      panel = mount(element("div", { class: "ge-conflicts", role: "alert", "aria-label": t("冲突"), hidden: "" }), { beside: true });
      fadeIn(panel);
      panelShown(panel);
    } else panel.setAttribute("role", "region");
    const entries = [...cards.values()].map(({ entry }) => entry);
    const conflicts = entries.every((entry) => !unfit(entry));
    const count = conflicts ? t("{0} 处冲突待处理", cards.size) : t("{0} 处内容待处理", cards.size);
    // 全部恢复我的 (the reader's side, as each card's first button) and 全部接受 Agent 的, for the cards that offer each.
    const mine = offering("mine").length;
    const theirs = offering("theirs").length;
    const both = [
      ...(mine > 0 ? [textButton(t("全部恢复我的"), () => all("mine"), { primary: true, "data-all": "mine" })] : []),
      ...(theirs > 0 ? [textButton(whose(t("全部接受 Agent 的"), t("全部接受外部的")), () => all("theirs"), { "data-all": "theirs" })] : []),
    ];
    const compact = cards.size >= COMPACT_FROM && !listed;
    panel.toggleAttribute("data-compact", compact);
    if (compact) {
      // One bar: what happened, how many, and the two for all of them; 逐条查看 lists the cards.
      const said = entries.every(wasPutBack) ? whose(t("Agent 的写入改回了你保存的 {0} 处修改", cards.size), t("外部修改改回了你保存的 {0} 处修改", cards.size)) : count;
      panel.replaceChildren(element("div", { class: "ge-conflicts-head" }, element("span", { text: said })), textButton(t("逐条查看"), () => {
        listed = true;
        render();
      }, { quiet: true, "data-all": "each" }), ...both);
    } else {
      // Listed from the bar: 收起 goes back to the bar; else it hides the panel (a click on a flagged block shows it again).
      const back = cards.size >= COMPACT_FROM;
      const head = element("div", { class: "ge-conflicts-head" }, element("span", { text: count }), textButton(t("收起"), () => {
        if (!back) return void fadeOut(panel, 100);
        listed = false;
        render();
      }, { quiet: true }));
      const row = both.length > 0 && Math.max(mine, theirs) >= 2 ? [element("div", { class: "ge-conflicts-all" }, ...both)] : [];
      panel.replaceChildren(head, ...row, ...[...cards.values()].map(({ node }) => node));
    }
    if (busy) panel.querySelectorAll(".ge-btn").forEach((each) => { each.disabled = true; });
  }

  // 全部恢复我的 / 全部接受 Agent 的: each card that offers that side does it, all at once (actMany), and those done go.
  // A card that offers it not (no version of the reader's to keep: a component the Agent restructured) stays.
  async function all(side) {
    if (busy) return;
    const list = offering(side).map(({ entry }) => ({ entry, action: sideAction(entry, side) }));
    if (list.length === 0) return;
    busy = true;
    panel?.querySelectorAll(".ge-btn").forEach((each) => { each.disabled = true; });
    let done = new Set();
    try {
      done = actMany ? await actMany(list) : new Set(await list.reduce(async (keys, { entry, action }) => [...(await keys), ...((await act(entry, action).catch(() => false)) ? [entry.key] : [])], Promise.resolve([])));
    } catch {}
    busy = false;
    removeAll([...done]);
    if (done.size < list.length) say(t("没能完成，请再试一次。"), "error");
    if (panel) panel.querySelectorAll(".ge-btn").forEach((each) => { each.disabled = false; });
  }

  function card(entry) {
    const { text, both, actions } = describe(entry, restorable(entry));
    const mine = entry.mine && !holdsBlock(entry) ? plainText(entry.mine) : "";
    const theirs = typeof entry.theirs === "string" ? plainText(entry.theirs) : "";
    const node = element("div", { class: "ge-conflict" }, element("p", { text }));
    // Both versions shown: where they differ, marked in each. Where their words are the same, each with its formatting
    // (bold, a link, a color...) and what tells them apart said; where the blocks are of two types (a paragraph, a
    // heading 4), each labeled with its own.
    const marks = both && mine && theirs ? markedVersions(mine, theirs) : null;
    const alike = both && mine && theirs && mine === theirs && entry.mine !== entry.theirs;
    const ours = alike ? formattedVersion(entry.mine) : null;
    const file = alike ? formattedVersion(entry.theirs) : null;
    const shown = nodeOf(entry); // the reader's version is the block as it stands on the page
    const types = [shown ? typeLabel(shown) : null, shapeLabel(entry.theirsShape)];
    const typed = types[0] && types[1] && types[0] !== types[1];
    const label = (words, type) => element("div", { class: "ge-conflict-label", text: typed ? `${words} · ${type}` : words });
    const versions = element("div");
    if (mine) versions.append(label(t("你的版本"), types[0]), element("div", { class: "ge-version" }, ...(ours?.nodes ?? marks?.[0] ?? [mine])));
    if (both && theirs) versions.append(label(whose(t("文件里的（Agent 的）"), t("文件里的（外部修改）")), types[1]), element("div", { class: "ge-version" }, ...(file?.nodes ?? marks?.[1] ?? [theirs])));
    if (alike) {
      const only = (one, other) => [...one.formats].filter((name) => !other.formats.has(name)).join(t("、"));
      const [onlyMine, onlyFile] = [only(ours, file), only(file, ours)];
      const said = onlyMine && onlyFile ? t("文字相同，格式不同：你的版本有{0}，文件里的有{1}。", onlyMine, onlyFile)
        : onlyMine ? t("文字相同，格式不同：你的版本有{0}，文件里的没有。", onlyMine)
        : onlyFile ? t("文字相同，格式不同：文件里的有{0}，你的版本没有。", onlyFile)
        : t("文字相同，格式不同。");
      versions.append(element("div", { class: "ge-conflict-label", text: said }));
    }
    node.append(versions);
    const buttons = element("div", { class: "ge-actions" });
    const quiet = element("span", { class: "ge-conflict-quiet" }); // looking, not deciding: on the right
    for (const [label, action, primary] of actions) {
      buttons.append(textButton(label, async () => {
        if (action === "copy-block") {
          const node = nodeOf(entry);
          if (!node?.isConnected || !copyBlock(node)) say(t("没能完成，请再试一次。"), "error");
          return;
        }
        if (action === "copy") {
          // What the block holds now, with the blocks split off it now (written with it), while on the
          // page: the reader may have written on.
          // (A property's: what the reader typed, kept on the card: the bar holds the file's words.)
          const node = entry.kind === "property" ? null : nodeOf(entry);
          const parts = node?.parentElement ? [...node.parentElement.children].filter((other) => ownerOf(other) === node) : [];
          const text = [node, ...parts].filter((part) => part?.isConnected).map(blocksText).filter(Boolean).join("\n") || mine;
          if (text) navigator.clipboard?.writeText(text).then(() => say(t("已复制")));
          else say(t("没有可复制的文字。"));
          return;
        }
        buttons.querySelectorAll("button").forEach((each) => { each.disabled = true; });
        const done = await act(entry, action).catch(() => false);
        buttons.querySelectorAll("button").forEach((each) => { each.disabled = false; });
        if (done) remove(entry.key);
        else say(t("没能完成，请再试一次。"), "error");
      }, { primary: Boolean(primary) }));
    }
    if (nodeOf(entry)) quiet.append(textButton(t("定位"), () => locate(entry.key), { quiet: true }));
    if (quiet.childElementCount > 0) buttons.append(quiet);
    node.append(buttons);
    return node;
  }

  /** Hold these conflicts for the reader: each a card, its block flagged. */
  function add(entries) {
    for (const entry of entries) {
      // An entry with no key of its own (not one of commits' issues) gets the panel's own.
      const key = entry.key ?? `i${serial++}`;
      const held = { ...entry, key };
      cards.get(key)?.node.remove();
      cards.set(key, { entry: held, node: card(held) });
      flag(held, true);
    }
    reflag();
    render();
    reshow();
  }

  /**
   * The card of `key` goes (decided). Its block stays flagged while another card is about it (a
   * component's write held, and what someone else's write put back of what it wrote before).
   */
  function remove(key) {
    removeAll([key]);
  }
  // The cards of `keys` go, the panel drawn once.
  function removeAll(keys) {
    const gone = keys.map((key) => cards.get(key)).filter(Boolean);
    if (gone.length === 0) return;
    for (const { entry } of gone) cards.delete(entry.key);
    reflag(); // its block keeps the flag while another card is about it, those split off it while one holds them
    render();
  }

  /** The cards `lapsed(entry)` says are about nothing any more go. Returns their entries. */
  function drop(lapsed) {
    const gone = [...cards.values()].map(({ entry }) => entry).filter(lapsed);
    removeAll(gone.map((entry) => entry.key));
    return gone;
  }

  // Scroll to the block of a card, what hides it opened first (a closed disclosure, a tab not shown: the
  // kit's DocKit.reveal), and mark the card as the one looked at.
  function locate(key) {
    const found = cards.get(key);
    const node = found && nodeOf(found.entry);
    if (node) reveal(node); // a folded heading's section too (fold/)
    node?.scrollIntoView({ block: "center", behavior: still() ? "instant" : "smooth" });
    for (const other of cards.values()) other.node.toggleAttribute("data-ge-current", other === found);
  }

  /**
   * Flag again the block each card is about: undo or a conversion may have put another element in
   * its place (the one flagged before is off the page, or no longer what a card is about). The blocks
   * split off a text a card holds are flagged with it (heldWith): written with it, what is typed in them
   * waits on that card too, Enter in a flagged block making one after the card came (of `collected`, the
   * commits' collect(), where the caller has it).
   */
  function reflag(collected) {
    const current = new Set([...cards.values()].map(({ entry }) => nodeOf(entry)).filter(Boolean));
    let held = [];
    if (cards.size > 0) {
      try {
        held = heldWith(collected) ?? [];
      } catch {
        // What the commits hold cannot be read now (their collect threw: the page is shown anew from the crash buffer
        // after): the blocks flagged as they were, and the cards drawn all the same (the 5a-I review's R6).
        held = [...document.querySelectorAll('[data-ge-flag="conflict"]')];
      }
    }
    for (const node of held) current.add(node);
    for (const node of document.querySelectorAll('[data-ge-flag="conflict"]')) if (!current.has(node)) node.removeAttribute("data-ge-flag");
    for (const node of current) if (node.getAttribute("data-ge-flag") !== "conflict") node.setAttribute("data-ge-flag", "conflict");
  }

  /** A click on a flagged block: its card, shown. */
  function show(target) {
    // A block split off the one a card is about (flagged with it): that card.
    const split = target?.closest?.('[data-ge-flag="conflict"]');
    const owner = split ? ownerOf(split) : null;
    const found = [...cards.values()].find(({ entry }) => nodeOf(entry)?.contains(target))
      ?? (owner ? [...cards.values()].find(({ entry }) => nodeOf(entry)?.contains(owner)) : undefined);
    if (!found) return false;
    // The bar of many lists them: the card asked for is among them.
    if (panel?.hasAttribute("data-compact")) {
      listed = true;
      render();
    }
    reshow();
    for (const other of cards.values()) other.node.toggleAttribute("data-ge-current", other === found);
    found.node.scrollIntoView({ block: "nearest" });
    return true;
  }

  return { add, remove, drop, show, reflag, node: () => panel };
}
