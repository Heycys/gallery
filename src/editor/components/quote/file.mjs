import { ALERT, ALERT_TYPES, CALLOUT, CALLOUT_FOLD, CALLOUT_FOLDED, CALLOUT_HEAD, CALLOUT_LABEL, CALLOUT_META, CALLOUT_TYPE, calloutName } from "../../../shared/components/markdown.mjs";
import { escapeAttribute } from "../../../shared/escape.mjs";

// 引用块 in the file (the server's, source/): a quote made on the page is written as <blockquote>, its blocks inside
// it, its color (one pasted with it) as its class; a GitHub alert (a local folder's Markdown page, stage P2e: the "/"
// menu's 提示块, a pasted one) with its type, data-md-alert, which the view's writer reads (src/formats/markdown/). An
// Obsidian callout (a local folder's Markdown page in a vault: the "/" menu's 提示块, a quote given one of its types, a
// pasted one) is written as the view writes one: a quote of its type (data-md-callout), metadata (data-md-meta) and fold
// sign (data-md-fold), folded by `-` (data-md-folded), its title row first (div.doc-md-callout-title, its label's
// default name, data-md-default, of its type), its blocks after that row.

export default {
  quote: {
    check: (node) => node.alert === undefined || ALERT_TYPES.includes(node.alert),
    write(node, w) {
      const names = node.classes?.length ? ` class="${node.classes.join(" ")}"` : ""; // its color, checked by the caller
      return w.block(`<blockquote${names}${node.alert ? ` ${ALERT}="${node.alert}"` : ""}${w.id}>`, w.children(w.inner), "</blockquote>");
    },
  },
  obsidianCallout: {
    empty: true,
    // Its title: inline text, as a label takes it, or none; its type, metadata and fold sign as the view writes them.
    check: (node, { validLeaf }) => (node.title === "" || validLeaf({ tag: "span" }, node.title))
      && typeof node.callout === "string" && CALLOUT_TYPE.test(node.callout) && (node.meta === undefined || (typeof node.meta === "string" && !/[\]\r\n]/.test(node.meta))) && [undefined, "-", "+"].includes(node.fold),
    write(node, w) {
      const meta = node.meta !== undefined ? ` ${CALLOUT_META}="${escapeAttribute(node.meta)}"` : "";
      const fold = node.fold ? ` ${CALLOUT_FOLD}="${node.fold}"${node.fold === "-" ? ` ${CALLOUT_FOLDED}` : ""}` : "";
      const head = `<div class="${CALLOUT_HEAD}"><span class="${CALLOUT_LABEL}" data-md-default="${escapeAttribute(calloutName(node.callout))}">${node.title}</span></div>`;
      return w.block(`<blockquote ${CALLOUT}="${escapeAttribute(node.callout)}"${meta}${fold}${w.id}>`, [head, ...w.children(w.inner)], "</blockquote>");
    },
  },
};
