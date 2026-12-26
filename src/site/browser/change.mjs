// One file's page after another's in the window, softly. Gallery puts the new page in the place of the old from one picture to the next (src/workbench/app/features/report/ReportView.tsx
// swap); beside a page one scrolls through, that is a flash. Here the old page stays over the new one until that has come to rest, and fades out: nothing of Gallery's waits for
// it, nothing in it can be pressed any more. Run in the workbench's own page (./shim.mjs).
//
//   const { scene, staged } = softly(window, { gate })   `gate()`: a promise the new page waits for besides (an act that gets it ready behind the old one: ./acts.mjs), or null
//   staged()                                     whether a scene is being made ready: the browser draws nothing of the window then
//   await scene(change)                          what `change()` does to the window (a second pane, one pane again) shown as one change of all of it, once it is done and stands whole;
//                                                a scene asked for within one is part of that

const GOING = "data-site-going";
const SCENE = "data-site-scene";
const PAGE = "iframe.report-frame";
// In a scene the left pane grows or shrinks with its page as large as it is, cut off where the pane ends, the old one nearly gone before the new one can be read; the right one
// comes out of the frame a dragged file lights up there. (The left one's animations are its own, over the pane's colour: the browser's add the light of the two up. The page around them
// is no part of it: what a transition holds a picture of takes no press meanwhile.)
const STYLE = `.report-view.report-view > ${PAGE}[${GOING}] { position: absolute; inset: 0; z-index: 1; opacity: 1; visibility: visible; pointer-events: none; }
:root[${SCENE}] { view-transition-name: none; }
:root[${SCENE}] .report-pane[data-pane=a] { view-transition-name: site-a; }
:root[${SCENE}] .report-pane[data-pane=b], :root[${SCENE}] .split-drop:not([hidden]) { view-transition-name: site-b; }
::view-transition { pointer-events: none; }
::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: .3s; animation-timing-function: cubic-bezier(.3, 0, .1, 1); }
::view-transition-old(site-a), ::view-transition-new(site-a) { width: 100%; height: 100%; object-fit: none; object-position: 0 0; }
::view-transition-group(site-a) { background: var(--site-pane); }
::view-transition-old(site-a) { animation: site-out .13s cubic-bezier(.4, 0, 1, 1) forwards; }
::view-transition-new(site-a) { animation: site-in .24s .06s cubic-bezier(0, 0, .2, 1) backwards; }
@keyframes site-out { to { opacity: 0; } }
@keyframes site-in { from { opacity: 0; } }`;
const LONGEST = 700; // ms the new page is waited for
const BEGIN = 500; // and the browser for a scene to begin
// The old one is nearly gone before the new one can be read: two texts over each other are neither.
const OUT = { duration: 110, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" };
const IN = { duration: 230, delay: 60, easing: "cubic-bezier(0, 0, .2, 1)", fill: "backwards" };

/** A page's first view there: read to its end, its rows in, its pictures loaded and its charts drawn (each in a frame of its own, which says how high it is once the page has time to
 * hear it: until then everything under it stands too low). */
async function whole(frame, till) {
  const view = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!doc) return;
  const next = () => new Promise((resolve) => { const late = setTimeout(resolve, 60); view.requestAnimationFrame(() => { clearTimeout(late); resolve(); }); });
  const seen = (element) => { const { top, bottom } = element.getBoundingClientRect(); return bottom > 0 && top < view.innerHeight; };
  const missing = () => [...doc.images].some((each) => !each.complete && seen(each)) || (!doc.documentElement.hasAttribute("data-doc-drawn") && [...doc.querySelectorAll("main [data-doc-chart]")].some(seen));
  do await next(); while (performance.now() < till && (doc.readyState === "loading" || missing()));
  await next();
}

export function softly(window, { gate }) {
  const { document } = window;
  const sheet = new window.CSSStyleSheet();
  sheet.replaceSync(STYLE);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const going = new Map(); // a page on its way out -> what ends it at once
  let staged = 0; // scenes being made ready: a page that changes in one is softened by it
  let latest = null; // the last scene's transition
  const shownIn = (view) => [...view.querySelectorAll(`:scope > ${PAGE}`)].find((each) => !each.matches(`[data-pending], [data-warm], [${GOING}]`)) ?? null;

  /** `frame` goes, over the page that has taken its place; `gone` once it is not seen any more. */
  function leave(frame, gone) {
    const view = frame.parentElement;
    for (const [other, end] of going) if (other.parentElement === view) end();
    frame.setAttribute(GOING, "");
    let over = false;
    let fade = null;
    const end = () => { if (over) return; over = true; going.delete(frame); fade?.cancel(); frame.removeAttribute(GOING); gone(); };
    going.set(frame, end);
    (async () => {
      const till = performance.now() + LONGEST;
      const next = shownIn(view);
      await Promise.race([Promise.all([next && whole(next, till), gate()]), new Promise((resolve) => setTimeout(resolve, LONGEST + 800))]).catch(() => {});
      if (over) return;
      fade = frame.animate([{ opacity: 1 }, { opacity: 0 }], OUT);
      const come = next?.isConnected ? next.animate([{ opacity: 0 }, { opacity: 1 }], IN) : null;
      await Promise.all([fade.finished, come?.finished]).catch(() => {});
      end();
    })();
  }
  const soft = (frame) => !staged && !still.matches && frame.isConnected && frame.matches(`.report-view > ${PAGE}`) && Boolean(shownIn(frame.parentElement));

  // A page that is taken away (a table, a code file).
  const { remove } = window.Element.prototype;
  window.HTMLIFrameElement.prototype.remove = function () {
    if (!going.has(this) && !this.matches("[data-pending], [data-warm]") && soft(this)) { this.inert = true; leave(this, () => remove.call(this)); return; }
    if (going.has(this)) { const end = going.get(this); going.delete(this); end(); }
    remove.call(this);
  };
  // A page that is kept, unseen (a document); and one that is shown again while it still goes.
  new window.MutationObserver((records) => {
    for (const { target, oldValue } of records) {
      if (!target.matches?.(`.report-view > ${PAGE}`)) continue;
      const warm = target.hasAttribute("data-warm");
      if (warm && oldValue === null && !going.has(target) && soft(target)) leave(target, () => {});
      else if (!warm && oldValue !== null) going.get(target)?.();
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-warm"], attributeOldValue: true });

  /** (The window is drawn as it was until `change()` is done; a browser that has no transitions of a page shows it as it comes, and so does one that draws nothing for a while and
   * therefore does not begin.) */
  async function scene(change) {
    if (staged || still.matches || !document.startViewTransition || document.visibilityState !== "visible") return void (await change());
    const root = document.documentElement;
    let failed = null;
    let making = null;
    const made = () => (making ??= (async () => {
      staged += 1;
      try {
        await change();
        await Promise.all([...document.querySelectorAll(`.report-view > ${PAGE}:not([data-pending], [data-warm])`)].map((frame) => whole(frame, performance.now() + LONGEST)));
      } catch (error) { failed = { error }; } finally { staged -= 1; }
    })());
    root.setAttribute(SCENE, "");
    root.style.setProperty("--site-pane", window.getComputedStyle(document.querySelector(".main") ?? root).backgroundColor);
    const moving = (latest = document.startViewTransition(made));
    moving.ready.catch(() => {}); // (another scene has begun: this one stands at its end)
    moving.finished.catch(() => {}).then(() => { if (latest === moving) root.removeAttribute(SCENE); });
    await Promise.race([moving.updateCallbackDone, new Promise((resolve) => setTimeout(resolve, BEGIN)).then(made)]);
    if (failed) throw failed.error;
  }
  return { scene, staged: () => staged > 0 };
}
