// The hand of whoever uses the window while an act plays (./acts.mjs): Gallery's own arrow, drawn over the window, and the events a mouse
// at its place would send, given to the page under it. What happens is the product's own doing: its rows, its menus, its drags know no difference.
//
//   const hand = createPointer(box, { work, scale })   `work()`: the workbench's window; `scale()`: how large the window is drawn
//   await hand.to(place, { signal })                   goes there: an element of one of the window's pages (`at`: where in it, [.5, .5] its middle), or { x, y }
//                                                      in the workbench's px. It sets out fast, slows down for longer than it sped up, on a line slightly bent
//                                                      (`on(place)`: at every step, before the pages are told of it)
//   await hand.press({ signal })                       down and up; hand.down(), hand.up(): by themselves, for a drag; hand.cancel(): a press under way taken back
//   hand.tap(element, at)                              a press on an element at once, by a hand nobody sees, whatever stands over it
//   hand.out()                                         gone from the window: what it hovered lets go
//   hand.visitor(place)                                the visitor's own mouse, which moves nothing as it rests: the pages are told that it is there
//
// A page draws what is under a mouse by :hover, which no event of a script's sets: its rules are said again with a mark in its place (`worn`).

// The arrow is Gallery's own, the same one everywhere: drawn by hand for its film and the README's pictures (2026-12-12), after no system's. A rounded triangle with no tail, near white
// with a black rim, in a box of 96 units; it points with the unit [9, 27] of that. The film draws the box 48 px wide over a window as large as this one is laid out.
const SHAPE = "M9.1 30.6 L9.1 64.5 C9.1 69.7 14 70.2 16.3 67.2 C18.6 64.2 25.4 58.9 37 56.9 C45.8 55.5 33.6 45.1 32.3 43.9 L15.4 27.3 C14.2 26.2 9.1 27.2 9.1 30.6 Z";
const ARROW = `<path d="${SHAPE}" fill="#080808" stroke="#080808" stroke-width="7" stroke-linejoin="round"/><path d="${SHAPE}" fill="#fafafa"/>`;
const BOX = 96;
const POINT = [9, 27];
const WIDE = 44; // px the box is drawn
const TIP = POINT.map((unit) => (unit / BOX) * WIDE);
export const STYLE = `
.gallery-box > .gallery-pointer { position: absolute; z-index: 4; left: ${-TIP[0]}px; top: ${-TIP[1]}px; width: ${WIDE}px; height: ${WIDE}px; overflow: visible; pointer-events: none; opacity: 0; transition: opacity .16s ease-out; will-change: translate; filter: drop-shadow(.7px .8px 1.6px #0006); }
.gallery-box > .gallery-pointer[data-on] { opacity: 1; transition-duration: .12s; }
.gallery-box > .gallery-pointer[data-gone] { transition: none; }
.gallery-box > .gallery-pointer > svg { display: block; width: 100%; height: 100%; overflow: visible; transform-origin: ${TIP[0]}px ${TIP[1]}px; transition: scale .18s cubic-bezier(.3, 1.4, .5, 1); }
.gallery-box > .gallery-pointer[data-down] > svg { scale: .84; transition: scale .07s ease-out; }`;

/** How long a hand takes over `far` px, in ms. */
export const reach = (far) => (far < 1 ? 0 : 150 + 78 * Math.log2(1 + far / 26));
/** How far along it is at `t` (0 to 1): as smooth as an arm moves (least jerk), the slowing down longer than the setting out. */
const along = (t) => { const u = 1 - (1 - t) ** 1.35; return u * u * u * (10 + u * (6 * u - 15)); };

const next = (signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  // (A page out of sight draws no frames: the hand goes on all the same.)
  const late = setTimeout(() => done(performance.now()), 60);
  const ask = requestAnimationFrame((now) => done(now));
  const done = (now) => { clearTimeout(late); cancelAnimationFrame(ask); if (signal?.aborted) reject(signal.reason); else resolve(now); };
});

const OVER = "data-site-over";
const DOWN = "data-site-down";
const worn = new WeakSet();
/** Whether the hand may leave its marks on the page's elements: not in a document, whose own elements they would be (the editor writes those to the file). */
const plain = (view) => !view.document.querySelector("main.doc-page");
/** Page `view` with its rules for :hover and :active said for the hand's marks too, each beside the rule it is of. */
function wear(view) {
  const doc = view.document;
  if (worn.has(doc) || !plain(view)) return;
  worn.add(doc);
  const say = (rules, put) => {
    for (let at = rules.length - 1; at >= 0; at--) {
      const rule = rules[at];
      if (rule.cssRules?.length) say(rule.cssRules, (text, where) => rule.insertRule(text, where));
      if (!/:(hover|active)\b/.test(rule.selectorText ?? "") || rule.cssRules?.length) continue;
      const text = `${rule.selectorText.replace(/:hover\b/g, `[${OVER}]`).replace(/:active\b/g, `[${DOWN}]`)} { ${rule.style.cssText} }`;
      try { put(text, at + 1); } catch {}
    }
  };
  for (const sheet of [...doc.styleSheets, ...doc.adoptedStyleSheets]) try { say(sheet.cssRules, (text, where) => sheet.insertRule(text, where)); } catch {} // (one of another origin)
}

export function createPointer(box, { work, scale = () => 1 }) {
  let arrow = null;
  let place = null; // where it is, in the workbench's px: { x, y }
  let held = 0; // the buttons that are down
  let holding = null; // the page the press is in: a mouse that is down tells that one alone where it goes
  let over = []; // what it is over: [{ view, element }], the workbench's own first, then the page in a frame of it
  let marked = []; // the elements marked as pressed: a drag ends over others

  const draw = () => {
    if (!arrow) {
      arrow = Object.assign(document.createElement("div"), { className: "gallery-pointer", ariaHidden: "true" });
      arrow.innerHTML = `<svg viewBox="0 0 ${BOX} ${BOX}" fill="none">${ARROW}</svg>`;
      box.append(arrow);
    }
    arrow.style.translate = `${place.x * scale()}px ${place.y * scale()}px`;
  };
  /** What stands at a place of the window: the element of the workbench, and that of a document's page in it. */
  const under = ({ x, y }) => {
    const found = [];
    let view = work();
    while (view) {
      const element = view.document.elementFromPoint(x, y);
      if (!element) break;
      found.push({ view, element, x, y });
      if (element.localName !== "iframe") break;
      const { left, top } = element.getBoundingClientRect();
      let inner = null;
      try { inner = element.contentDocument && element.contentWindow; } catch {}
      view = inner;
      x -= left;
      y -= top;
    }
    return found;
  };
  const tell = ({ view, element, x, y }, type, more = {}) => {
    const Kind = type.startsWith("pointer") ? view.PointerEvent : view.MouseEvent;
    const enters = /enter$|leave$/.test(type);
    const event = new Kind(type, { bubbles: !enters, cancelable: !enters, composed: !enters, view, clientX: x, clientY: y, screenX: x, screenY: y, button: type === "pointermove" ? -1 : 0, buttons: held, ...(type.startsWith("pointer") ? { pointerId: 1, pointerType: "mouse", isPrimary: true, pressure: held ? .5 : 0 } : {}), ...more });
    return element.dispatchEvent(event);
  };
  const line = (element) => { const all = []; for (let at = element; at; at = at.parentElement) all.push(at); return all; };
  /** From what it was over in one page to what it is over there now. */
  const cross = (from, to) => {
    const was = from ? line(from.element) : [];
    const is = to ? line(to.element) : [];
    const left = was.filter((each) => !is.includes(each));
    const come = is.filter((each) => !was.includes(each)).reverse();
    for (const each of left) each.removeAttribute?.(OVER);
    if (to && plain(to.view)) for (const each of is) if (!each.hasAttribute(OVER)) each.setAttribute(OVER, "");
    for (const kind of ["pointer", "mouse"]) {
      if (from?.element.isConnected) { tell(from, `${kind}out`, { relatedTarget: to?.element ?? null }); for (const element of left) tell({ ...from, element }, `${kind}leave`, { relatedTarget: to?.element ?? null }); }
      if (to) { tell(to, `${kind}over`, { relatedTarget: from?.element ?? null }); for (const element of come) tell({ ...to, element }, `${kind}enter`, { relatedTarget: from?.element ?? null }); }
    }
  };
  /** The pages told that it is at its place. */
  const move = () => {
    const now = place ? under(place) : [];
    const views = [...new Set([...over, ...now].map(({ view }) => view))];
    for (const each of now) wear(each.view);
    for (const view of views) {
      const [from, to] = [over, now].map((all) => all.find((each) => each.view === view));
      if (from?.element !== to?.element) { try { cross(from, to); } catch {} } // (a page that has gone since)
    }
    over = now;
    const at = held ? now.find(({ view }) => view === holding) : now.at(-1);
    if (at) for (const type of ["pointermove", "mousemove"]) tell(at, type);
  };
  const marks = (on) => {
    for (const each of marked) each.removeAttribute(DOWN);
    marked = on ? over.filter(({ view }) => plain(view)).flatMap(({ element }) => line(element)) : [];
    for (const each of marked) each.setAttribute(DOWN, "");
  };
  const spot = (to, at = [.5, .5]) => {
    if (typeof to.x === "number" && !to.nodeType) return to;
    const { left, top, width, height } = to.getBoundingClientRect();
    let [x, y] = [left + width * at[0], top + height * at[1]];
    for (let view = to.ownerDocument.defaultView; view !== work(); view = view.parent) { const frame = view.frameElement.getBoundingClientRect(); x += frame.left; y += frame.top; }
    return { x, y };
  };
  const hand = {
    get at() { return place; },
    /** Whether it is in the window, drawn or not. */
    get on() { return place !== null; },
    under: () => under(place),
    /** There without a way to it (`shown`: drawn from now on). */
    set(to, { at, shown = true } = {}) {
      place = { ...spot(to, at) };
      if (shown) { draw(); arrow.removeAttribute("data-gone"); arrow.getBoundingClientRect(); arrow.setAttribute("data-on", ""); }
      move();
    },
    async to(target, { at, signal, time, on } = {}) {
      const place_ = () => { const to = typeof target === "function" ? target() : target; return !to || (to.nodeType && !to.isConnected) ? null : spot(to, at); };
      const from = { ...place };
      let end = place_();
      if (!end) return false;
      const far = Math.hypot(end.x - from.x, end.y - from.y);
      if (far < 2) return true;
      const most = time ?? reach(far);
      // (Bent a little to the side a right hand bends it, less the shorter it is.)
      const bend = Math.min(26, far * .055) * (end.x >= from.x ? -1 : 1);
      let begun = null;
      for (;;) {
        const now = await next(signal);
        begun ??= now - 1000 / 60;
        const t = Math.min(1, (now - begun) / most);
        const f = along(t);
        end = place_() ?? end; // (it may have moved under way)
        const off = Math.sin(Math.PI * f) * bend;
        const [dx, dy] = [end.x - from.x, end.y - from.y];
        const length = Math.hypot(dx, dy) || 1;
        place = { x: from.x + dx * f - (dy / length) * off, y: from.y + dy * f + (dx / length) * off };
        draw();
        on?.(place);
        move();
        if (t >= 1) return Boolean(place_());
      }
    },
    down() {
      held = 1;
      arrow?.setAttribute("data-down", "");
      marks(true);
      const at = over.at(-1);
      holding = at?.view ?? null;
      if (at) { tell(at, "pointerdown", { button: 0 }); tell(at, "mousedown", { button: 0, detail: 1 }); }
      return at;
    },
    /** `there`: where it was over last, not looked for again. */
    up({ from = over.at(-1), there = false } = {}) {
      held = 0;
      arrow?.removeAttribute("data-down");
      marks(false);
      if (!there) move();
      const at = over.at(-1);
      if (!at) return;
      tell(at, "pointerup", { button: 0 });
      tell(at, "mouseup", { button: 0, detail: 1 });
      // (A click is of what both ends of the press have in common.)
      if (from?.view === at.view) { const both = line(at.element).find((each) => each.contains(from.element)); if (both) tell({ ...at, element: both }, "click", { button: 0, detail: 1 }); }
    },
    async press({ signal, hold = 60 } = {}) {
      const from = hand.down();
      await new Promise((resolve, reject) => { const ring = setTimeout(resolve, hold); signal?.addEventListener("abort", () => { clearTimeout(ring); hand.cancel(); reject(signal.reason); }, { once: true }); });
      hand.up({ from });
    },
    tap(element, at) {
      const view = element.ownerDocument.defaultView;
      const { left, top, width, height } = element.getBoundingClientRect();
      const there = { view, element, x: left + width * (at?.[0] ?? .5), y: top + height * (at?.[1] ?? .5) };
      for (const type of ["pointerover", "mouseover", "pointermove", "mousemove"]) tell(there, type);
      held = 1;
      for (const type of ["pointerdown", "mousedown"]) tell(there, type, { button: 0, ...(type === "mousedown" ? { detail: 1 } : {}) });
      held = 0;
      for (const type of ["pointerup", "mouseup", "click"]) tell(there, type, { button: 0, ...(type === "pointerup" ? {} : { detail: 1 }) });
    },
    cancel() {
      if (!held) return;
      held = 0;
      marks(false);
      arrow?.removeAttribute("data-down");
      const at = over.find(({ view }) => view === holding);
      try { if (at) tell(at, "pointercancel"); } catch {}
    },
    /** The arrow fades (`now`: is gone at once) and nothing is under it any more. */
    out({ now = false } = {}) {
      hand.cancel();
      place = null;
      move();
      arrow?.toggleAttribute("data-gone", now);
      arrow?.removeAttribute("data-on");
      arrow?.removeAttribute("data-down");
    },
    visitor(at) { const to = under(at).at(-1); if (to) for (const type of ["pointerover", "mouseover", "pointermove", "mousemove"]) tell(to, type); },
    end() { arrow?.remove(); arrow = null; },
  };
  return hand;
}
