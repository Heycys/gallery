// The page's script. Without it the page is whole, only quieter: words, pictures, links (../html.mjs).
import { createAgent } from "./agent.mjs";
import { createLight } from "./light.mjs";
import { createScene } from "./scene.mjs";
import { createEarly, createStills, createWindow } from "./window.mjs";

await window.galleryShown; // (./head.js: until then nothing has a place)
const root = document.documentElement;
const data = JSON.parse(document.getElementById("data").textContent);

// ---------- the scene, the Agent, the window, its light ----------
const agent = createAgent(data);
const light = createLight();
const still = createStills(data.stills, light);
const dots = [...document.querySelectorAll(".dots a")];
let inside = null; // the live window, once its engine is there
let early = null; // the visitor's hand in it before it is live
const scene = createScene({
  changed(i, how) {
    const name = scene.says[i].id;
    dots.forEach((each, at) => { if (at === i) each.setAttribute("aria-current", "true"); else each.removeAttribute("aria-current"); });
    early?.forget();
    agent.to(name, { ...how, behind: inside?.behind(name) });
    if (inside) inside.to(name, how); else still(name);
  },
  left(away) { early?.forget(); inside?.left(away); },
});
scene.begin();
if (scene.pinned) early = createEarly(data);
if (scene.pinned && !scene.now) void agent.begin();
/** The window is not live, and will not be by itself: the first screen shows the end of its act all the same, once the request has been sent. */
const stand = () => void agent.asked.then(() => { if (!scene.now) still("start"); void agent.beat("end"); });
const failed = () => { root.dataset.live = "no"; early?.failed(); stand(); };
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PATIENCE = 4000; // ms the Agent may well take to read a file
const STEP = 900; // ms from one of its lines to the next
/** On a slow line the live window is far off yet as the request is sent. The visitor is not kept waiting for it: the Agent goes on, and the act's end stands there as a picture, whose
 * place the window takes when it comes (./window.mjs). That its changes can be accepted there the Agent says only then. */
async function meanwhile() {
  const over = () => root.dataset.live || scene.now;
  await agent.asked;
  for (const from = performance.now(); performance.now() - from < PATIENCE && (inside?.gallery.coming ?? 0) < PATIENCE; await nap(100)) if (over()) return;
  if (data.stills.agent.wide) void fetch(data.stills.agent.wide).catch(() => {}); // (at hand when it is shown)
  for (const each of [...Object.keys(data.agent.steps).slice(1), "end"]) { // (the first of them has been said as the request was sent)
    await nap(STEP);
    if (over()) return;
    if (each === "end") still("start");
    void agent.beat(each);
  }
}
if (scene.pinned) void meanwhile();
/** An act has been shown: the sentence that asks the visitor to try it lights up. */
const told = (name) => scene.says.find((each) => each.id === name)?.toggleAttribute("data-told", true);
const load = async () => {
  try {
    const { mount } = await import(data.engine);
    inside = createWindow({ data, mount, still, light, early, scene, agent, told, failed });
    if (scene.now || agent.whole) inside.to(scene.says[scene.now].id, { still: true, way: 1 });
    const box = document.querySelector(scene.pinned ? ".window > .box" : ".still > .box");
    const look = () => tap(box, box.dataset.state);
    new MutationObserver(look).observe(box, { attributes: true, attributeFilter: ["data-state"] });
    look();
  } catch { failed(); }
};
/** Where the window waits for a hand (a phone, a saver of data) the whole of it is the button, until it is live; beside the picture, not in it: a picture has no parts for a reader's voice. */
let button = null;
function tap(box, state) {
  if (state === "waiting" && !button) {
    button = Object.assign(document.createElement("button"), { type: "button", className: "tap", textContent: data.tap });
    button.addEventListener("click", () => {
      const shown = [...box.querySelectorAll("iframe")].find((each) => each.clientWidth); // (it stands over the live window until that shows the same)
      if (shown) { const cover = shown.cloneNode(); cover.classList.add("act", "cover"); box.append(cover); }
      button.disabled = true;
      button.textContent = data.opening;
      void inside.gallery.start();
    }, { once: true });
    box.after(button);
    stand();
  } else if (state === "ready" || state === "failed") { button?.remove(); button = null; }
}
// The words first, then the window's engine, which sees to it that the still comes before the window.
void Promise.race([new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve))), new Promise((resolve) => setTimeout(resolve, 500))]).then(load); // (a page in a tab behind draws nothing)

// ---------- the other language keeps the place ----------
const language = document.querySelector(".bar-language");
for (const name of ["pointerdown", "click", "focus", "mouseenter"]) language.addEventListener(name, () => { language.href = data.other + scene.place; });

// ---------- the visitor's own system first ----------
const ORDER = { windows: ["windows", "silicon", "intel"], silicon: ["silicon", "intel", "windows"], intel: ["intel", "silicon", "windows"] }; // on a Mac the other Mac comes second
async function system() {
  const about = navigator.userAgentData;
  const name = about?.platform || navigator.userAgent;
  if (about?.mobile || /Android|iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return "none";
  if (/Win/i.test(name)) return "windows";
  if (!/mac/i.test(name)) return "none";
  const more = await about?.getHighEntropyValues?.(["architecture"]).catch(() => null);
  return more?.architecture === "x86" ? "intel" : "silicon"; // (Safari does not say; most are Apple's)
}
void system().then((mine) => {
  root.dataset.system = mine;
  const [own, list] = [document.querySelector(".own"), document.querySelector(".builds")];
  const order = ORDER[mine] ?? ORDER.windows;
  const all = [...document.querySelectorAll(".build")].sort((a, b) => order.indexOf(a.dataset.system) - order.indexOf(b.dataset.system));
  const had = document.activeElement;
  own.replaceChildren(...(mine in ORDER ? all.splice(0, 1) : [])); // (a phone, Linux: none of the three claims to be the visitor's)
  list.replaceChildren(...all.map((each) => { const row = document.createElement("li"); row.append(each); return row; }));
  for (const each of document.querySelectorAll(".build")) { each.classList.toggle("button", own.contains(each)); each.classList.toggle("quiet", !own.contains(each)); }
  if (had?.matches(".build")) had.focus({ preventScroll: true });
});

// ---------- the closing's sentence names the skill: its column says where it is ----------
document.querySelector('.end-words a').addEventListener("click", () => {
  const way = document.getElementById("skill");
  way.removeAttribute("data-led");
  void way.offsetWidth; // (once more from its beginning)
  way.setAttribute("data-led", "");
});

// ---------- a command to copy ----------
const heard = Object.assign(document.createElement("p"), { className: "unseen", role: "status" });
document.body.append(heard);
let last = null;
for (const el of document.querySelectorAll(".copy")) {
  el.querySelectorAll(".row").forEach((row, i) => row.style.setProperty("--i", i));
  const words = [...el.querySelectorAll(".row")].map((row) => row.textContent).join("\n");
  let timer = 0;
  const done = () => {
    if (last && last !== el) last.removeAttribute("data-done"); // one at a time says it: the clipboard holds one
    last = el;
    el.removeAttribute("data-done");
    void el.offsetWidth; // (once more from its beginning)
    el.setAttribute("data-done", "");
    heard.textContent = "";
    requestAnimationFrame(() => { heard.textContent = data.copied; });
    clearTimeout(timer);
    timer = setTimeout(() => el.removeAttribute("data-done"), 2000);
  };
  el.querySelector("button").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(words); } catch { // (no leave to the clipboard: the old way, and where that fails too the words are marked, to be copied by hand)
      const range = document.createRange();
      range.selectNodeContents(el.querySelector("code"));
      const chosen = getSelection();
      chosen.removeAllRanges();
      chosen.addRange(range);
      if (!document.execCommand("copy")) return;
      chosen.removeAllRanges();
    }
    done();
  });
}
