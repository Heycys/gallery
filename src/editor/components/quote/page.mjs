import { ALERT, CALLOUT, CALLOUT_FOLDED, CALLOUT_HEAD, calloutName } from "../../../shared/components/markdown.mjs";
import { ALERT_LOOKS, CALLOUT_LOOKS, alertIcon, calloutIcon, calloutLook } from "../../../shared/markdown-looks.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { firstHost, heldIn, isEmpty, isHost, newContainer, newHost } from "../../page/core.mjs";
import { caretAt } from "../../page/caret.mjs";
import { begin, done, made } from "../../page/made.mjs";
import { quoteFamily } from "../../page/profile.mjs";
import { isCallout, labelOf, newCallout } from "./callout.mjs";
import { QUOTE_ICON } from "./index.mjs";

// 引用块 on the page. Its block menu has 类型 (md-page-top, 2026-12-13, the reader's words: "手柄选项卡里面都增加这个选项，
// 然后二级菜单里面有一个无类型的选项，就可以变成普通引用块"; on a Gallery document too since md-quote-types, the same menu):
// 无类型 (a plain quote) first, then the types of the folder's platform as it names and draws them (profile.mjs
// quoteFamily): in an Obsidian vault Obsidian's callouts (its 13, with their icons and colors: a quote given one is a
// callout, and a callout's menu is the same), elsewhere GitHub's five alerts (English, as on github.com), offered on a
// quote GitHub reads them on (`NESTED`: in no list item, quote, callout or footnote). An alert lists GitHub's five wherever it
// is (in a vault too: a document of GitHub's moved there), so that it can be another or none. A GitHub alert
// (stage P2e: a quote marked with its type, data-md-alert) or an Obsidian callout turned another of its kind's types keeps
// its element (the editor's look(), one undo step), which the commit writes as the word in its `[!TYPE]` line; between
// 无类型 and a type the quote is made again as the other kind holding the same blocks (retype, one undo step), which the
// commit writes as its `[!type]` line put in or taken out (src/formats/markdown/put.mjs rewraps).
// Enter in a callout's title puts the caret into its first block (a paragraph made there when it has none), opened.

/** An Obsidian callout (the quote's one type that builds itself here: its title row) made again from the clipboard's description (its type's `build`, components/builders.mjs), or a new one (convert.mjs newHolder). */
export function build({ doc, block, inline, inner }) {
  const quote = newCallout(doc, typeof block.callout === "string" ? block.callout : "note", block);
  labelOf(quote).append(...inline(block.html ?? ""));
  if (block.blocks?.length > 0) quote.append(...inner(block.blocks));
  return quote;
}

/**
 * A quote given a type, or its type taken away: made again as the kind that type is, holding the very
 * blocks it held. `to` { alert } a GitHub alert (a quote marked data-md-alert), { callout } an Obsidian callout (a
 * quote marked data-md-callout, its title row first, its title empty: the kit shows its type's name there), {} a plain
 * quote (a callout's title, when it has words, its first paragraph). Returns { focus, created } (made.mjs), the new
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
    if (to.alert) next.setAttribute(ALERT, to.alert);
    next.append(...(blocks.length > 0 ? blocks : [newHost(doc, "paragraph")]));
  }
  unit.replaceWith(next);
  return done([...next.querySelectorAll("*")].find((node) => isHost(node) && !node.closest(`.${CALLOUT_HEAD}`)) ?? (to.callout ? labelOf(next) : null));
}

// Where GitHub reads no alert: a quote in a list item, in another quote (an Obsidian callout is one) or in a footnote's
// definition. Anywhere else (the page itself, a Gallery document's section, column or disclosure) it does.
const NESTED = "li, blockquote, .doc-md-footnote";

/** The quote's page object: its block menu's 类型, retype, and Enter in a callout's title. */
export function create({ look, struct, blocks, say, limitText }) {
  /**
   * `unit` retyped (retypeQuote) as one undo step, the block it is now selected (undo selects what it was): the child lists
   * of its box and of it (the blocks move out of it) recorded, the new block's as it made them.
   */
  function retype(unit, to) {
    let next = null;
    const parents = [...new Set([unit.parentElement, unit].filter(Boolean))];
    const result = struct?.(parents, [], () => {
      const turned = retypeQuote(unit, to);
      next = turned.created[0] ?? null;
      return { touched: turned.focus ? [turned.focus] : [], focus: turned.focus, created: turned.created, select: unit, selectAfter: next };
    });
    if (result && next?.isConnected) blocks?.()?.select(next, { quiet: true });
  }
  /** A plain quote's row of 类型 (its own menu's and a callout's). */
  const noTypeRow = (current, run) => ({ label: t("无类型"), icon: QUOTE_ICON, current, run });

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
    retype,
    noTypeRow,
    keys: { enter: ({ host }) => enter(host) },
    menuItems(target) {
      if (target?.localName !== "blockquote" || !struct) return [];
      // An Obsidian callout (the empty type, `[! ]`, is one: a note's look): 无类型 first (a plain quote of the blocks it
      // holds, its title their first paragraph), then Obsidian's types, each with its icon and color, the one picked one
      // undo step (look()).
      const callout = target.getAttribute(CALLOUT);
      if (callout !== null) {
        if (!look) return [];
        const [own] = calloutLook(callout);
        return [{
          label: t("类型"), icon: calloutIcon(callout),
          submenu: () => [noTypeRow(false, () => retype(target, {})), ...CALLOUT_LOOKS.map(([name]) => ({ label: calloutName(name), icon: calloutIcon(name), current: name === own, run: () => setType(target, name) }))],
        }];
      }
      const type = target.getAttribute(ALERT);
      if (!type && quoteFamily() === "obsidian") {
        return [{
          label: t("类型"), icon: QUOTE_ICON,
          submenu: () => [noTypeRow(true, () => {}), ...CALLOUT_LOOKS.map(([name]) => ({ label: calloutName(name), icon: calloutIcon(name), current: false, run: () => retype(target, { callout: name }) }))],
        }];
      }
      // GitHub reads an alert at the top level only: a plain quote in a list or another quote has no 类型.
      if (!type && target.parentElement?.closest(NESTED)) return [];
      return [{
        label: t("类型"), icon: type ? alertIcon(type) : QUOTE_ICON,
        submenu: () => [
          noTypeRow(!type, () => type && retype(target, {})),
          ...ALERT_LOOKS.map(([name, label]) => ({ label, icon: alertIcon(name), current: name === type, run: () => (type ? look(target, { attributes: { [ALERT]: name } }) : retype(target, { alert: name })) })),
        ],
      }];
    },
  };
}
