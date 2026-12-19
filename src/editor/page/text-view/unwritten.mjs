import { workspaceStoragePrefix } from "../../../shared/workspace-address.mjs";
import { draftsOf, openEditorTabs, pendingPrefix } from "../drafts.mjs";
import { storageOf } from "../storage.mjs";

// What the source view says of the reader's words its file does not have yet (A5's review, 2026-12-15; docs/folders.md "Source
// view"): words typed in the document view of the same file and kept in this browser only, an editor tab's crash buffer
// (../drafts.mjs `pendingPrefix`: the server away, the file busy, a conflict's card) left by a tab that is no longer open (the
// document view the reader just left, or one closed before). The source page shows the file's bytes, which do not have them, and
// nothing writes them while it shows: the document view does as it opens again (its recover sends the buffer, what the file
// refuses listed there; a read-only document page lists them on its card). So the page says so on a line over its text for as long
// as they are there, however it was reached (the top bar's switch, the address, a reload), and the workbench reads it from the
// session (`unwritten`: 复制全部, 保存一份副本… say what they copied is the file as it is). An open tab's buffer is its own to send
// (another window's document view still saving): the source page hears the write on its stream and reads the file again.
// tests/unit/source-view.mjs.

/**
 * Whether `storage` (the editor's, scoped to the page's folder: storage.mjs storageOf with workspaceStoragePrefix) holds a crash
 * buffer of document `slug` that no open editor tab owns (`open`: the tabs' ids, openEditorTabs's).
 */
export const unwrittenIn = (storage, slug, open = new Set()) => draftsOf(storage, slug, { editorTabs: open }).editor.some((entry) => !entry.open);

/**
 * Watches document `slug`'s words left in this browser: `onChange(unwritten)` with the first answer and each time it changes.
 * Asked again as the storage changes (`storage` events on `target` for a key of the editor's buffers of it, or the storage cleared)
 * and, while an editor tab of it is open, every `every` ms (a tab going away tells nothing: the document view the reader just left
 * goes a moment after the source page opened, its buffer as it was). `tabs(slug)`: the open tabs' ids (openEditorTabs). Returns
 * { now() (the last answer), check() (ask now), stop() }.
 */
export function watchUnwritten({ slug, onChange, storage = storageOf(() => localStorage, { prefix: workspaceStoragePrefix() }), prefix = workspaceStoragePrefix(), tabs = (doc) => openEditorTabs(doc), every = 2000, target = globalThis }) {
  let now = null;
  let asked = 0;
  let timer = null;
  let stopped = false;
  const buffers = `${prefix}${pendingPrefix(slug)}`;
  async function check() {
    const mine = ++asked;
    const open = await tabs(slug).catch(() => new Set());
    if (stopped || mine !== asked) return;
    const next = unwrittenIn(storage, slug, open);
    if (next !== now) {
      now = next;
      onChange(next);
    }
    clearTimeout(timer);
    timer = open.size > 0 ? setTimeout(() => void check(), every) : null;
  }
  const heard = (event) => {
    if (event.key === null || String(event.key).startsWith(buffers)) void check();
  };
  target.addEventListener?.("storage", heard);
  void check();
  return {
    now: () => Boolean(now),
    check,
    stop() {
      stopped = true;
      clearTimeout(timer);
      target.removeEventListener?.("storage", heard);
    },
  };
}
