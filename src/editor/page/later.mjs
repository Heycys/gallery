// The text blocks a long page prepares later (docs/editor.md "Preparing later"): enter() makes editable at once only the
// blocks near the window (and the title, a code block, a Sheet tab's name: always), the rest one batch at a time while the
// page is idle (editor.mjs prepareLater). Until a block is prepared it is as the page was served: no contenteditable, no
// baseline, so no caret goes into it, no commit reads it (collectEdits passes a block with no baseline by: unchanged), and
// nothing the reader does can change it. Whatever may reach such a block first has every block prepared (prepareAll), or
// those around where it goes (prepareNear): what the reader does on the page (the guard below), the workbench's commands
// (editor.mjs COMMANDS), someone else's write taken in (pull/), the review of an Agent's changes and 批注 drawn, a jump to a
// block, printing. The guard listens on the window, in the capture phase, from this module's evaluation: editor.mjs imports
// it before any module that listens, so it hears every event before anything of the editor's.

let later = null; // { all(), near(node) } while blocks wait; null once every one is prepared (or none waits: a short page)
let rebuilt = false; // whether blocks were rebuilt since the pointer last moved (pressedAnew)

/** How many blocks still wait to be prepared (none on a short page, and once every one is). */
export const waiting = () => later?.left() ?? 0;

/** Every block that waits prepared now. */
export function prepareAll() {
  later?.all();
}

/** The blocks around `node` (an element of the page, or a text in it; null: the window) prepared now, if any wait. */
export function prepareNear(node = null) {
  later?.near(node);
}

// How long a batch of the idle preparation takes at most (ms), and how many blocks it takes at least and at most.
const BATCH_MS = 12;
const BATCH = [4, 400];
const idle = globalThis.requestIdleCallback ? (run) => requestIdleCallback(run, { timeout: 1000 }) : (run) => setTimeout(() => run({ timeRemaining: () => BATCH_MS, didTimeout: false }), 16);

/**
 * The unit a text block sits in when it is not one itself (a table's cell, a card's title: the innermost data-ge-unit around
 * it), null for one that is (a paragraph, an item). Its blocks stand together in the page's order.
 */
export const ownerOf = (node) => (node.hasAttribute("data-ge-unit") ? null : node.parentElement?.closest("[data-ge-unit]") ?? null);

/**
 * `nodes` (the text blocks that wait, in the page's order) prepared by `prepare(indices)` (their indices, ascending, none
 * twice): a batch at a time while the page is idle, from the window down, then up (from where the reader scrolled to,
 * where that moved; none with `idle` false, the tests'); all at once when asked (prepareAll), or those around a node
 * (prepareNear).
 * Each batch is of as many blocks as the last ones took BATCH_MS for: two passes over them (editor.mjs prepareTexts), never
 * cut in the middle. The blocks inside one unit (ownerOf: a table's cells) go in one batch (or one prepareNear) whatever
 * their number: the kit lays a table out again once the page is idle after its cells are rebuilt (DocKit.quietly), a long one
 * taking a while, which a table prepared a part at a time would have done for each part.
 */
export function startLater(nodes, prepare, { idle: whileIdle = true } = {}) {
  const count = nodes.length;
  // Where the unit block `index` sits in ends among them (going down) or begins (going up): its last block's index, its first's.
  function along(index, step) {
    const unit = ownerOf(nodes[index]);
    if (!unit) return index;
    while (index + step >= 0 && index + step < count && unit.contains(nodes[index + step])) index += step;
    return index;
  }
  const prepared = new Uint8Array(count);
  let left = count;
  let perBlock = 0.2; // ms a block takes, as the batches find it
  let busy = false;
  let moved = false;
  // The first block in the page's order whose box ends below the window's top (a hidden one has none: the next with one).
  const boxOf = (at) => {
    for (let index = at; index < Math.min(count, at + 64); index++) {
      const box = nodes[index].getBoundingClientRect();
      if (box.width > 0 || box.height > 0) return box;
    }
    return null;
  };
  function atWindow() {
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high) >> 1;
      const box = boxOf(middle);
      if (box && box.bottom < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  // Where `node` is among them: the first whose block is it, holds it or follows it.
  function indexOf(node) {
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high) >> 1;
      const block = nodes[middle];
      if (block === node || block.contains(node)) return middle;
      if (block.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  let below = atWindow(); // the next to take going down the page, and going up
  let above = below - 1;
  const onScroll = () => {
    moved = true;
  };
  addEventListener("scroll", onScroll, { passive: true });

  const position = new Map(nodes.map((node, index) => [node, index]));
  // Where an end of the selection lies when it is in the words of a block about to be rebuilt (`rebuilt`, by index): the
  // block and how many characters of its text come before it, so that it is put back there (rebuilt, a block's words are
  // new nodes: a selection in the old ones would fall to the block's edge). Null for one anywhere else.
  function pointIn(node, offset, rebuilt) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    const block = element?.closest?.("[data-ge-block]");
    const index = block ? position.get(block) : undefined;
    if (index === undefined || prepared[index] || !rebuilt(index)) return null;
    const range = document.createRange();
    range.setStart(block, 0);
    range.setEnd(node, offset);
    return { block, at: range.toString().length };
  }
  function pointAt({ block, at }) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (at <= text.length) return [text, at];
      at -= text.length;
      last = text;
    }
    return last ? [last, last.length] : [block, block.childNodes.length];
  }

  function run(indices) {
    const list = indices.filter((index) => index >= 0 && index < count && !prepared[index]).sort((a, b) => a - b);
    if (list.length === 0) return;
    const selection = getSelection();
    let ends = null;
    if (selection && selection.rangeCount > 0) {
      let taken = null;
      const rebuilt = (index) => (taken ??= new Set(list)).has(index);
      const anchor = pointIn(selection.anchorNode, selection.anchorOffset, rebuilt);
      const focus = pointIn(selection.focusNode, selection.focusOffset, rebuilt);
      if (anchor || focus) ends = { anchor, focus, was: [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset] };
    }
    for (const index of list) prepared[index] = 1;
    left -= list.length;
    busy = true;
    try {
      prepare(list);
    } finally {
      busy = false;
      rebuilt = true;
      if (ends) {
        const [anchorNode, anchorOffset] = ends.anchor ? pointAt(ends.anchor) : ends.was.slice(0, 2);
        const [focusNode, focusOffset] = ends.focus ? pointAt(ends.focus) : ends.was.slice(2);
        try {
          selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
          // Words selected where nothing could be edited (the browser's find leaves its match so) are in a text block now,
          // which has the focus as it would have had, editable then (what is typed next goes into it), where nothing has it.
          const host = preparedHost(anchorNode);
          if (host && document.activeElement === document.body) {
            host.focus({ preventScroll: true });
            selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
          }
        } catch { /* an end no longer on the page */ }
      }
      if (left === 0) finish();
    }
  }
  function finish() {
    if (later !== api) return;
    later = null;
    removeEventListener("scroll", onScroll);
  }
  // The next `wanted` that wait: two going down the page for each going up.
  function next(wanted) {
    const list = [];
    while (list.length < wanted && (below < count || above >= 0)) {
      for (let take = 0; take < 2 && below < count && list.length < wanted; below++) if (!prepared[below]) (list.push(below), take++);
      for (let take = 0; take < 1 && above >= 0 && list.length < wanted; above--) if (!prepared[above]) (list.push(above), take++);
    }
    // The rest of the tables the last ones taken are in, with them.
    if (below > 0 && below < count) for (const end = along(below - 1, 1); below <= end; below++) if (!prepared[below]) list.push(below);
    if (above >= 0 && above < count - 1) for (const end = along(above + 1, -1); above >= end; above--) if (!prepared[above]) list.push(above);
    return list;
  }
  function batch(deadline) {
    if (later !== api) return;
    if (moved) { // the reader scrolled: from where the window is now
      moved = false;
      below = atWindow();
      above = below - 1;
    }
    const room = deadline.didTimeout ? BATCH_MS / 3 : Math.min(BATCH_MS, deadline.timeRemaining());
    const list = next(Math.max(BATCH[0], Math.min(BATCH[1], Math.floor(room / perBlock))));
    const started = performance.now();
    run(list);
    if (list.length > 0) perBlock = perBlock * 0.5 + ((performance.now() - started) / list.length) * 0.5;
    if (later === api) idle(batch);
  }

  const api = {
    all() {
      if (busy) return;
      run(Array.from({ length: count }, (_, index) => index));
    },
    near(node) {
      if (busy) return;
      // The blocks around it: those from one window above the window to three below its top (where a caret moved by the
      // keys, a page at a time, or a jump goes), as their boxes say (sought by halves: the blocks stand in the page's order),
      // two thousand at most below it and a thousand above; the idle batches go on from there.
      const at = node ? indexOf(node) : atWindow();
      const height = innerHeight;
      let low = at;
      let high = Math.min(count, at + 2000);
      while (low < high) {
        const middle = (low + high) >> 1;
        const box = boxOf(middle);
        if (box && box.top > 3 * height) high = middle;
        else low = middle + 1;
      }
      let end = low > 0 ? along(low - 1, 1) + 1 : 0; // and the rest of a table it ends in
      low = Math.max(0, at - 1000);
      high = at;
      while (low < high) {
        const middle = (low + high) >> 1;
        const box = boxOf(middle);
        if (box && box.bottom < -height) low = middle + 1;
        else high = middle;
      }
      let start = low < count ? along(low, -1) : low; // and the rest of a table it begins in
      // Its own block always among them, with the one before and the one after (and the rest of a table each stands in): a node
      // out of the screens around the window (a caret a view restored put three screens below it, a selection a script placed,
      // a place shown before it is scrolled to) prepared with what it stands in, not only the blocks the window shows, which
      // left it waiting and the keys typed into it nowhere (md-p7's second review). Both ranges hold it: one range still.
      if (node && count > 0) {
        const own = Math.min(at, count - 1);
        start = Math.min(start, along(Math.max(0, own - 1), -1));
        end = Math.max(end, along(Math.min(count - 1, own + 1), 1) + 1);
      }
      const list = [];
      for (let index = start; index < end; index++) if (!prepared[index]) list.push(index);
      if (list.length === 0) return;
      below = end;
      above = start - 1;
      moved = false;
      run(list);
    },
    left: () => left,
  };
  later = api;
  if (whileIdle) idle(batch);
  return api;
}

// What the reader does reaches blocks that wait only past the guard, which has those it may reach prepared before anything
// of the editor's hears it (later.mjs is imported first): what types in the text block the caret is in, nothing (its words,
// a line, a paragraph after it: a block made on the page, which no block of the file's beside it is needed for); what moves
// the caret or joins it with a block beside (an arrow, Page Down, Home and End, Enter, Backspace and Delete, with Shift too),
// the blocks around it (prepareNear: from a window above to three below, as far as a key goes); the pointer come over a
// block, and a press, the blocks around where it is (a press rebuilt so put where it landed: pressedAnew); anything else
// (a shortcut, Tab, Esc, a press beside the text, a drag, the clipboard, a context menu, printing), every block. A selection of more than one block was made by what had them prepared (a drag, Shift with a key or
// a press, select all).
const TYPES = (event) => !event.ctrlKey && !event.metaKey && !event.altKey && (event.key?.length === 1 || event.keyCode === 229 || event.isComposing);
const MOVES = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Enter", "Backspace", "Delete"]);
// What an input does in the text block it is in alone (beforeinput's inputType), and what it does to the ones beside at most
// (a deletion, a line or a paragraph, a format): any other (a paste, a drop, undo and redo) reaches anywhere.
const TYPED = new Set(["insertText", "insertCompositionText", "insertReplacementText"]);
const BESIDE = /^(insert(Paragraph|LineBreak|OrderedList|UnorderedList|HorizontalRule)|delete(?!ByDrag|ByCut)|format)/;
const HOST = "[data-ge-block], [data-ge-new], [data-ge-part]";

// The prepared text block `node` is in (contenteditable), or null: one that waits is no host yet.
function preparedHost(node) {
  const element = node?.nodeType === 1 ? node : node?.parentElement;
  const host = element?.closest?.(HOST);
  return host && host.getAttribute("contenteditable") === "true" ? host : null;
}
// The prepared text block the selection lies in, all of it, or null.
function selectedHost() {
  const selection = getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const host = preparedHost(selection.anchorNode);
  return host && host.contains(selection.focusNode) ? host : null;
}
// A text block of the file's that waits (no contenteditable yet) `node` is in, in the page's main.
const waitingBlock = (node) => {
  const block = node?.closest?.("[data-ge-block]");
  return block && block.getAttribute("contenteditable") !== "true" && !block.hasAttribute("data-ge-lock") && Boolean(block.closest("main")) ? block : null;
};

// Where a caret goes at (x, y) of the window: [node, offset], or null.
function caretAt(x, y) {
  const position = document.caretPositionFromPoint?.(x, y);
  if (position) return [position.offsetNode, position.offset];
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? [range.startContainer, range.startOffset] : null;
}

// A press whose place the browser found before the blocks under it were rebuilt by this very press (prepared by its
// pointerdown, or by what came over them as it began: the words it landed on are new nodes now), set where it landed. Its
// default would put the caret at the start of the block it landed in (the browser goes by the node it found, which is gone)
// and send no click: instead, no default; the block focused, the caret where the pointer is, and a move with the button
// down selecting from there to where the pointer goes, as the default would have. Its click does not come (the browser's
// pressed node is gone); a press after a pointer moved over the block (pointerover: prepared before any press) is never
// one. True when it was one.
function pressedAnew(event) {
  rebuilt = false;
  const target = event.target;
  if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.detail >= 3 || !(target instanceof Element)) return false;
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  if (!hit || (target.isConnected && (hit === target || !target.contains(hit)))) return false;
  const from = caretAt(event.clientX, event.clientY);
  const host = from && preparedHost(from[0]);
  if (!host || !host.contains(hit)) return false;
  event.preventDefault();
  host.focus({ preventScroll: true });
  const selection = getSelection();
  selection.setBaseAndExtent(from[0], from[1], from[0], from[1]);
  const drag = (move) => {
    if (!(move.buttons & 1)) return done();
    const to = caretAt(move.clientX, move.clientY);
    try {
      if (to && from[0].isConnected) getSelection().setBaseAndExtent(from[0], from[1], to[0], to[1]);
    } catch { /* a point no selection can take */ }
  };
  const done = () => {
    removeEventListener("mousemove", drag, true);
    removeEventListener("mouseup", done, true);
  };
  addEventListener("mousemove", drag, true);
  addEventListener("mouseup", done, true);
  return true;
}

function guard(event) {
  // Rebuilt in this press (its pointerdown below, or what came over them as it began), even the last that waited.
  if (event.type === "mousedown" && rebuilt && pressedAnew(event)) return;
  if (event.type === "pointermove" || event.type === "mousemove") rebuilt = false; // the browser finds the place anew
  if (!later) return;
  switch (event.type) {
    case "pointerover":
    case "mouseover":
      // The pointer come over a block that waits, no button down: the blocks around it prepared now, before a press there
      // finds its place (one rebuilding the block it lands in would lose it: pressedAnew). A touch's comes as it presses.
      if (event.buttons === 0 && event.pointerType !== "touch" && waitingBlock(event.target)) later.near(event.target);
      return;
    case "keydown": {
      const host = selectedHost();
      if (host && TYPES(event)) return;
      if (host && !event.ctrlKey && !event.metaKey && !event.altKey && MOVES.has(event.key)) return later.near(getSelection().focusNode);
      break;
    }
    case "beforeinput": {
      const host = selectedHost();
      if (host && TYPED.has(event.inputType)) return;
      if (host && BESIDE.test(event.inputType)) return later.near(getSelection().focusNode);
      break;
    }
    case "compositionstart":
      if (selectedHost()) return;
      break;
    case "pointerdown":
    case "mousedown": {
      // A press in a prepared text block puts the caret there; one in a block that waits, the blocks around it prepared
      // first (the caret goes in once it is editable: the press's default comes after its listeners). A third press
      // (a line selected), a press with a key held (a selection made longer) or of another button: every block.
      const plain = event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !(event.detail >= 3);
      if (plain && preparedHost(event.target)) return;
      if (plain && waitingBlock(event.target)) {
        later.near(event.target);
        if (event.type === "mousedown") pressedAnew(event); // no pointerdown came before it
        return;
      }
      break;
    }
    case "pointermove":
    case "mousemove": {
      if (event.buttons === 0) return;
      // Pressed, within the text block the selection is in (words selected in it): nothing; out of it (a selection across
      // blocks, a block dragged, a box drawn around blocks), every block.
      const host = selectedHost();
      if (host && host.contains(event.target)) return;
      break;
    }
    default: // copy, cut, paste, a drag's start and drop, a context menu
  }
  later.all();
}

for (const type of ["keydown", "beforeinput", "compositionstart", "pointerover", "mouseover", "pointerdown", "mousedown", "pointermove", "mousemove", "copy", "cut", "paste", "dragstart", "dragenter", "drop", "contextmenu"]) {
  globalThis.addEventListener?.(type, guard, { capture: true });
}
globalThis.addEventListener?.("beforeprint", () => later?.all());
// A selection come into a text block that waits by no press nor key of the page's (the browser's find leaves its match so; a
// script's): the blocks around it prepared, before what comes next (words put in by dictation or handwriting, which no key
// goes before) finds nothing it can edit there; one running from it into another block, every block.
globalThis.document?.addEventListener("selectionchange", () => {
  if (!later) return;
  const selection = getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const element = (node) => (node?.nodeType === 1 ? node : node?.parentElement ?? null);
  const anchor = waitingBlock(element(selection.anchorNode));
  const focus = waitingBlock(element(selection.focusNode));
  if (!anchor && !focus) return;
  if (anchor && (anchor === focus || anchor.contains(selection.focusNode))) later.near(anchor);
  else later.all();
});
