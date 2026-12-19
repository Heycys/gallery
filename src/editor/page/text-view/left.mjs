import { workspaceStoragePrefix } from "../../../shared/workspace-address.mjs";
import { dropLeft, leftOf, openEditorTabs } from "../folder-left.mjs";
import { storageOf } from "../storage.mjs";

// The reader's words of a Markdown file this browser holds that its file does not (A6 of the workbench plan; docs/folders.md "A file
// shown as its text"), on the page that shows the file as its raw text (a page where no editor runs, so none sends them): the crash
// buffers of the document's editor tabs that are no longer open and what its pages could not put back (../folder-left.mjs leftOf),
// read as the page opens, as another tab changes the storage of the document, and every `every` ms while an editor tab of it is open
// (no lock tells when one closes). The page puts them on its kept card (./cards.mjs: read only, no 找回: 丢掉, 复制全文, 下载成文件),
// its note saying the editor puts them back once the file edits here again (the file shrunk below 2 MB, converted, fixed). Never
// sent, never changed: 丢掉 takes away the keys read, each only while it holds what it held then.

/**
 * Watches document `slug`'s words left in this browser: `onChange(item)` with the first answer and each time it changes, `item`
 * { key: "left", entry: { at, text } } for the kept card, or null. `tabs(slug)`: the open tabs' ids (openEditorTabs). Returns
 * { item() (the last answer), drop() (the words read taken away; asks again), check() (ask now), stop() }.
 */
export function watchLeft({ slug, onChange, storage = storageOf(() => localStorage, { prefix: workspaceStoragePrefix() }), prefix = workspaceStoragePrefix(), tabs = (doc) => openEditorTabs(doc), every = 3000, target = globalThis }) {
  let shown = null; // leftOf's answer the card shows
  let said = "";
  let current = null;
  let asked = 0;
  let timer = null;
  let stopped = false;
  const keys = `${prefix}gallery-edit:${slug}:`;
  async function check() {
    const mine = ++asked;
    const open = await tabs(slug).catch(() => new Set());
    if (stopped || mine !== asked) return;
    shown = leftOf(storage, slug, open);
    const next = shown ? JSON.stringify([shown.at, shown.text]) : "";
    if (next !== said) {
      said = next;
      current = shown ? { key: "left", entry: { at: shown.at || Date.now(), text: shown.text } } : null;
      onChange(current);
    }
    clearTimeout(timer);
    timer = !stopped && open.size > 0 ? setTimeout(() => void check(), every) : null;
  }
  const heard = (event) => {
    if (event.key === null || String(event.key).startsWith(keys)) void check();
  };
  target.addEventListener?.("storage", heard);
  void check();
  return {
    item: () => current,
    drop() {
      if (shown) dropLeft(storage, shown.held);
      return check();
    },
    check,
    stop() {
      stopped = true;
      clearTimeout(timer);
      target.removeEventListener?.("storage", heard);
    },
  };
}
