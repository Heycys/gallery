// What the page does with the window: the real Gallery is started in it, and as the page is scrolled each screen's act shows something of it, once, and then leaves it to the visitor.
// The first screen's act is the Agent's, and begins as the request to it is sent (./agent.mjs). Until the window is live, or where it never will be, a still of the act's end stands there.
//
// The visitor's hand comes first: a press or a letter in the window ends what is being shown (the window sees to that itself, ../../browser/acts.mjs), and while words of his
// wait to be saved the window stays with him; only the words above it change.
import { calm, move } from "./move.mjs";
import { drawn } from "./scene.mjs";

const RESTED = 110; // ms after the page's last movement an act begins …
const LATEST = 320; // … or so long after its words have come, where the page goes on moving in it, but not out of it
const LET_GO = 80; // px the page is scrolled while the visitor is in the window: then the window is let go
const painted = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
/** The act the window plays for a screen of the page. */
const actOf = (screen) => (screen === "start" ? "agent" : screen);

const frame = document.querySelector(".window");
const cut = () => Math.max(0, frame.offsetTop + frame.offsetHeight - innerHeight); // px of its lower end that the screen's edge takes

/** The still of a screen's act over that of the first picture (./head.js), from the page's own script on: `show(screen)`; null: none of them. Each is glass (`light`, ./light.mjs) before
 * it is seen. */
export function createStills(stills, light) {
  const made = new Map();
  const there = new Set(); // those that have come
  let wanted = null;
  const show = () => { for (const [each, still] of made) still.style.visibility = each === wanted && there.has(each) ? "visible" : "hidden"; };
  const box = frame.querySelector(".box");
  const below = () => Math.round(cut() / drawn(box)); // (what stands at the window's foot stands above the screen's edge in them too: ../../moments.mjs)
  addEventListener("resize", () => { for (const [, still] of made) still.contentWindow?.postMessage({ below: below() }, location.origin); });
  return (screen) => {
    if (!document.documentElement.hasAttribute("data-pinned")) return;
    wanted = screen;
    const src = screen && stills[actOf(screen)]?.wide;
    if (src && !made.has(screen)) {
      const title = document.querySelector(`#${screen} .still .box`).getAttribute("aria-label");
      const still = Object.assign(document.createElement("iframe"), { className: "gallery-first act", src: `${src}&below=${below()}`, title, tabIndex: -1, inert: true });
      still.addEventListener("load", () => { there.add(screen); light.wear(still.contentDocument); show(); });
      made.set(screen, still);
      box.append(still);
    }
    show();
  };
}

/** The visitor's hand in the window before that is live. What stands there then is a picture, and no part of it can be pressed: a sheet over it takes the press, a line beside the pointer says that
 * the window is opening, and the press is done in it once it is. `failed()`: it will not be, which the line says from then on; `forget()`: the page has gone on, and nothing is kept;
 * `end()`: the window is live, and has the picture's place: the press it is to be given ({ x, y } in px of the box; null: none). */
export function createEarly({ opening, failed }) {
  const [box, stage] = [frame.querySelector(".box"), frame.parentElement];
  const sheet = Object.assign(document.createElement("div"), { className: "sheet" });
  const line = Object.assign(document.createElement("p"), { className: "early" });
  line.setAttribute("role", "status");
  box.append(sheet);
  stage.append(line);
  let words = opening;
  let at = null;
  const forget = () => {
    at = null;
    if (line.textContent) void move(line, { o: 0 }, { time: 0.12 }).then((gone) => { if (gone) line.textContent = ""; });
  };
  sheet.addEventListener("click", ({ clientX: x, clientY: y }) => {
    const [here, around] = [box.getBoundingClientRect(), stage.getBoundingClientRect()];
    at = { x: x - here.left, y: y - here.top };
    line.textContent = words;
    const [half, high] = [line.offsetWidth / 2 + 8, line.offsetHeight];
    line.style.left = `${Math.max(here.left + half, Math.min(here.right - half, x)) - around.left}px`;
    line.style.top = `${(at.y > high + 20 ? y - high - 12 : y + 22) - around.top}px`;
    void move(line, { y: 0, o: 1 }, { from: { y: 4, o: 0 }, time: 0.24, times: { o: 0.14 } });
  });
  return {
    get at() { return at; },
    forget,
    failed() { words = failed; if (line.textContent) line.textContent = words; },
    end() { const last = at; sheet.remove(); forget(); return last; },
  };
}

/** `mount`: the window's own (gallery.js); `still`: the stills; `light`: what makes it glass (./light.mjs); `early`: the visitor's hand until then (null: nothing is pinned); `told(screen)`: its act has been shown, the rest is the visitor's; `failed()`: it will never be live. */
export function createWindow({ data, mount, still, light, early, scene, agent, told, failed }) {
  const pinned = scene.pinned; // (decided once: a window that is live stays where it is)
  const box = pinned ? frame.querySelector(".box") : scene.says[0].querySelector(".box");
  const gallery = mount(box, { language: data.language, theme: "dark", start: pinned ? "auto" : "tap", scale: drawn(box), below: pinned ? cut() : 0, wear: light.wear, say: () => {} });

  let live = false;
  let act = null; // the act the window is in; null: none yet, or one was broken off and another is to come
  let playing = null; // AbortController
  let plain = false; // the act the page is in is simply there: nothing of it is played
  let [timer, late] = [0, 0];
  let [typed, saved] = [-Infinity, -Infinity]; // the visitor's last letter; the last time words of his reached the file
  let from = null; // where the page stood when the visitor went into the window
  const screen = () => (pinned ? scene.says[scene.now].id : "start");
  const wanted = () => actOf(screen());

  function begin() {
    clearTimeout(timer); clearTimeout(late); late = 0;
    if (!live || scene.away || act === wanted() || (wanted() === "agent" && !agent.sent)) return;
    if (saved < typed && performance.now() - typed < 4000) timer = setTimeout(begin, 200); // (the visitor's own words first)
    else void enter(screen(), plain);
  }
  function enter(name, quiet) {
    const mine = (playing = new AbortController());
    act = actOf(name);
    return gallery.acts.enter(act, { play: !quiet && !calm.matches && !gallery.hold.inside, signal: mine.signal }).then((how) => {
      if (playing === mine) playing = null;
      if (how !== "left" && act === actOf(name)) told(name); // (one the visitor has taken over is his as well)
    }, (error) => console.warn("Gallery:", error));
  }
  void agent.asked.then(begin);
  gallery.on("beat", ({ act: name, beat }) => { if (name === "agent" && wanted() === name) void agent.beat(beat); });
  gallery.on("changed", ({ by }) => { if (by === "visitor") saved = performance.now(); });
  gallery.on("hand", (hand) => { if (hand.typed) typed = performance.now(); });
  gallery.on("active", ({ inside }) => { from = inside ? scrollY : null; });

  /** What the Agent has just written lights up in the live window and comes to rest, its bar too: as the still over it has it from the start. Not waited for longer than two seconds and a half. */
  async function marked() {
    for (const from = performance.now(); performance.now() - from < 2500 && act === "agent" && wanted() === act; await new Promise((resolve) => setTimeout(resolve, 50))) {
      const page = box.querySelector(".gallery-live")?.contentDocument?.querySelector("iframe.report-frame:not([data-pending]):not([data-warm])")?.contentDocument;
      if (page?.querySelector(".ge-changes:not([hidden])") && !page.getAnimations().some((each) => each.playState === "running" && Number.isFinite(each.effect?.getComputedTiming().endTime))) return;
    }
  }

  gallery.ready.then(async () => {
    live = true;
    light.wear(box.querySelector(".gallery-live")?.contentDocument); // (which may be coming in just now)
    document.documentElement.dataset.live = "yes";
    if (pinned && wanted() === "agent" && !agent.whole) {
      if (!early?.at) { agent.live(gallery); early?.end(); return begin(); }
      // Something has been pressed: nothing is played before that is done.
      plain = true;
      agent.hasten();
      await agent.asked;
    }
    // Tapped on a phone, or scrolled on before it was live: the window comes in where the visitor is, at the end that the still shows.
    await enter(screen(), true);
    if (act === "agent") await marked();
    await painted();
    still(null);
    box.querySelector(".cover")?.remove();
    agent.live(gallery);
    const pressed = early?.end();
    if (pressed) void gallery.press(pressed);
    begin();
  }, failed);

  addEventListener("scroll", () => {
    if (from !== null && Math.abs(scrollY - from) > LET_GO) gallery.hold.out();
    if (live && pinned && act !== wanted()) { clearTimeout(timer); timer = setTimeout(begin, RESTED); }
  }, { passive: true });
  addEventListener("resize", () => { if (pinned && scene.pinned && !scene.away) gallery.below(cut()); });

  return {
    gallery,
    /** Whether the window still shows something else than the screen's act. */
    behind: (name) => live && act !== actOf(name),
    /** The page is on another screen. */
    to(name, { still: quiet, way }) {
      plain = quiet || way < 0; // (going back it is as it was left)
      if (!live) return still(name);
      if (playing) { playing.abort(new Error("the page has gone on")); playing = null; act = null; }
      clearTimeout(timer); timer = setTimeout(begin, RESTED);
      late ||= setTimeout(function look() { if (scene.passing) late = setTimeout(look, 60); else begin(); }, LATEST);
    },
    /** The window goes up with the page, and nothing of it is cut any more; or it stands again. */
    left(away) { if (pinned) gallery.below(away ? 0 : cut()); },
  };
}
