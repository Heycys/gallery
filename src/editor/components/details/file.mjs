import { oldCalloutFields } from "../../../shared/old-callouts.mjs";

// 折叠列表 in report.html (the server's, source/): a disclosure made on the page is written as the
// kit writes one, closed (open where it is a copy of one its file has open, `open` of the page's
// description: the author's start, carried; whether the reader has it open is the reader's alone,
// page/view-state.mjs, never written): <details class="doc-details"><summary><span
// class="doc-details-summary-label">title</span></summary><div class="doc-details-content">
// its blocks, one indentation step deeper</div></details>, its background color (one pasted with
// it) a class after doc-details. It has a title and may hold no blocks. (An Obsidian callout is a
// quote of its type: components/quote/file.mjs.)
// A page of before 2026-12-17 (a tab left open while the server's code changed, a crash buffer's commit sent again by the
// next page) sends a callout it made as a disclosure marked with its type ({ callout, meta, fold }: the "/" menu's 提示块, a
// quote given a type): checked as a callout's fields are and written as a callout is now, by its own type's writer (the
// engine's `render` of it as an `obsidianCallout`: a quote of its type, never a disclosure's shell), as what such a page holds
// of the file is seen as one (src/shared/old-callouts.mjs).

const isCallout = (node) => node.callout !== undefined;

export default {
  details: {
    empty: true,
    // Its title: inline text, as a summary label takes it, or none; an old page's callout as a callout's; open (its file's) or not.
    check: (node, context) => (node.title === "" || context.validLeaf({ tag: "span" }, node.title)) && (!isCallout(node) || oldCalloutFields(node)) && (node.open === undefined || node.open === true),
    write(node, w) {
      if (isCallout(node)) return w.render({ ...node, type: "obsidianCallout" }, w.indent);
      // Its blocks go in the content region, one step deeper; it opens closed, as the kit's disclosures do, unless it is a copy of
      // one whose file has it open.
      const deeper = w.inner === null ? null : w.inner + w.step;
      const content = w.block('<div class="doc-details-content">', w.children(deeper), "</div>", w.inner, deeper);
      const color = node.classes?.length ? ` ${node.classes.join(" ")}` : ""; // its background, checked by the caller
      return w.block(`<details class="doc-details${color}"${node.open === true ? " open" : ""}${w.id}>`, [`<summary><span class="doc-details-summary-label">${node.title}</span></summary>`, node.children.length > 0 ? content : '<div class="doc-details-content"></div>'], "</details>");
    },
  },
};
