// A page's own menu in place of the browser's: when it opens (`takeMenu`), and a key's name as its rows say it (`keySaid`). Used by the
// text page (text-view/line-ref.mjs, stream.mjs) and an Excel workbook's (sheet-view/menu.mjs); the card itself is each page's.

const MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");
const KEY_SAID = MAC ? { mod: "⌘", alt: "⌥", shift: "⇧" } : { mod: "Ctrl", alt: "Alt", shift: "Shift" };
/** A key as the menu's hints say it: "mod+alt+c" is Ctrl+Alt+C (⌘⌥C on a Mac). */
export const keySaid = (combo) => {
  const text = combo.split("+").map((key) => KEY_SAID[key] ?? key.toUpperCase());
  return MAC ? text.join("") : text.join("+");
};

/**
 * A page's own menu in place of the browser's on `element` (the text page's editor, the rows of a file past 20 MB, a workbook's
 * cells): a right press in it, the menu key, Shift+F10; Shift with the right button the browser's own, as ever; `skip()` true (an input method composing):
 * nothing. `open({ point })`: `point` the pointer's (a rect of no size), null when the keyboard asked for it (the menu key, F10
 * pressed last in `keysOf`, or no place of the pointer's, or no right button: but a Mac's Control with a click is the pointer's).
 */
export function takeMenu(element, { keysOf = element, skip = () => false, open }) {
  // The key pressed last and when: a menu the keyboard asked for is told from Shift with the right button by it.
  let lastKey = { key: "", at: 0 };
  keysOf.addEventListener("keydown", (event) => {
    lastKey = { key: event.key, at: performance.now() };
  }, { capture: true });
  element.addEventListener("contextmenu", (event) => {
    if (event.defaultPrevented) return;
    const keyed = (lastKey.key === "ContextMenu" || lastKey.key === "F10") && performance.now() - lastKey.at < 600;
    const keys = keyed || (!event.clientX && !event.clientY) || (event.button !== 2 && !(MAC && event.ctrlKey));
    if (event.shiftKey && !keys) return;
    if (skip()) return;
    event.preventDefault();
    open({ point: keys ? null : { left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY }, event });
  });
}
