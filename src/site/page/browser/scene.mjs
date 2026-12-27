// The scene: the window stands while the page is scrolled through the first screen and three acts, and the words over it change. Which act the page is in, how the words
// change, and every way to an act or away from the window: the wheel, a key, an address, a link.
//
// The scroll says only which act it is; nothing hangs on it. An act one would leave again within READ, at the speed of the moment, is not shown on the way.
import { calm, move, settled, still as rest } from "./move.mjs";

const root = document.documentElement;
const GIVE = 40; // px back over a border before it counts as going back: a resting finger changes nothing
const READ = 500; // ms
const LAND = 0.3; // of an act: where a jump to it lands
/** How small the window is drawn (--scale of ../page.css), seen from an element. */
export const drawn = (el) => { const probe = document.createElement("i"); probe.style.zoom = "var(--scale)"; el.append(probe); const is = +getComputedStyle(probe).zoom || 1; probe.remove(); return is; };
const ROOM = matchMedia("(min-width: 900px) and (min-height: 540px)"); // (./head.js decides by the same before the first paint)

/** `changed(i, { way, still })`: the page is in act i now (0: the first screen); still: it is simply there, nothing of it is played. `left(is)`: the window goes up with the page, or stands again. */
export function createScene({ changed, left }) {
  const scene = document.querySelector(".scene");
  const stage = scene.querySelector(".stage");
  const says = [...scene.querySelectorAll(".say")];
  const last = says.length - 1;
  const pinned = () => root.hasAttribute("data-pinned");
  let [act, hold, ends, gone, top] = [1, 0, 1, 1, 0]; // (gone: where the last of the window has passed behind the bar, and what shows through that)
  let now = 0;
  let quiet = true; // the page has just been opened: whatever act it stands in is simply there
  let away = false;
  let moves = [];
  let again = 0; // a look a little later
  let leading = 0; // on the way to somewhere: the acts in between are not looked at …
  let rise = null; // … and the rest of that way, where it goes from below up into the scene
  let spot = 0; // how far into the act, for when the window's size changes

  const px = (name) => { const probe = document.createElement("i"); probe.style.cssText = `position:absolute;visibility:hidden;height:var(${name})`; stage.append(probe); const { height } = probe.getBoundingClientRect(); probe.remove(); return height; };
  const measure = () => { [act, hold] = [px("--act") || 1, px("--hold")]; ends = scene.offsetHeight - stage.offsetHeight; gone = ends + stage.offsetHeight - px("--bar") - 24; top = scene.getBoundingClientRect().top + scrollY; };
  const border = (i) => (i <= 0 ? 0 : hold + (i - 1) * act); // where act i begins
  const y = () => scrollY - top;
  // px a ms over the movements of the last 200 ms; 0 after 90 ms of quiet; null on the first movement after a rest, when a throw still looks like one notch.
  const moved = () => { const t = performance.now(); moves = [...moves.filter((each) => t - each[0] < 200), [t, scrollY]]; };
  const speed = () => {
    if (!moves.length) return 0;
    const [[t0, y0], [t1, y1]] = [moves[0], moves.at(-1)];
    const since = performance.now() - t1;
    return since > 90 ? 0 : t1 - t0 > 12 ? Math.abs(y1 - y0) / (t1 - t0) : since < 30 ? null : 0;
  };
  /** How far it is to where act i ends, down (1) or up (-1). */
  const room = (i, way) => (way > 0 ? (i === last ? Infinity : border(i + 1) - y()) : i === 0 ? Infinity : y() - border(i) + GIVE);

  /** One sentence goes a small step on, the other comes from the same side; going back everything goes the other way. */
  function step(old, next, way) {
    if (calm.matches) { void move(says[old], { o: 0 }, { time: 0.1 }); void move(says[next], { o: 1 }, { from: { o: 0 }, wait: 0.08, time: 0.14 }); return; }
    const much = +getComputedStyle(says[old]).opacity; // called back before it was all there, it is gone sooner, and the other one waits less: neither an empty place in between nor two sentences on each other
    void move(says[old], { y: way * -12, o: 0 }, { time: 0.2, times: { o: 0.095 } });
    const seen = !settled(says[next]) && +getComputedStyle(says[next]).opacity > 0.04; // on its way out when it was called back: from where it is
    void move(says[next], { y: 0, o: 1 }, seen ? { time: 0.32 } : { from: { y: way * 14, o: 0 }, wait: 0.045 + 0.055 * much, time: 0.36, times: { o: 0.2 } });
    for (const [i, each] of says.entries()) if (i !== old && i !== next && !settled(each)) void move(each, { y: 0, o: 0 }, { time: 0.1 });
  }
  function show(next, still = quiet) {
    const [old, way] = [now, next > now ? 1 : -1];
    now = next;
    root.dataset.act = says[next].id;
    if (still) for (const each of says) rest(each); else step(old, next, way);
    says.forEach((each, i) => each.classList.toggle("on", i === next));
    changed(next, { way, still });
  }
  function look() {
    if (!pinned()) return;
    const at = y();
    if (away !== (away = at > ends + 1)) { root.toggleAttribute("data-under", away); left(away); }
    root.toggleAttribute("data-gone", at > gone);
    clearTimeout(again);
    if (leading) return;
    let next = now;
    while (next < last && at >= border(next + 1)) next++;
    while (next > 0 && at < border(next) - GIVE) next--;
    if (next === now) return;
    const v = quiet ? 0 : speed();
    const far = room(next, next > now ? 1 : -1);
    if (far < Infinity && (v === null || far / v < READ)) again = setTimeout(look, v === null ? 32 : 60); else show(next);
  }

  // ---------- jumps: on a stage that stays none is seen ----------
  let goal = null; // where the page was led when it was opened, and how often it is led there again
  let turns = 3;
  const leap = (to, behavior = "instant") => { scrollTo({ top: to, behavior }); if (quiet) goal = scrollY; };
  /** Where the page stands when it leads to a place: what the browser itself does with an address, so that a press and an address lead to the same. */
  const aim = (to) => (to.matches(".way") && pinned() ? near(to) : Math.max(0, to.getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(to).scrollMarginTop) || 0) - (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0)));
  /** One of the columns under the closing sentence, which names it: no further than it takes to see the whole of it. */
  const near = (to) => scrollY + Math.max(0, to.getBoundingClientRect().bottom + 24 - innerHeight);
  const lead = (up = null) => { clearTimeout(leading); clearTimeout(again); moves = []; rise = up; leading = setTimeout(arrived, 1500); };
  const arrived = () => { if (!leading) return; clearTimeout(leading); const up = y() <= ends + 1 ? rise : null; [leading, rise] = [0, null]; up?.(); look(); };
  function go(i, still = false) { leap(top + (i ? border(i) + LAND * act : 0)); clearTimeout(again); moves = []; if (i !== now) show(i, still || quiet); }
  /** To any place of the page, by a press or by an address. */
  function to(target, still = false) {
    const i = target === document.body ? 0 : says.indexOf(target);
    if (!pinned() || (i < 0 && (still || y() >= ends))) return leap(i === 0 ? 0 : aim(target), still || calm.matches ? "instant" : "smooth");
    if (i >= 0 && (still || calm.matches || y() <= ends)) return go(i, still);
    lead(i < 0 ? null : () => leap(top + (i ? border(i) + LAND * act : 0)));
    if (i < 0) { leap(top + ends); return leap(aim(target), calm.matches ? "instant" : "smooth"); } // to the end of the scene, which nobody sees, and then one screen in which the window leaves
    if (i !== now) show(i, true); // (back from below: that act stands there when the window comes down again, and then the page is where it belongs)
    leap(top + ends, "smooth");
  }
  const asked = () => { try { return location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null; } catch { return null; } };

  addEventListener("click", (event) => {
    const link = event.target.closest?.('a[href^="#"]');
    if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.button) return;
    const target = document.getElementById(link.hash.slice(1));
    if (!target) return;
    event.preventDefault();
    wake();
    to(target);
    if (link.classList.contains("skip")) { target.tabIndex = -1; target.focus({ preventScroll: true }); }
    history.replaceState(null, "", target === document.body ? location.pathname + location.search : link.hash);
  });
  addEventListener("hashchange", () => { const target = asked(); if (target) to(target, true); });
  // By keyboard one press is one act, and one more takes the window away: an act is longer than a page.
  addEventListener("keydown", (event) => {
    const { key, shiftKey } = event;
    const way = key === "PageDown" || (key === " " && !shiftKey) ? 1 : key === "PageUp" || key === " " ? -1 : 0;
    if (!way || !pinned() || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || y() > ends + 1 || (key === " " && event.target.closest?.("a, button, summary, input"))) return;
    event.preventDefault();
    if (now + way > last) to(document.getElementById("download")); else if (now + way >= 0) go(now + way); else leap(0);
  });
  // The closing can be reached by the keyboard before it can be seen. The browser has brought it to the middle of the screen by then; it is to stand where a press on Download leads.
  document.querySelector(".end").addEventListener("focusin", () => { if (pinned() && !away && !leading) requestAnimationFrame(() => to(document.getElementById("download"))); });

  // The same act at the same place after the window's size has changed; past the scene the browser keeps the place itself.
  const settle = () => { if (!pinned()) { for (const name of ["data-under", "data-gone"]) root.removeAttribute(name); return; } const past = y() > ends; measure(); if (!past && now > 0) leap(top + border(now) + spot * act); look(); };
  addEventListener("scroll", () => {
    if (quiet && goal !== null && Math.abs(scrollY - goal) > 2) { if (turns-- > 0) return leap(goal); wake(); } // (the browser's own way to the address, not the visitor's)
    if (rise && y() <= ends + 1) arrived();
    moved();
    look();
    spot = Math.max(0, Math.min(1, (y() - border(now)) / act));
  }, { passive: true });
  addEventListener("scrollend", () => { if (!leading) look(); else if (!rise && y() > ends) arrived(); });
  for (const name of ["wheel", "touchstart"]) addEventListener(name, () => { rise = null; arrived(); }, { passive: true }); // (the visitor takes the page himself)
  addEventListener("resize", settle);
  ROOM.addEventListener("change", () => { root.toggleAttribute("data-pinned", ROOM.matches); settle(); });

  // Opened at an address, or once more where one was: the act is chosen before anything is painted. The browser goes to an address by itself as well, and an act has no
  // place of its own on a stage that stays: until the visitor begins, the page is led back to where it was led first.
  const wake = () => { quiet = false; };
  const key = `site-place ${location.pathname}`;
  let back = null;
  return {
    /** Once, when the window and the Agent are there to be told. */
    begin() {
      measure();
      for (const name of ["wheel", "touchstart", "keydown", "pointerdown"]) addEventListener(name, wake, { once: true, passive: true });
      if (pinned()) try { history.scrollRestoration = "manual"; if (/reload|back_forward/.test(performance.getEntriesByType("navigation")[0]?.type)) back = JSON.parse(sessionStorage.getItem(key)); } catch { /* a browser that keeps nothing */ }
      addEventListener("pagehide", () => { try { sessionStorage.setItem(key, JSON.stringify(scrollY)); } catch { /* the same */ } });
      const here = asked();
      const arrive = () => { if (back !== null) leap(back); else if (here) to(here, true); look(); };
      root.dataset.act = says[0].id;
      arrive();
      const loaded = () => { if (quiet) arrive(); setTimeout(wake, 120); };
      if (document.readyState === "complete") loaded(); else addEventListener("load", loaded, { once: true });
    },
    to, go, says,
    get now() { return now; },
    get away() { return away; },
    /** Whether the page would leave the act within READ, at the speed of the moment. */
    get passing() { const v = speed(); return Boolean(v) && room(now, moves.at(-1)[1] < moves[0][1] ? -1 : 1) / v < READ; },
    get pinned() { return pinned(); },
    /** Where the page is, as an address says it: "" at its top. */
    get place() {
      if (pinned() && y() <= ends) return now ? `#${says[now].id}` : "";
      const passed = [...document.querySelectorAll(".say, .end, .ask")].filter((each) => each.getBoundingClientRect().top < innerHeight / 2 && !(pinned() && each.classList.contains("say")));
      return passed.length && passed.at(-1) !== says[0] ? `#${passed.at(-1).id}` : "";
    },
  };
}
