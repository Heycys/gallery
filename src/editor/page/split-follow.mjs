import { Z } from "../../shared/layers.mjs";

// A file's two views side by side in a split window (the split view's split-live, the user's 2026-12-16: 两边都可以实时编辑同步……
// 去掉这样的提示，无感切换; docs/workbench.md "Split view, the writer follows the focus"): both pages live, one of them writes the file at a
// time, the one in the focus pane; the other follows (`follow`): it writes nothing of its own and shows the file as each write of the
// other leaves it. The workbench says which (the session's `split-role`, the iframe's `data-split-role` for a page loading in a pane that
// follows) and moves the right as the focus moves: the pane the reader presses, focuses or types in takes it (state/splitHand.ts), the
// other one handing in what waits first. Nothing on the page says it follows (no line, no 只读): it is the pane the reader is not in.
//
// What the reader does in a page that follows before the right came (a press and the first keys at once, an input method's composition
// begun, the other pane's words still on their way to the file) is never lost: the page asks for the right (`ask`: the session's
// edit-here) at the first press, key or focus, and from the press's end (or the key) what is typed goes to a field of its own over the
// caret (`[data-split-typed]`, transparent: an input method composes there, its candidates by the caret), put in at the caret once the
// page writes and shows the file as the other pane left it (`put`), a composition ended first. A press again meanwhile (the field is
// unseen: the reader presses where they want to type) puts the keys at the new caret, the words before it at the old one. Refused (the
// other pane kept the right: a card, words kept nowhere), or the right not come within CLAIM_FOR: what was typed is said (`say`, with
// 下载成文件), and what is typed after it too, the same notice said again with all of it, until the keyboard leaves the page; the right
// coming after all (a press again), it is all put in. The page shown anew meanwhile (the other pane's write changed its blocks): the
// old page takes the keys on (the workbench leaves it usable: going()), nothing of its own acting on them, and hands what was typed to
// the next page as it goes (carryTyped).
//
// Any page shown anew goes so, following or not, in a workbench or alone in its tab (docs/editor.md "Typed as the page is shown
// again"): the reader pauses, the page asks to be shown again, and they type on that very moment. The page writes nothing more by then;
// its field takes the keys from the moment it goes, and the next page puts them in where the caret was.

/**
 * Where place `at` of a text stands once `changes` of that text are made ({ from, to, insert }, in order and apart: the other pane's
 * last write as the page took it in, text-view/line-edits.mjs), after what they put in at it: the other pane's words were typed before
 * the reader pressed here, so what the reader types goes after them (a caret at the end of 第二段。 as the source added 甲 there types
 * after 甲; CodeMirror's own mapping, and the editor's search by the words around the caret, kept it before). A place in what a change
 * replaced goes to the end of what it put in.
 */
export function placeAfter(changes, at) {
  let moved = 0;
  for (const { from, to, insert } of changes) {
    if (at < from) break;
    if (at <= to) return from + moved + insert.length;
    moved += insert.length - (to - from);
  }
  return at + moved;
}

/** The role the workbench gave the page as it loaded it (the iframe's data-split-role): "follow", or null (it writes as ever). */
export function roleGiven(win = globalThis.window) {
  try {
    return win?.frameElement?.getAttribute("data-split-role") === "follow" ? "follow" : null;
  } catch {
    return null;
  }
}

/** Whether keydown `event` types something (see createFollow's keys). */
export function typesKey(event) {
  if (event.isComposing || event.keyCode === 229) return true;
  const mod = event.ctrlKey || event.metaKey;
  if (mod || event.altKey) return mod && !event.altKey && String(event.key).toLowerCase() === "v";
  return String(event.key).length === 1 || event.key === "Enter" || event.key === "Backspace" || event.key === "Delete" || event.key === "Process";
}

/**
 * How long words typed while the right is asked for wait for it before they are said not written: the slowest handover's parts
 * together (the other pane's hand-in, the workbench's CLOSE_WITHIN, 5 s; the news of that write, 1 s; its pull, 3 s) and a second more.
 */
export const CLAIM_FOR = 10000;

// A caret kept as words that can go to another page (its box and its element the page's own).
const plain = (kept) => (kept && typeof kept === "object" ? { ...kept, rect: null, host: null } : null);
// The words of stretches typed, as said and downloaded: one line each.
const wordsOf = (list) => list.map((one) => one.text).filter(Boolean).join("\n");

/**
 * The page's part in following (see above). `following`: its first role. `ask()`: the right asked for (once a claim). `keep()`: where
 * the caret is now, the page's own (its `rect` the caret's box in the window, or none), taken as the field takes the keys;
 * `put(text, kept, back, { focused })`: one stretch of words typed meanwhile put in at the caret `kept` (`back` characters deleted
 * before it first), the page writing again (`focused`: the keys were still in the field, so the caret goes back there, nothing typed
 * or not). Stretches: a press again while the right is on its way (the field unseen, the reader pressing where they want to type)
 * ends the one in the field and the keys go on at the new caret; words an earlier page of the view carried (`adopt`) come first; each
 * put in in turn. `say(text)`: words typed that the right never came for (all of them; said again, the same notice, as more are
 * typed: the field takes the keys on until the keyboard leaves the page, and puts them in if the right comes after all, `unsay()`
 * then). `mark(role)`: the root marked. `field`: whether the keys go to a field of its own meanwhile (false: a table's page, whose
 * own field holds them, its writes waiting: data-view/index.mjs); `gaveUp()`: the right never came (refused, or not within
 * CLAIM_FOR). Returns { following(), claiming(), follow(), write() (resolves once what was typed is put in), refused(), adopt(list),
 * going(), typed(), stop() }.
 */
export function createFollow({ following = false, ask = () => {}, keep = () => null, put = async () => {}, say = () => {}, unsay = () => {}, mark = () => {}, gaveUp = () => {}, field = true, win = globalThis.window, now = Date.now }) {
  const doc = win.document;
  let on = Boolean(following);
  let claiming = false;
  let asked = false;
  let down = false; // a press held in the page
  let box = null; // the field the keys go to while the right is asked for
  let composing = false;
  let kept = null;
  let back = 0;
  let parts = []; // stretches typed before the one in the field: { text, kept, back }
  let refusedNow = false; // the right never came: the field takes the keys on, each said, until the keyboard leaves the page
  let said = ""; // the words said last (refused)
  let leaving = false; // the page goes (shown anew: going()): nothing of its own acts on a press or a key, the field takes the keys
  let claimedAt = 0;
  let timer = 0;
  mark(on ? "follow" : "write");

  // Whether what the reader types here is the field's: the page follows, or goes (following or not).
  const taking = () => on || leaving;
  const current = () => (box && (box.value || back) ? [{ text: box.value, kept, back }] : []);
  const stretches = () => [...parts, ...current()];
  // All the words typed, said (again, once more is typed after the right never came).
  function sayAll() {
    const text = wordsOf(stretches());
    if (!text || text === said) return;
    said = text;
    try {
      say(text);
    } catch (error) {
      console.error(error);
    }
  }

  // `quiet`: the right not asked for (words carried in: the workbench tells the page to write them, the pane the reader is in now
  // keeping the focus; asked for, the page's pane would take it), only waited for, CLAIM_FOR.
  function claim(quiet = false) {
    if (!on) return;
    refusedNow = false;
    if (!claiming) {
      claiming = true;
      claimedAt = now();
      clearTimeout(timer);
      timer = setTimeout(() => (claiming && on && !leaving ? refused() : null), CLAIM_FOR);
    }
    if (!asked && !quiet) {
      asked = true;
      try {
        ask();
      } catch (error) {
        console.error(error);
      }
    }
  }
  function focusBox() {
    // (A frame not focused: the keyboard brought into it first, or a field already its document's focus would take nothing.)
    try {
      if (doc.hasFocus && !doc.hasFocus()) win.focus?.();
    } catch {}
    box.focus({ preventScroll: true });
  }
  function placeBox(rect) {
    const left = rect ? Math.max(0, Math.round(rect.left)) : 0;
    const top = rect ? Math.max(0, Math.round(rect.top)) : 0;
    const high = rect ? Math.max(14, Math.round(rect.height)) : 20;
    // Transparent, over the caret (an input method's candidates beside it), taking no press; its own words never seen (its z-index the
    // overlay layers': nothing of it is drawn, only where it stands matters).
    box.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:2px;height:${high}px;font-size:${Math.round(high * 0.8)}px;line-height:${high}px;padding:0;margin:0;border:0;outline:0;opacity:0;resize:none;overflow:hidden;background:transparent;color:transparent;caret-color:transparent;pointer-events:none;z-index:${Z.layer};white-space:pre`;
  }
  // The keys from now on in a field of its own over the caret (see above). The field there already, the keyboard not in it (a press
  // again, another key): the stretch in it ends where it was, the keys go on at the caret now.
  function engage() {
    if (!field || !(leaving || (on && (claiming || refusedNow)))) return;
    if (box) {
      if (doc.activeElement === box) return;
      if (composing) return void focusBox();
      if (box.value || back) parts.push({ text: box.value, kept, back });
      box.value = "";
      back = 0;
      kept = keep();
      placeBox(kept?.rect ?? null);
      focusBox();
      return;
    }
    kept = keep();
    box = doc.createElement("textarea");
    box.setAttribute("data-split-typed", "");
    box.setAttribute("aria-hidden", "true");
    box.setAttribute("autocomplete", "off");
    box.setAttribute("spellcheck", "false");
    box.tabIndex = -1;
    placeBox(kept?.rect ?? null);
    box.addEventListener("compositionstart", () => { composing = true; });
    box.addEventListener("compositionend", () => {
      composing = false;
      settledWaits.splice(0).forEach((resolve) => resolve());
      if (refusedNow) sayAll();
    });
    box.addEventListener("input", (event) => {
      if (refusedNow && !composing && !event.isComposing) sayAll();
    });
    box.addEventListener("keydown", (event) => {
      // Backspace with nothing typed here yet: what stood before the caret, taken once the page writes.
      if (event.key === "Backspace" && !event.isComposing && box.value === "") {
        event.preventDefault();
        back += 1;
      }
    });
    doc.body?.append(box);
    focusBox();
  }
  const settledWaits = [];
  const ended = () => (composing ? new Promise((resolve) => {
    settledWaits.push(resolve);
    setTimeout(resolve, 5000);
  }) : Promise.resolve());

  // The page going (going()): what it shows is the file's no longer, so nothing of its own acts on a press, a click or a key (a box
  // checked, a link followed, a block dragged: lost with the page); a press still puts the caret (where the keys go on), a key that
  // types goes to the field.
  const hush = (event) => {
    if (!leaving || event.target === box) return;
    event.stopPropagation();
    if (event.type === "click" || event.type === "auxclick" || event.type === "dblclick" || event.type === "contextmenu" || event.type === "dragstart" || event.type === "drop") event.preventDefault();
  };
  const onDown = (event) => {
    if (!taking() || !event.isTrusted || event.target === box) return;
    down = true;
    claim();
    hush(event);
  };
  const onUp = () => {
    if (!down) return;
    down = false;
    engage();
  };
  const onKey = (event) => {
    if (!taking() || !event.isTrusted || event.target === box) return;
    claim();
    // A key that types (a character, Enter, Backspace, Delete, an input method's, a paste): the field takes it, the page's own keys
    // never seeing it (an Enter of the editor's would split the block it was pressed in). One that types nothing (a modifier alone,
    // Escape, the arrows, an F-key, a copy) asks for the right and leaves the caret and the selection where they are.
    if (!down && typesKey(event)) {
      engage();
      if (box && doc.activeElement === box) {
        event.stopPropagation();
        return;
      }
    }
    if (leaving) {
      event.stopPropagation();
      if (event.ctrlKey || event.metaKey || event.altKey || typesKey(event)) event.preventDefault();
    }
  };
  // The keyboard brought here without a press (the workbench's Ctrl/⌘+1, 2 or a tab clicked: its keysTo), not a focus of the page's own.
  const onFocus = (event) => {
    if (!taking() || event.target === box || down || !doc.hasFocus()) return;
    claim();
    engage();
  };
  // The keyboard gone from the page (the other pane pressed) while what is typed is said, never written: no more taken (the notice
  // keeps the words, to download).
  const onBlur = () => {
    if (refusedNow) reset();
  };
  win.addEventListener("pointerdown", onDown, true);
  win.addEventListener("pointerup", onUp, true);
  win.addEventListener("pointercancel", onUp, true);
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("focusin", onFocus, true);
  win.addEventListener("blur", onBlur);
  const HUSHED = ["mousedown", "mouseup", "click", "auxclick", "dblclick", "contextmenu", "dragstart", "drop", "paste", "cut"];
  for (const type of HUSHED) win.addEventListener(type, hush, true);

  function reset() {
    clearTimeout(timer);
    claiming = false;
    asked = false;
    kept = null;
    back = 0;
    composing = false;
    parts = [];
    refusedNow = false;
    said = "";
    box?.remove();
    box = null;
  }
  function refused() {
    clearTimeout(timer);
    claiming = false;
    asked = false;
    try {
      gaveUp();
    } catch (error) {
      console.error(error);
    }
    if (!field || (!box && !parts.length)) return void reset();
    refusedNow = true;
    sayAll();
  }
  async function putAll(list, focused) {
    for (let at = 0; at < list.length; at++) {
      const one = list[at];
      const last = at === list.length - 1;
      if (!one.text && !one.back && !(last && focused)) continue;
      try {
        await put(one.text ?? "", one.kept ?? null, one.back ?? 0, { focused: last && focused });
      } catch (error) {
        console.error(error);
      }
    }
  }

  return {
    following: () => on,
    claiming: () => claiming,
    claimedAt: () => (claiming ? claimedAt : 0),
    /**
     * Told to follow: from now on it writes nothing (a claim of its own going on, words of an earlier page waiting: refused, said). A page
     * going refuses nothing: what was typed in it goes to the next page, which is told to write in turn (the workbench's swap waits).
     */
    follow() {
      if (on && !leaving && (claiming || (parts.length && !refusedNow))) refused();
      on = true;
      mark("follow");
    },
    /** Told to write: what was typed meanwhile (a composition ended first) put in, stretch by stretch, each at its caret. */
    async write() {
      on = false;
      leaving = false;
      mark("write");
      clearTimeout(timer);
      if (!box && !parts.length) {
        reset();
        return { typed: "" };
      }
      await ended();
      const list = [...parts, ...(box ? [{ text: box.value, kept, back }] : [])];
      // the keys still here (the field the page's focus, the page the window's): the caret given back where it was, typed or not
      const focused = Boolean(box) && doc.activeElement === box && (typeof doc.hasFocus !== "function" || doc.hasFocus());
      const wasSaid = said;
      reset();
      await putAll(list, focused);
      if (wasSaid) {
        try {
          unsay();
        } catch (error) {
          console.error(error);
        }
      }
      return { typed: list.map((one) => one.text).join("") };
    },
    refused,
    /**
     * Words an earlier page of the view carried (takeCarried's list): put in now where the page writes, else kept first of what it
     * puts in once it does, the right waited for (a quiet claim: the workbench tells it to write them; said with the rest where it
     * never comes within CLAIM_FOR, never kept unseen).
     */
    async adopt(list) {
      const more = (Array.isArray(list) ? list : [list]).filter((one) => one && (one.text || one.back));
      if (!more.length) return;
      if (!on) return void (await putAll(more, false));
      parts = [...more, ...parts];
      if (refusedNow) return void sayAll();
      claim(true);
    },
    /**
     * The page goes (shown anew): nothing of its own acts on what the reader does from now on, the keys taken still (typed()). Where the
     * keyboard is in its text, by the field from now on, not from the next key: an input method, a panel of the system's or dictation puts
     * words in with no key a page hears.
     */
    going() {
      leaving = true;
      if (doc.activeElement?.closest?.("[contenteditable='true']") && (typeof doc.hasFocus !== "function" || doc.hasFocus())) engage();
    },
    /** Whether an input method composes in the field now (a page going is not taken away in the middle of a word: ReportView swapWhenLeft). */
    composing: () => composing,
    /** What was typed while the right is asked for, stretch by stretch (a page going away meanwhile hands it to the next: carried), or null. */
    typed: () => {
      const list = stretches();
      return list.length ? list.map((one) => ({ text: one.text, kept: plain(one.kept), back: one.back })) : null;
    },
    stop() {
      reset();
      win.removeEventListener("pointerdown", onDown, true);
      win.removeEventListener("pointerup", onUp, true);
      win.removeEventListener("pointercancel", onUp, true);
      win.removeEventListener("keydown", onKey, true);
      win.removeEventListener("focusin", onFocus, true);
      win.removeEventListener("blur", onBlur);
      for (const type of HUSHED) win.removeEventListener(type, hush, true);
    },
  };
}

// Words typed in a page that followed and went away before it wrote (an editor loading itself again to show the other pane's write,
// the reader pressing and typing in it meanwhile): kept in this tab for the next page of the same view (sessionStorage, by its view's
// key; written as the page goes, its pagehide), which puts them in where each caret was. The next page takes them as it starts, as
// it is told to write, and as they are written (the storage event: it often starts before the page it replaces goes).
const CARRY = (key) => `gallery-split-typed:${key}`;
export const carryKeyOf = CARRY;
/** Carry `typed` (createFollow's typed(): a list of stretches, or one) for view `key`; nothing typed, nothing carried. */
export function carryTyped(key, typed, store = globalThis.sessionStorage) {
  try {
    const list = (Array.isArray(typed) ? typed : [typed]).filter((one) => one && (one.text || one.back)).map((one) => ({ text: one.text ?? "", kept: plain(one.kept), back: one.back ?? 0 }));
    if (list.length) store.setItem(CARRY(key), JSON.stringify({ parts: list, at: Date.now() }));
  } catch {}
}
/**
 * The words carried for view `key`, a list of stretches (taken once), or null. Past 30 s none are put in unasked (the page did not come
 * back as it went: the server away, the reader gone to another document meanwhile): `late(list)` has them, to say them.
 */
export function takeCarried(key, store = globalThis.sessionStorage, late = () => {}) {
  try {
    const raw = store.getItem(CARRY(key));
    if (raw === null) return null;
    store.removeItem(CARRY(key));
    const value = JSON.parse(raw);
    if (!value) return null;
    const list = Array.isArray(value.parts) ? value.parts : [value];
    const kept = list.filter((one) => one && typeof one.text === "string" && (one.text || one.back));
    if (kept.length && Date.now() - Number(value.at) >= 30000) return void late(kept) ?? null;
    return kept.length ? kept : null;
  } catch {
    return null;
  }
}
