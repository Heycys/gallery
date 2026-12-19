import { draftsGate, gateMark, handOf } from "../../../shared/handover.mjs";
import { documentKey, workspaceStoragePrefix } from "../../../shared/workspace-address.mjs";
import { draftsOf, openEditorTabs, openTableViews, pendingPrefix, tableChannel } from "../drafts.mjs";
import { storageOf } from "../storage.mjs";

// Whether the source view may write its file (B2: shared/handover.mjs draftsGate "source"; docs/workbench.md "One view
// writes at a time"). The source view of A5 edits nothing; B3 edits a Markdown's source, B4 a CSV's or JSONL's raw lines, and they take this
// answer as theirs: read while the window that showed it handed it "read" (the iframe's `data-hand`: the document view's words kept
// in this browser only as the reader changed views), while an editor tab of the file is open (here: the document view the reader
// just left, a moment longer; or in another window) and while an editor tab no longer open left words of it (its crash buffer:
// the document view writes them as it opens again). The page's root says it (`data-edit-gate`: "edit", or "read:<why>"); asked
// again as the editor's storage changes and every `every` ms (a tab going away tells nothing, as ./unwritten.mjs has it, nor does
// one opening in another window; a tab busy loading may miss one asking, the next asks again). tests/unit/doc-sessions.mjs.
// A CSV's or JSONL's raw lines (view "raw", the split view's SV6): read while a table of the file is open (draftsGate "raw",
// `table-open`: the table answers on a channel of its own, ../data-view/table-here.mjs), here or in another window; a table that opens
// or goes says so on that channel, and the gate asks again at once. The source view likewise hears an editor tab of the file say it
// opened, went, or began or stopped following (the editor's channel: editor.mjs; split-live), and asks again at once.
// A hand lent by the workbench (`lend`, the session's split-role; split-live, docs/workbench.md "Split view, the writer follows the
// focus"): the file's other view beside this one in a split window writes it, the focus there, so this page follows ("read", why
// "split": read at once, held till the workbench says otherwise, whatever is open: the editor tab beside, following when this page
// writes, says so on its channel and is not counted); or this page is to write ("edit", why "split": edit at once, before any asking,
// the editor tab or the table beside following by then; asked again soon after, so an editor tab or a table of the file in another
// window still holds it). Lent nothing (null): the lent hand dropped, the gate asked again.

/** The hand the workbench gave this page as it changed views (the iframe's data-hand, handOf's), or null. */
export function handGiven(win = globalThis.window) {
  try {
    return handOf(win?.frameElement?.getAttribute("data-hand") ?? null);
  } catch {
    return null;
  }
}

/**
 * Watches the source view's gate of document `slug` (`hand`: handGiven's; `view` "source", or "raw" for a CSV's or JSONL's raw lines):
 * `onChange(gate)` with the first answer and each time it changes, the root marked. `tables(slug)`: the open tables' ids
 * (openTableViews); `listen(slug, heard)`: `heard()` as a table says it opened or went (its channel; returns how to stop);
 * `listenEditors(slug, heard)` the same of the editor's tabs, for the source view. Returns { now() (the last gate, null before the
 * first), check(), soon() (asked again every 300 ms a few times), lend(hand) (the workbench's split-role: above; answered at once),
 * stop() }.
 */
export function watchGate({ slug, view = "source", hand = null, onChange = () => {}, storage = storageOf(() => localStorage, { prefix: workspaceStoragePrefix() }), prefix = workspaceStoragePrefix(), tabs = (doc) => openEditorTabs(doc, 300), tables = (doc) => openTableViews(doc, 300), listen = listenTables, listenEditors = listenEditorTabs, every = 2000, target = globalThis, root = globalThis.document?.documentElement ?? null }) {
  const raw = view === "raw";
  let now = null;
  let asked = 0;
  let timer = null;
  let stopped = false;
  let lent = null; // { grant: "read", why: "split" } the workbench lent (this page follows), or null
  const buffers = `${prefix}${pendingPrefix(slug)}`;
  function show(gate) {
    const mark = gateMark(gate);
    if (root) root.dataset.editGate = mark;
    if (!now || gateMark(now) !== mark) {
      now = gate;
      onChange(gate);
    }
  }
  async function check() {
    const mine = ++asked;
    const open = await (raw ? tables : tabs)(slug).catch(() => new Set());
    if (stopped || mine !== asked) return;
    const given = lent ?? hand;
    // An editor tab that follows (split-follow.mjs: beside this page in a split window, writing nothing while this one writes) is open,
    // its crash buffer its own (it handed in what waited before it followed), but holds nothing here.
    const follows = open.follows ?? new Set();
    const drafts = raw ? null : draftsOf(storage, slug, { editorTabs: open });
    if (drafts) drafts.editor = drafts.editor.filter((entry) => !follows.has(entry.tab));
    show(raw ? draftsGate("raw", { tableOpen: open.size }, given) : draftsGate("source", { ...drafts, editorOpen: open.size - follows.size }, given));
    clearTimeout(timer);
    timer = setTimeout(() => void check(), every);
  }
  const heard = (event) => {
    if (event.key === null || String(event.key).startsWith(buffers)) void check();
  };
  target.addEventListener?.("storage", heard);
  const unlisten = raw ? listen(slug, () => void check()) : listenEditors(slug, () => void check());
  let soonRound = 0;
  async function soon(times = 10, gap = 300) {
    const round = ++soonRound;
    for (let at = 0; at < times && !stopped && round === soonRound; at++) {
      await check();
      await new Promise((resolve) => setTimeout(resolve, gap));
    }
  }
  void check();
  return {
    now: () => now,
    check,
    soon,
    lend(given) {
      const fit = handOf(given);
      lent = fit?.grant === "read" ? fit : null;
      // Lent read: read at once. Lent edit (the other view beside follows now): edit at once, the hand the page opened with spent (the
      // workbench's word is newer); asked again at once after either, an answer on its way being of before.
      if (fit?.grant === "edit") hand = null;
      if (fit && !stopped) {
        asked += 1;
        show(lent ? draftsGate(raw ? "raw" : "source", {}, lent) : { grant: "edit", why: null });
      }
      return soon(fit?.grant === "edit" ? 3 : 10);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      target.removeEventListener?.("storage", heard);
      unlisten();
    },
  };
}

/** `heard()` each time a table of document `slug` says it opened, started editing or went (../data-view/table-here.mjs); returns how to stop. */
export function listenTables(slug, heard) {
  let channel = null;
  try {
    channel = new BroadcastChannel(tableChannel(slug));
  } catch {
    return () => {};
  }
  channel.addEventListener("message", (event) => {
    if ((event.data?.type === "here" && event.data.fresh) || event.data?.type === "gone") heard();
  });
  return () => channel.close();
}

/**
 * `heard()` each time an editor tab of document `slug` says it opened or went (editor.mjs: on its channel, `gallery-edit:<doc>`, a
 * "here" with `fresh`, a "gone"; answers to someone's "who" are not heard); returns how to stop. Nothing is posted.
 */
export function listenEditorTabs(slug, heard) {
  let channel = null;
  try {
    channel = new BroadcastChannel(`gallery-edit:${documentKey(slug)}`);
  } catch {
    return () => {};
  }
  channel.addEventListener("message", (event) => {
    if ((event.data?.type === "here" && event.data.fresh) || event.data?.type === "gone") heard();
  });
  return () => channel.close();
}
