import { CALLOUT_KIND, isCalloutKind } from "../../../shared/components/callout.mjs";

// 提示块 in the file (the server's, source/): div.doc-callout, its color (one given or pasted with it) after the kit's class, its
// type (`alert`: one of GitHub's five, the block menu's 类型) as data-callout, its blocks inside it.

export default {
  callout: {
    check: (node) => node.alert === undefined || isCalloutKind(node.alert),
    write(node, w) {
      const names = ["doc-callout", ...(node.classes ?? [])].join(" "); // its color, checked by the caller
      return w.block(`<div class="${names}"${node.alert ? ` ${CALLOUT_KIND}="${node.alert}"` : ""}${w.id}>`, w.children(w.inner), "</div>");
    },
  },
};
