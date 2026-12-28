import { CALLOUT, CALLOUT_FOLDED, CALLOUT_HEAD, calloutName } from "../../../shared/components/markdown.mjs";
import { CALLOUT_LOOKS, TITLED_TYPES, calloutIcon, titledIcon, titledType } from "../../../shared/markdown-looks.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { firstHost, heldIn, isEmpty, isHost, newContainer, newHost } from "../../page/core.mjs";
import { caretAt } from "../../page/caret.mjs";
import { begin, done, made } from "../../page/made.mjs";
import { isCallout, labelOf, newCallout } from "./callout.mjs";
import { rememberCallout } from "../../page/new-blocks.mjs";
import { pageProfile, quoteFamily } from "../../page/profile.mjs";

// 引用块 on the page: a quote has no 类型 (0.5.2's notes 6.2, the user's: "引用块 只用于引用原文。菜单移除「类型」"; GitHub's
// alerts are the callout's, components/callout/page.mjs). An Obsidian callout (a quote of its type, an Obsidian vault's
// 提示块) has 类型 in its block menu: Obsidian's 13 types, with their icons and colors, its own ticked, no 无类型 (Obsidian
// has no callout of none: one turns into a quote by the grid of 转换为). A callout with a title on a Markdown page of no vault
// (`> [!info]- 标题`, 0.5.5) has GitHub's five first and Obsidian's others after them, each as it is drawn there. A type picked keeps its element (the editor's
// look(), one undo step), which the commit writes as the word in its `[!type]` line; picked, the one it has too, it is the next new
// callout's while 自动记忆新建偏好 is on (0.5.2's notes 6.3: ../../page/new-blocks.mjs rememberCallout; a Gallery document's
// callout takes it where it is one of GitHub's five).
// Enter in a callout's title puts the caret into its first block (a paragraph made there when it has none), opened.

/** An Obsidian callout (the quote's one type that builds itself here: its title row) made again from the clipboard's description (its type's `build`, components/builders.mjs), or a new one (convert.mjs newHolder). */
export function build({ doc, block, inline, inner }) {
  const quote = newCallout(doc, typeof block.callout === "string" ? block.callout : "note", block);
  labelOf(quote).append(...inline(block.html ?? ""));
  if (block.blocks?.length > 0) quote.append(...inner(block.blocks));
  return quote;
}

/**
 * A quote made an Obsidian callout, or a callout a quote: made again as the other kind, holding the very blocks it held.
 * `to` { callout } an Obsidian callout (a quote marked data-md-callout, its title row first, its title empty: the kit shows
 * its type's name there), {} a plain quote (a callout's title, when it has words, its first paragraph). What the grid of
 * 转换为 does between the two (convert.mjs), as one function the tests call. Returns { focus, created } (made.mjs), the new
 * block first among created.
 */
export function retypeQuote(unit, to) {
  begin();
  const doc = unit.ownerDocument;
  const blocks = heldIn(unit).filter((block) => !(block.hasAttribute("data-ge-new") && isHost(block) && isEmpty(block)));
  const title = isCallout(unit) ? labelOf(unit) : null;
  if (title && !isEmpty(title)) {
    const first = newHost(doc, "paragraph");
    first.innerHTML = title.innerHTML;
    blocks.unshift(first);
  }
  let next;
  if (to.callout) {
    next = made(newCallout(doc, to.callout));
    next.append(...blocks);
  } else {
    next = made(newContainer(doc, "quote"));
    next.append(...(blocks.length > 0 ? blocks : [newHost(doc, "paragraph")]));
  }
  unit.replaceWith(next);
  return done([...next.querySelectorAll("*")].find((node) => isHost(node) && !node.closest(`.${CALLOUT_HEAD}`)) ?? (to.callout ? labelOf(next) : null));
}

/** The quote's page object: an Obsidian callout's block menu's 类型 and its name (提示块), and Enter in its title. */
export function create({ look, struct, say, limitText }) {

  // An Obsidian callout's type set, one undo step (its metadata, data-md-meta, stays: the file's word alone changes); the
  // name its empty title shows follows (no attribute the file has).
  function setType(target, name) {
    if (!look(target, { attributes: { [CALLOUT]: name } })) return;
    labelOf(target)?.setAttribute("data-md-default", calloutName(name));
  }

  // Enter in a callout's title: the caret goes into its first block, opened (the kit's data-md-folded off: the page's
  // alone), a paragraph made first in it where it holds none. True when handled.
  function enter(host) {
    const callout = host.getAttribute("data-ge-kind") === "calloutTitle" ? host.closest("blockquote") : null;
    if (!callout) return false;
    if (callout.hasAttribute(CALLOUT_FOLDED)) {
      if (globalThis.DocCallouts) globalThis.DocCallouts.set(callout, false);
      else callout.removeAttribute(CALLOUT_FOLDED);
    }
    const first = heldIn(callout).map((block) => (isHost(block) ? block : firstHost(block))).find(Boolean);
    if (first) caretAt(first, "start");
    else if (callout.hasAttribute("data-ge-box")) {
      const paragraph = newHost(document, "paragraph");
      struct([callout], [], () => {
        host.closest(`.${CALLOUT_HEAD}`).after(paragraph);
        return { touched: [paragraph], focus: paragraph };
      });
      caretAt(paragraph, "start");
    } else say?.(limitText?.(host, "split"));
    return true;
  }

  return {
    keys: { enter: ({ host }) => enter(host) },
    // An Obsidian callout is 提示块 at its block menu's head (block-info.mjs nameOf), a plain quote its kind's 引用块.
    nameOf: (target) => (isCallout(target) ? t("提示块") : undefined),
    menuItems(target) {
      // An Obsidian callout (the empty type, `[! ]`, is one: a note's look): Obsidian's types, each with its icon and color,
      // its own ticked (an alias its type's; one of a type of none of them, `[!callout]` among them, none), the one picked one
      // undo step (look()). A plain quote: none.
      const callout = target?.localName === "blockquote" ? target.getAttribute(CALLOUT) : null;
      if (callout === null || !look || !struct) return [];
      const plain = Boolean(pageProfile()) && quoteFamily() === "github";
      const known = CALLOUT_LOOKS.find(([name, aliases]) => name === callout || aliases.includes(callout))?.[0] ?? null;
      const own = known === null || !plain ? known : titledType(callout);
      const icon = plain ? titledIcon : calloutIcon;
      return [{
        label: t("类型"), icon: icon(callout),
        submenu: () => (plain ? TITLED_TYPES : CALLOUT_LOOKS.map(([name]) => name)).map((name) => ({ label: calloutName(name), icon: icon(name), current: name === own, run: () => {
          rememberCallout(name);
          if (name !== callout) setType(target, name);
        } })),
      }];
    },
  };
}
