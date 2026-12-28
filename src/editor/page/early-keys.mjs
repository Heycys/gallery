import { carryKeyOf } from "./split-follow.mjs";

// The keys a reader types in a page alone in its tab that loads itself again, before its editor has started (docs/editor.md "Typed as
// the page is shown again"). In a workbench the page before it takes them until this one stands in its place, editing
// (split-follow.mjs going). A page alone has no other: the browser puts the new document there as soon as it answers, 0.1 to 0.5 s
// before its blocks can be edited (longer for a long one), and what was typed then landed on the body and was gone with nothing said.
//
// So the first script of such a page, where the page before kept the caret's place (kept-view.mjs keepView: it asked to be shown
// again; never a page opened, or loaded anew by the reader, which has no caret), hears the keys, and has a field of its own under
// the keyboard at once, before the page has a body, for an input method and what comes with no key (the system's emoji panel). The
// editor takes the words as it starts (typedEarly) and puts them in once its blocks are editable: at the caret put back, or, those
// typed after a press meanwhile, where that press put it. A page that goes before that (it found words of another page to send, and
// loads itself again) carries them to the next as the page before it did (split-follow.mjs carryTyped).
//
// The field takes its own selection with it as it goes: Chrome would leave that one in the words before the field, the page's last, and
// the editor took it for the reader's press there (early-start.mjs pressedEarly): what they typed on went to the document's end.

/** The script of the head; `view`: where the page before keeps the caret's place (session.mjs viewKey), `carry`: the view's key of split-follow.mjs. */
export const earlyKeysScript = (view, carry) => `(() => {
    if (window.parent !== window) return;
    const names = ${JSON.stringify([view, carryKeyOf(carry)]).replace(/</g, "\\u003c")};
    try { const kept = JSON.parse(sessionStorage.getItem(names[0]) ?? "null"); if (typeof kept?.offset !== "number" && !kept?.caret) return; } catch { return; }
    let list = [{ text: "", back: 0 }], box = null, composing = false, ended = null;
    const key = (event) => {
      if (!event.isTrusted) return;
      if (event.target === box) { if (event.key === "Backspace" && !event.isComposing && !box.value) list[0].back++; return; }
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const last = read()[list.length - 1];
      if ([...event.key].length === 1) last.text += event.key;
      else if (event.key === "Enter") last.text += "\\n";
      else if (event.key === "Backspace") { if (last.text) last.text = [...last.text].slice(0, -1).join(""); else last.back++; }
      else return;
      box.value = list[0].text;
      event.preventDefault();
    };
    const down = (event) => { if (event.isTrusted) list.push({ text: "", back: 0, pressed: true }); };
    const focus = () => { if (list.length === 1 && document.activeElement !== box) box.focus({ preventScroll: true }); };
    const field = () => {
      box = document.createElement("textarea");
      box.setAttribute("data-split-typed", "");
      box.setAttribute("aria-hidden", "true");
      box.setAttribute("autocomplete", "off");
      box.setAttribute("spellcheck", "false");
      box.tabIndex = -1;
      box.style.cssText = "position:fixed;left:0;top:0;width:2px;height:20px;padding:0;margin:0;border:0;outline:0;opacity:0;resize:none;overflow:hidden;pointer-events:none;white-space:pre";
      box.addEventListener("compositionstart", () => { composing = true; });
      box.addEventListener("compositionend", () => { composing = false; ended?.(); });
      document.documentElement.append(box);
      focus();
    };
    const read = () => { list[0].text = box.value; return list; };
    const stop = () => {
      removeEventListener("keydown", key, true);
      removeEventListener("pointerdown", down, true);
      removeEventListener("pagehide", go);
      document.removeEventListener("DOMContentLoaded", focus);
      if (getSelection().anchorNode === box.parentNode) getSelection().removeAllRanges();
      box.remove();
    };
    const go = () => {
      const typed = read().filter((one) => one.text || one.back);
      if (!typed.length) return;
      try {
        const before = JSON.parse(sessionStorage.getItem(names[1]) ?? "null");
        sessionStorage.setItem(names[1], JSON.stringify({ parts: [...(Array.isArray(before?.parts) ? before.parts : []), ...typed.map(({ text, back }) => ({ text, back, kept: null }))], at: Date.now() }));
      } catch {}
    };
    addEventListener("keydown", key, true);
    addEventListener("pointerdown", down, true);
    addEventListener("pagehide", go);
    field();
    document.addEventListener("DOMContentLoaded", focus, { once: true });
    window.__galleryTyped = async () => {
      if (composing) await new Promise((resolve) => { ended = resolve; setTimeout(resolve, 5000); });
      delete window.__galleryTyped;
      const typed = read().filter((one) => one.text || one.back);
      stop();
      return typed;
    };
  })();`;

/**
 * What was typed in this page before its editor started, and no more taken from now on: [{ text, back (characters deleted before it
 * first), pressed? (typed after a press of the reader's) }], stretch by stretch, [] for none. A word an input method composes is
 * waited for (5 s at most).
 */
export async function typedEarly(win = window) {
  return (await win.__galleryTyped?.()) ?? [];
}
