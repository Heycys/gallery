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

// On a phone all four pictures open the same working copy. Moving the iframe
// in the DOM would reload it. Move its grid area instead, only on a tap.
export function createInline({ data, mount, scene, told }) {
  const slot = Object.assign(document.createElement("div"), { className: "inline" });
  const box = Object.assign(document.createElement("div"), { className: "box" });
  slot.append(box);
  const buttons = scene.says.map((say, index) => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "tap", textContent: data.tap });
    button.setAttribute("aria-description", say.querySelector("h1, h2").textContent);
    button.addEventListener("click", () => void open(index));
    say.querySelector(".still").append(button);
    return button;
  });

  let gallery = null;
  let request = 0;
  let lastEdit = -Infinity;
  let saved = -Infinity;
  // The keyboard scrolls the outer page to reveal the caret. Only an explicit
  // exit (handled by Gallery) or choosing another example gives up focus.
  addEventListener("resize", () => { if (!scene.pinned) gallery?.scale(drawn(box)); });
  async function open(index) {
    const turn = ++request;
    const name = scene.says[index].id;
    const button = buttons[index];
    for (const each of buttons) {
      each.hidden = false;
      each.disabled = each === button;
      each.textContent = each === button ? data.opening : data.tap;
    }
    gallery?.hold.out();
    slot.inert = true;
    slot.style.gridRow = `${index + 1} / span 1`;
    if (!slot.isConnected) scene.says[index].parentElement.append(slot);
    try {
      if (!gallery) {
        gallery = mount(box, { language: data.language, theme: "dark", start: "load", scale: drawn(box), say: () => {} });
        gallery.on("hand", ({ typed }) => { if (typed) lastEdit = performance.now(); });
        gallery.on("changed", ({ by }) => { if (by === "visitor") saved = performance.now(); });
      }
      await gallery.ready;
      while (turn === request && saved < lastEdit && performance.now() - lastEdit < 4000) await new Promise((resolve) => setTimeout(resolve, 100));
      if (turn !== request) return;
      const result = await gallery.acts.enter(actOf(name), { play: false });
      if (turn !== request) return;
      if (result === "left") throw new Error("The example did not open");
      if (name === "start") await marked(box, () => turn === request);
      // A view transition replaces the panes with snapshots until it finishes
      // (../../browser/change.mjs). A tap then would miss the note or the cell.
      const work = gallery.window.work;
      const until = performance.now() + 3000;
      while (turn === request && work?.querySelector("[data-site-scene], [data-site-going]") && performance.now() < until) await painted();
      await painted();
      if (turn !== request) return;
      slot.inert = false;
      button.hidden = true;
      button.disabled = false;
      slot.dataset.screen = name;
      document.documentElement.dataset.live = "yes";
      told(name);
    } catch (error) {
      if (turn !== request) return;
      console.warn("Gallery:", error);
      if (gallery?.state === "failed") { gallery.close(); gallery = null; }
      button.textContent = data.failed;
      button.disabled = false;
    }
  }
}

/** Wait briefly for the highlights in the agent's report before uncovering it. */
async function marked(box, current) {
  for (const from = performance.now(); performance.now() - from < 2500 && current(); await new Promise((resolve) => setTimeout(resolve, 50))) {
    const page = box.querySelector(".gallery-live")?.contentDocument?.querySelector("iframe.report-frame:not([data-pending]):not([data-warm])")?.contentDocument;
    if (page?.querySelector(".ge-changes:not([hidden])") && !page.getAnimations().some((each) => each.playState === "running" && Number.isFinite(each.effect?.getComputedTiming().endTime))) return;
  }
}

/** The pinned desktop window follows the section as the page scrolls. */
export function createWindow({ data, mount, still, light, early, scene, agent, told, failed }) {
  const box = frame.querySelector(".box");
  const gallery = mount(box, { language: data.language, theme: "dark", start: "auto", scale: drawn(box), below: cut(), wear: light.wear, say: () => {} });

  let live = false;
  let act = null; // the act the window is in; null: none yet, or one was broken off and another is to come
  let playing = null; // AbortController
  let plain = false; // the act the page is in is simply there: nothing of it is played
  let [timer, late] = [0, 0];
  let [typed, saved] = [-Infinity, -Infinity]; // the visitor's last letter; the last time words of his reached the file
  let from = null; // where the page stood when the visitor went into the window
  const screen = () => scene.says[scene.now].id;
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

  gallery.ready.then(async () => {
    live = true;
    light.wear(box.querySelector(".gallery-live")?.contentDocument); // (which may be coming in just now)
    document.documentElement.dataset.live = "yes";
    if (wanted() === "agent" && !agent.whole) {
      if (!early?.at) { agent.live(gallery); early?.end(); return begin(); }
      // Something has been pressed: nothing is played before that is done.
      plain = true;
      agent.hasten();
      await agent.asked;
    }
    // Scrolled on before it was live: come in where the visitor is.
    await enter(screen(), true);
    if (act === "agent") await marked(box, () => act === "agent" && wanted() === act);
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
    if (live && act !== wanted()) { clearTimeout(timer); timer = setTimeout(begin, RESTED); }
  }, { passive: true });
  addEventListener("resize", () => {
    if (scene.pinned && !scene.away) gallery.below(cut());
  });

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
    left(away) { gallery.below(away ? 0 : cut()); },
  };
}
