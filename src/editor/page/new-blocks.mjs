import { CALLOUT_KIND, calloutNested } from "../../shared/components/callout.mjs";
import { newCalloutType, newHighlightLook, rememberNewBlock } from "../../shared/new-blocks.mjs";
import { backgroundClass } from "../components/colors.mjs";
import { ICON, iconElement } from "../components/icon/index.mjs";
import { isEmpty, isHost } from "./core.mjs";
import { allows } from "./profile.mjs";

// New blocks as the reader would have them (0.5.2's notes 6.3; src/shared/new-blocks.mjs, docs/editor.md "New blocks' defaults"):
// a callout, a highlight block, an Obsidian vault's callout made on the page (convert.mjs: the "/" menu, 在下方新建, a block or
// several turned into one) opens with the reader's default, as 设置 › 组件列表 › 内置块 shows it; a code block's title row is
// components/code/page.mjs newCode's. And what the reader picks becomes that default while 自动记忆新建偏好 is on: a callout's
// 类型 (any callout's, 无类型 too: components/callout/page.mjs, components/quote/page.mjs), and the color or icon (or none) of a
// highlight block made on this page that has had no words yet (block-menu/index.mjs's 颜色, components/icon/page.mjs's picker).
// Which highlight blocks those are is the page's own knowledge, kept nowhere else (no attribute: a commit of a Gallery document
// takes data-ge-new off a block it wrote): a block this module dressed with no words in it, until words come into it, which
// it watches for; typed in once, a block is no new one any more, emptied again or not.

// A highlight block made on this page with no words in it yet (and none since).
const fresh = new WeakSet();

// Whether a highlight block holds no words: its icon, and empty text blocks alone.
const wordless = (panel) => [...panel.children].every((child) => child.classList.contains(ICON) || (isHost(child) && isEmpty(child)));

// A highlight block watched while it has no words: the first that come let it go for good.
function watch(panel) {
  fresh.add(panel);
  const Observer = panel.ownerDocument.defaultView?.MutationObserver ?? globalThis.MutationObserver;
  if (typeof Observer !== "function") return; // (no window: isFresh still asks whether it has words)
  const observer = new Observer(() => {
    if (wordless(panel)) return;
    fresh.delete(panel);
    observer.disconnect();
  });
  observer.observe(panel, { childList: true, subtree: true, characterData: true });
}

/** Whether a highlight block is one made on this page that has had no words yet: what is done to it now is the next new one's. */
export const isFresh = (panel) => fresh.has(panel) && wordless(panel);

/** The type a new Obsidian callout of this page takes (convert.mjs newHolder: its page.mjs `build`'s `callout`). */
export const newObsidianCallout = () => newCalloutType("obsidian");

/**
 * A container of `type` the page has just made (convert.mjs, its blocks in it and in its place) dressed as the reader's
 * default says: a highlight block its icon (first in it; its type's `leadIcon`, 💡, where the reader set none the page writes)
 * and background, where the page writes them; a callout its type, where GitHub reads one (`calloutNested`: none in a list item, a
 * quote, another callout...). Another type opens with its `leadIcon` where it has one (the third argument: its type's description, registry.mjs).
 */
export function dressNew(container, type, { leadIcon } = {}) {
  if (type === "highlight") {
    const { color, icon } = newHighlightLook({ colors: allows("blockColor") || allows("highlightColor"), pictures: allows("blockIconPictures"), ...(leadIcon ? { fallback: leadIcon } : {}) });
    if (icon) container.prepend(iconElement(container.ownerDocument, icon));
    if (color) container.classList.add(backgroundClass(color));
    if (wordless(container)) watch(container);
  } else if (type === "callout") {
    const kind = newCalloutType("gallery"); // (a vault's page makes an Obsidian callout: newObsidianCallout)
    if (kind && !calloutNested(container)) container.setAttribute(CALLOUT_KIND, kind);
  } else if (leadIcon) container.prepend(iconElement(container.ownerDocument, leadIcon));
  return container;
}

/** A callout's type picked by the reader (its block menu's 类型: "" or null none, a type of GitHub's or of a vault's), the next new one's. */
export const rememberCallout = (type) => rememberNewBlock("newCallout", type ?? "");

/**
 * A highlight block's background (`color`: a name, null none) or icon (`icon`: its value, null none) changed by the reader: the next
 * new one's when the block is new and has no words yet (isFresh). A picture is never kept (it is its document's).
 */
export function rememberPanel(panel, { color, icon } = {}) {
  if (!panel || !isFresh(panel)) return false;
  let kept = false;
  if (color !== undefined) kept = rememberNewBlock("newHighlightColor", color ?? "") || kept;
  if (icon !== undefined) kept = rememberNewBlock("newHighlightIcon", icon ?? "") || kept;
  return kept;
}

