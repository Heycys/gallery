// /kit/database.js: a database (多维表格, src/shared/database.mjs) drawn as its views, by the kit's own code
// (no framework: plain modules, as the kit's tables, charts and code blocks are). Each div.doc-database is one
// instance: what it draws goes in an element of its own at its end (.doc-database-app: its view, and a layer
// its cards, its record's details and its words of a moment stand in), its table and script hidden while it
// draws (data-doc-database). It reads its parts as it starts and each time they change (`source`: an undo, the
// Agent's write, its own edit coming back), and asks to write them through its context (context.edit, which the
// page editor takes as one step of undo); where no editor takes edits (an export, a presentation) it reads
// only. An export of the view takes its drawing off again (`dehydrate` and its description's runtime): the
// copy's kit draws it anew from the parts. What is asked of it on it: 整页打开 (doc-database-full, `detail.open` true,
// false or none to switch it: full.js; each change said on it, bubbling, doc-database-full-change `detail.full`), and a
// link to a record of it (doc-database-reveal, `detail.record`: canceled where it opened the record's details).
import { createDatabase } from "./app.js";
import { followDrag } from "./drag-cursor.js";
import { createStore } from "./store.js";
import { waitsFor } from "./full.js";
import { WIDE } from "../../../shared/table-across.mjs";
import { databasePages, slotRecord } from "../../../shared/database.mjs";
import { PROVISIONAL } from "../../../shared/provisional.mjs";
import { PEEK, SHOWN, SURFACE } from "./peek.js";

const APP = "doc-database-app";
const DRAWN = "data-doc-database";

function dehydrate(host) {
  for (const app of host.querySelectorAll(`:scope > .${APP}`)) app.remove();
  host.removeAttribute(DRAWN);
  // Its pages made a record's details (peek.js): what was drawn in them, and their marks, taken off.
  const { pages, slots } = databasePages(host);
  if (pages) {
    for (const drawn of pages.querySelectorAll(`:scope > .${APP}`)) drawn.remove();
    for (const name of ["popover", PEEK, SURFACE, "role", "aria-label", "style"]) pages.removeAttribute(name);
    for (const { node } of slots) node.removeAttribute(SHOWN);
    // A body the page shows before its first word is none of the file's (PROVISIONAL), nor are pages made for it alone.
    for (const node of pages.querySelectorAll(`:scope > [${PROVISIONAL}]`)) node.remove();
    if (pages.hasAttribute(PROVISIONAL)) pages.remove();
  }
}

// Its records' bodies watched: its pages made or taken away (the host's children), a slot made or taken away in
// them (their children), whoever did it (the page editor's step, its undo, someone else's write); `heard()` then.
// What a body holds changing besides (typed in, a block made or taken away, its first word making it the file's:
// PROVISIONAL taken off), or a slot made or taken away: `typed(ids)`, the records', once a frame. Its record template
// taken away or made again (PROVISIONAL on its slot, which the page keeps: editor database/page.mjs) is `heard()` too.
function watchBodies(host, heard, typed) {
  let pages = null;
  let dirty = new Set();
  let frame = 0;
  const flush = () => {
    frame = 0;
    const ids = [...dirty];
    dirty = new Set();
    if (ids.length) typed(ids);
  };
  const recordOf = (node) => (node?.nodeType === 1 ? slotRecord(node.getAttribute("data-doc-slot")) : null);
  // The record whose body holds `node`: its slot's, the child of the pages it is in.
  const holder = (node) => {
    for (let at = node; at && at !== pages; at = at.parentNode) if (at.parentNode === pages) return recordOf(at);
    return null;
  };
  const inner = new MutationObserver((records) => {
    let slots = false;
    for (const record of records) {
      if (record.target === pages) {
        if (record.type !== "childList") continue;
        slots = true;
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          const id = recordOf(node);
          if (id) dirty.add(id);
        }
        continue;
      }
      // Its record template taken away or made again on the page (PROVISIONAL on its slot, which stays): as a slot made or taken away.
      if (record.type === "attributes" && record.target.parentNode === pages && record.target.getAttribute("data-doc-slot") === "template") slots = true;
      const id = holder(record.target);
      if (id) dirty.add(id);
    }
    if (slots) heard();
    if (dirty.size && !frame) frame = requestAnimationFrame(flush);
  });
  const watch = () => inner.observe(pages, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [PROVISIONAL] });
  const outer = new MutationObserver(() => {
    const now = databasePages(host).pages;
    if (now === pages) return;
    pages = now;
    inner.disconnect();
    if (pages) watch();
    heard();
  });
  outer.observe(host, { childList: true });
  pages = databasePages(host).pages;
  if (pages) watch();
  return () => {
    outer.disconnect();
    inner.disconnect();
    cancelAnimationFrame(frame);
  };
}

function mount(host, context) {
  dehydrate(host); // what a node put back by an undo carries from an earlier drawing
  const view = document.createElement("div");
  view.className = "db-view";
  const layer = document.createElement("div");
  layer.className = "db-layer";
  const app = document.createElement("div");
  app.className = APP;
  app.append(view, layer);
  host.append(app);
  host.setAttribute(DRAWN, "");
  const unfollow = followDrag(app);
  const store = createStore(host, context, layer);
  const drawing = createDatabase(store);
  view.append(drawing.element);
  drawing.update();
  // Its own 宽多维表格 switched on it (the page editor's block menu, undone too; an Agent's write the page took in):
  // placed again, past the text or back in it (across.js).
  const widened = new MutationObserver(() => drawing.place());
  widened.observe(host, { attributes: true, attributeFilter: [WIDE] });
  const unwatch = watchBodies(host, () => drawing.bodies(), (ids) => drawing.bodyWords(ids));
  const onFull = (event) => {
    const open = event.detail?.open;
    event.preventDefault();
    drawing.setFull(typeof open === "boolean" ? open : !store.ui.full);
  };
  const onReveal = (event) => {
    if (drawing.reveal(event.detail?.record)) event.preventDefault();
  };
  host.addEventListener("doc-database-full", onFull);
  host.addEventListener("doc-database-reveal", onReveal);
  // Drawn anew while it stood over the whole page (its block made anew by a write the page took in): it stays so.
  if (waitsFor(host)) drawing.setFull(true);
  return {
    update(reason) {
      if (reason === "editable") store.editableChanged();
      else if (reason === "source") store.reread();
      else if (reason === "layout" || reason === "resize") drawing.place();
    },
    destroy() {
      host.removeEventListener("doc-database-full", onFull);
      host.removeEventListener("doc-database-reveal", onReveal);
      widened.disconnect();
      unwatch();
      drawing.destroy();
      store.destroy();
      app.remove();
      unfollow();
      host.removeAttribute(DRAWN);
    },
  };
}

globalThis.DocKit.component({ id: "database", owns: true, on: ["source", "editable", "layout", "resize"], mount, dehydrate });
