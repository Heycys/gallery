import { newHost } from "../core.mjs";
import { select } from "../caret.mjs";
import { readPages } from "../links/pages.mjs";
import { pageChip } from "../links/views.mjs";
import { note } from "../overlays.mjs";
import { allows } from "../profile.mjs";

// A page of the workbench's sidebar dragged into the document (docs/editor.md, "Dropping a page from
// the sidebar"): the workbench keeps the drag (its rows are its own, and the frame takes no pointer
// while one is dragged), and tells the page where the pointer is over it by the session's command
// `drop-page` (session.mjs; docs/workbench.md), in the frame's coordinates:
//
//   over   the place under the pointer shown by the line a block dragged there shows: a blue line
//          across the page between two blocks (the user's of 2026-12-17, item 71: 立刻显示水平插入线), the
//          place a paragraph dragged by its handle would go (drag/ `outside`, as files dragged in from the
//          computer show theirs: drop-in/), wherever the pointer is over the page: on a block's words the
//          gap above or below it by the half the pointer is in, below the last block after it, over the
//          title before the first (never among the header's lines), beside the column at that height;
//          never beside a block in a new column (no 分栏 here: the line is always across). The page scrolls by its window's top and
//          bottom edges as for a drag of blocks, the line following.
//   drop   a new paragraph there holding the page block of that page (the one "@" puts for it:
//          links/views.mjs pageChip, from the list "@" reads, links/pages.mjs), the caret after it, one
//          undo step.
//   leave  the line goes (the pointer left the frame, Esc, the drag cancelled).
//
// A page "@" cannot link (not in its list: a web link, a draft of another workspace, the trash) is never
// dropped and shows no line once that list is read; this page itself is, as "@" lists it. A local folder's
// Gallery document (5a-N) takes what its "@" lists, every registered folder's documents by their file ids
// (links/pages.mjs readFolderPages: a document of another folder too, none in an assets/ folder), the block
// written as "@" writes it (its path from this document, its Native ID); a page whose profile allows no
// "mentions" takes none, saying `unavailable` (none since 052-md-links: a Markdown document's page takes one
// as its "@" puts it, [标题](地址)<!-- gallery:mention -->, a vault's too; the workbench asks it as it asks a Gallery
// document since 0.5.2: useTreeDnd.ts takesPages). Where nothing takes a paragraph (over a Sheet's tab row) there is no
// line and the reply's `takes` says so: the workbench makes that point one of its split halves
// (docs/workbench.md "Dragging a page into the document").

/**
 * editing(): whether the page edits; active(): whether the block tools may act (editor.mjs `active`);
 * blocks(): the block tools (blocks.mjs: `outside`); page(): this page, as readPages takes it;
 * closeTyped(): the "/" and "@" menus let go of what is typed for them (they hold commits back);
 * typed(host): its placeholder and what follows the text looked at again (typing/).
 */
// Where a page block goes: across the page's body, never beside a block in a new column (分栏) nor among the header's lines (over
// the title the place is before the first block).
const WHERE = { beside: false, header: false };

// The kind of block a page dropped makes: a paragraph holding its page block (placed as one dragged there is: drag/ `outside`).
const MADE = "paragraph";

export function createPageDrop({ editing, active, blocks, page, closeTyped, typed = () => {} }) {
  let hover = null; // { slug, list: the pages "@" lists (a promise), found: that list once read }

  const tools = () => (editing() && active() ? blocks()?.outside ?? null : null);

  // Whether the page dragged is one "@" lists: true until its list is read (a moment), then by it.
  const linkable = (state) => !state.found || state.found.pages.some(({ slug }) => slug === state.slug);

  function leave() {
    hover = null;
    blocks()?.outside?.leave();
  }

  // The line where a paragraph would go with the pointer at (x, y); whether there is one.
  function show(outside, x, y) {
    if (!linkable(hover)) {
      outside.leave();
      return false;
    }
    outside.over([MADE], x, y, () => null, WHERE);
    return Boolean(outside.place);
  }

  function over(x, y, slug) {
    if (!hover || hover.slug !== slug) {
      const state = { slug, list: readPages(page()), found: null };
      state.list.then((list) => {
        state.found = list ?? { pages: [] };
      });
      hover = state;
      note("drag", `page ${slug} over`);
    }
    const outside = tools();
    return outside ? show(outside, x, y) : false;
  }

  async function drop(x, y, slug) {
    const list = hover?.slug === slug ? hover.list : readPages(page());
    const outside = tools();
    // Where it goes is where the line stands at the drop's point (the place said then).
    const place = outside && (!hover || hover.slug === slug) ? (outside.over([MADE], x, y, () => null, WHERE), outside.place) : null;
    hover = null;
    outside?.leave(place?.nest ?? place?.container ?? null);
    const chosen = (await list)?.pages.find((one) => one.slug === slug) ?? null;
    if (!chosen || !place || !editing() || !outside) return false;
    closeTyped(); // a menu standing elsewhere lets go of what is typed for it, which holds commits back
    const block = newHost(document, MADE);
    const chip = pageChip(chosen);
    block.append(chip);
    if (!outside.put([block], place)) return false;
    const after = document.createRange();
    after.setStartAfter(chip);
    after.collapse(true);
    window.focus();
    block.focus({ preventScroll: true });
    select(after);
    typed(block);
    note("drag", `page ${slug} dropped`);
    return true;
  }

  return {
    /** The session's `drop-page` ({ phase, x, y, page }): its reply's fields. */
    async command({ phase, x, y, page: slug }) {
      if (phase === "leave" || !allows("mentions")) {
        leave();
        return phase === "leave" ? { ok: true } : { ok: false, reason: "unavailable" };
      }
      if (!editing()) {
        leave();
        return { ok: false, reason: "editing" };
      }
      if (!Number.isFinite(x) || !Number.isFinite(y) || typeof slug !== "string" || !slug) return { ok: false, reason: "place" };
      if (phase === "over") return { ok: true, takes: over(x, y, slug) };
      if (phase === "drop") return { ok: true, placed: await drop(x, y, slug) };
      return { ok: false, reason: "phase" };
    },
  };
}
