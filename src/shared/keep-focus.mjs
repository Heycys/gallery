// The keyboard Chrome takes from a framed page and gives to nobody (docs/editor.md "The focus Chrome takes away").
// A frame in a process of its own (a chart's sandboxed one, an embed of another site) that joins anywhere in the window while the
// window is not in front, or just as it comes back, is not told by Chrome which frame has the focus: with the window's next focus its
// process says it is the outermost page's. The document loses it a few milliseconds after it got it, no script asking and nothing out
// there taking it, and the letters typed next go nowhere. (Chrome and Edge 159, Electron: three plain pages without Gallery do it too.)
// keepFocus(window) gives it back, on every page the server serves of a document or a custom page from its start (an inline script:
// it names nothing outside itself; src/server/page-pipeline.mjs) and on every other page that talks to the workbench
// (src/editor/page/session.mjs): to what had it on the page, the caret and the selection as they are.
//
// Never where the focus was taken: the pages around hold it (a field, a menu, another pane's page), a script moved it, or the reader
// presses there (`:active` as the focus goes, in the page itself and not in a frame of it; a `pointerdown` in the moment until it is
// given back); nor where the page's frame can hold no focus (inert, out of sight) or the whole window lost it. A script is told by the
// first listener's microtask: it runs before the second listener only where no script is running, Chrome's own doing. One press is not
// heard: into a frame in a process of its own (a field of an embed) in the few milliseconds after the window comes back with a frame that
// joined meanwhile. Chrome alone loses such a press about as often; the next one works.
export function keepFocus(win) {
  if (win.parent === win || !win.navigator.userAgentData) return; // Chromium's alone, and never the outermost page's own
  const doc = win.document;
  let held = null; // what on the page just lost the focus, the window's own going next
  let asked = false;
  const around = () => {
    const frames = [];
    for (let at = win; at !== at.parent; at = at.parent) frames.push(at.frameElement); // null: in another origin's page
    return frames;
  };
  win.addEventListener("blur", ({ target }) => {
    if (target !== win) {
      held = target;
      win.setTimeout(() => { held = null; });
      return;
    }
    asked = true;
    win.queueMicrotask(() => { asked = false; });
  }, true);
  win.addEventListener("blur", ({ target }) => {
    if (target !== win || asked) return;
    const frames = around();
    if (frames.some((frame) => !frame || frame.closest("[inert]") || !frame.checkVisibility({ visibilityProperty: true }) || frame.ownerDocument.querySelector(":root:active:not(:has(iframe:active))"))) return;
    const pages = frames.map((frame) => frame.ownerDocument);
    const last = held;
    let pressed = false; // the reader, meanwhile
    const press = () => { pressed = true; };
    for (const page of pages) page.addEventListener("pointerdown", press, true);
    win.setTimeout(() => { // once the focus is where it goes
      for (const page of pages) page.removeEventListener("pointerdown", press, true);
      if (pressed || doc.hasFocus() || !pages.at(-1).hasFocus() || pages.some((page) => page.activeElement && page.activeElement !== page.body)) return;
      last?.focus({ preventScroll: true });
      if (!doc.hasFocus()) win.focus();
    });
  }, true);
}
