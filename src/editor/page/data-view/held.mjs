import { t } from "../../../shared/i18n/index.mjs";
import { openTextPages, textLeftOf } from "../drafts.mjs";
import { storageOf } from "../storage.mjs";
import { el } from "./tree.mjs";

// A line over a data file's table (B4 of the workbench plan; docs/folders.md "Editing the raw lines"): its words and, where there is
// one, a button (no border, told by its fill). Two kinds: `info` (the table read only while its 原文 view's words wait: createHeld
// below) and `bad` (records that do not read: raw.mjs createBadLine).
//
// The table held read only (B2's handover, docs/workbench.md "One view writes at a time"): the reader changed from the 原文 view to
// the table while words typed there were kept in this browser only (the server away, the file busy past the wait: its receipt
// `stored`), or its page told no version (`version`), or a 原文 page no longer open left words (`drafts`): the workbench loads the
// table with ?hold=raw&why=<why> (src/server/folder-source.mjs heldAsked; the page's config.held). It shows the file as it is now and
// writes nothing (its controls read only, a write asked for kept on its card: writer.mjs `blocked`) till no 原文 page left words of
// the file in this browser (drafts.mjs textLeftOf, asked every 2 s and as the browser's storage changes: the 原文 view writes them as
// it opens again, its 回到原文视图写进去 here), then edits where it is, never reloaded (a card it holds is in no file). (A split window's
// table beside its raw lines is never held: it follows them, ../split-follow.mjs.)

/** A line over the table: `tone` "info" or "bad", `words`, `action` { label, run } or null. Returns its element. */
export function noteLine({ tone = "info", words, action = null }) {
  const node = el("div", `dv-line dv-line-${tone}`);
  node.setAttribute("role", "note");
  node.append(el("span", "dv-line-words", words));
  if (action) {
    const button = el("button", "dv-line-act", action.label);
    button.type = "button";
    button.addEventListener("click", () => action.run());
    node.append(button);
  }
  return node;
}

/** Why the table is held read only (heldAsked's `why`), in the reader's words. */
export function heldSaid(why) {
  if (why === "stored") return t("原文视图还有改动没写进文件，留在这台电脑上。这里先只读，显示的是文件现在的样子；回到原文视图会把它们写进去，写进去以后这里就能编辑。");
  if (why === "drafts") return t("原文视图留下了没写进文件的字。为免两边的改动一起写进文件，这里先只读；回到原文视图把它们写进去，或者在那里丢掉，这里就能编辑。");
  return t("刚才的视图没说清文件是哪个版本，这里先只读，显示的是文件现在的样子。");
}

/**
 * The table held read only by `held` ({ from, why }: the page's config.held) for document `slug`: its line put by `place(node)`,
 * its button 回到原文视图写进去 calling `face()` (in the workbench's frame alone: `framed`); `onRelease()` once it edits. Asked nothing
 * till `start()` (the page drawn and its session connected). Returns { now() (held still), words(), start() }.
 */
export function createHeld({ held, slug, place, face, onRelease = () => {}, framed = globalThis.window?.parent !== globalThis.window, storage = storageOf(() => localStorage), locks = globalThis.navigator?.locks, every = 2000 }) {
  const why = held?.why ?? "version";
  const words = heldSaid(why);
  const node = noteLine({ tone: "info", words, action: framed ? { label: t("回到原文视图写进去"), run: () => face() } : null });
  node.dataset.dvHeld = why;
  place(node);
  let on = true;
  let started = false;
  let timer = 0;
  let asked = 0;
  async function check() {
    if (!on) return;
    const mine = ++asked;
    const pages = await openTextPages(locks).catch(() => null);
    if (!on || mine !== asked) return;
    if (!textLeftOf(storage, slug, pages).any) return release();
    clearTimeout(timer);
    timer = setTimeout(() => void check(), every);
  }
  const heard = (event) => {
    if (event.key === null || String(event.key).includes(slug)) void check();
  };
  function release() {
    on = false;
    clearTimeout(timer);
    removeEventListener("storage", heard);
    node.remove();
    try {
      onRelease();
    } catch (error) {
      console.error(error);
    }
  }
  return {
    now: () => on,
    words: () => words,
    start() {
      if (started || !on) return;
      started = true;
      addEventListener("storage", heard);
      void check();
    },
  };
}
