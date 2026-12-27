// The real Gallery in an element of a static page. The whole of what a page asks of it:
//
//   import { mount } from ".../gallery.js"
//   const gallery = mount(box, { language: "en" | "zh", theme: null | "light" | "dark", start: "auto" | "load" | "tap", scale: 1, below: 0, wear, say })
//
// `box` is an element with a size; the page may have the first frame in it already, so that it is there before any script
// (<iframe class="gallery-first" src=".../first.en.wide.html">; several, one of them shown by the page's own media queries), else it is put
// there. The live window comes in under it, and takes its place once one can type in it; what the visitor pressed and typed until then goes
// with it.
//
//   gallery.ready            a promise: resolves once one can type; rejects ({ why: "blocked" | "failed" }) where that will not be
//   gallery.state            "waiting" (start: "tap"), "starting", "ready", "failed"; on the box too, data-state
//   gallery.start()          the visitor's hand on it (start: "tap"); returns `ready`
//   gallery.acts             what the window plays as the page is scrolled: names, enter(name, { play, signal }), leave(name), beats(name) (./acts.mjs)
//   gallery.agent.asks()     what the sample's Agent can be asked for in the act "agent", on top of what it has done: [{ id, words }]
//   gallery.agent.ask(id)    it does that, in the file as it is by then, whatever the visitor is typing, and the page glides to where it is: a promise of { says, lines, added,
//                            removed }, its answer, the lines it changed and the two numbers of the bar under the document. What was taken back can be asked for again; what is
//                            there already is said to be. A window that waits for a hand (start: "tap") is started by it
//   gallery.agent.file()     the file it writes, by the name it has now
//   gallery.scale(size)      how large Gallery is drawn: .9 lays a box 1116 px wide out as a window of 1240 (mount's `scale`)
//   gallery.below(px)        how much of the box's foot is out of sight, under the screen's edge, in px of the page (mount's `below`): the documents end above it, and so does
//                            what stands at a window's foot, menus, dialogs, the bar of an Agent's change
//   gallery.read(file)       a promise of a file's text; `file` is "<folder>/<name>", the folder as the sidebar calls it, as gallery.files() lists them
//   gallery.write(file, text)  as another program writes it: an Agent's change
//   gallery.files()          a promise of the files' names
//   gallery.open(file)       opens it in the window (a document or a table; not a picture)
//   gallery.press({ x, y })  the visitor's press at this place of the box, done in the window: one made while a picture of the page's own stood there
//   gallery.theme(name)      "light", "dark", null (the system's)
//   gallery.language(name)   the window in another language: its sample is another, so it starts over
//   gallery.reset()          the sample as it was, in place; a promise as `ready`
//   gallery.on(name, run)    returns what ends it. "ready"; "opened" { file, kind } (the window shows another file now: kind "markdown", "table",
//                            "document", "text", "picture", or "home", whose file is null; told of the first frame too, and of one shown anew: reset(), language());
//                            "beat" { act, beat, at } (a moment of an act: ./acts.mjs); "changed" { file, by: "visitor" | "agent" | "gallery" (its own marks), text };
//                            "renamed" { file, to }; "waiting" { file, counts } (an Agent's change shown, to be kept or taken back); "accepted" { file };
//                            "reverted" { file }; "conflicts" { file, count } (how many places wait for the visitor to choose, told when that changes);
//                            "theme" { name } (chosen in the window: "light", "dark", null for the system's); "absent" { what } (something that needs Gallery on the
//                            computer was asked for); "active" { inside } (the wheel and the keys are the window's); "hand" { file, typed } (the visitor's own hand
//                            pressed or typed in the window, `file` shown); "failed" { why, words }; "typed" (the first letter)
//   gallery.close()          takes it away
//
// `wear(document)`: what the page around the window does to the workbench's own page (not a document's), told of each as it begins, before anything of it is drawn.
// `say(words)`: where the one line goes that a visitor is told when the window cannot be live (null: nothing to say); a line over the
// window's foot by default. gallery.tested: whether editing in this browser is one Gallery is tested in (Chrome, Edge, Safari on a Mac).
/* global BASE, SAMPLE, SAMPLE_FILES, KEYS, EARLY, AHEAD, FIRST, UNPACK */
import { createActs } from "./acts.mjs";
import { createCarry, placeOf, pressOn } from "./carry.mjs";
import { createHold } from "./hold.mjs";
import { createKeep } from "./keep.mjs";
import { STYLE as POINTER } from "./pointer.mjs";
import { FRAME, createShown } from "./shown.mjs";
import { STYLE as CARET } from "./typist.mjs";
import { words } from "./words.mjs";

const ROOT = new URL(".", import.meta.url).pathname; // BASE + g/<id>/
const STORE = `gallery-${ROOT.split("/").at(-2)}`; // the browser's cache of this build's files (./sw.mjs)
/** The sample, by language: { folder (its path), name (as the sidebar calls it), open (the document it starts with), outline (whether that has its 目录 open), recent (the blocks the "/" menu
 * puts first), acts (./acts.mjs) }: src/site/samples/<sample>/<language>/agent.json. */
const SAMPLES = SAMPLE_FILES;
const SIDEBAR = JSON.stringify({ expanded: true, width: 216 }); // as narrow as Gallery lets one drag it
/** The windows a first frame was made for (src/site/first.mjs): the one for a box of this size. */
const sizeOf = ({ clientWidth, clientHeight }, scale = 1) => (clientWidth / scale <= 600 ? "phone" : clientHeight / scale < 580 ? "laptop" : "wide");
/** Whether this browser draws a page in a frame smaller by `zoom`, as its own zoom does: whole pixels, sharp lines (Chrome 128; elsewhere by a transform). */
const zooms = () => {
  const probe = Object.assign(document.createElement("iframe"), { ariaHidden: "true", tabIndex: -1 });
  probe.style.cssText = "position:absolute;visibility:hidden;width:100px;height:10px;border:0;padding:0;zoom:.5";
  document.body.append(probe);
  void probe.offsetWidth; // (a frame just put in the page has its size once that is laid out)
  const wide = probe.contentWindow?.innerWidth > 75;
  probe.remove();
  return wide;
};

// The windows of the site's page that are live, by their id: what ./shim.mjs asks for in each of Gallery's pages.
const lives = (window.galleryLive ??= new Map());
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const once = (target, name) => new Promise((resolve) => target.addEventListener(name, resolve, { once: true }));

/** Whether Gallery's editor is tested in this browser (src/workbench/app/App.tsx supportsEditing says the same of itself). */
function isTested() {
  const brands = navigator.userAgentData?.brands;
  if (brands?.length) return brands.some(({ brand }) => brand === "Chromium");
  const agent = navigator.userAgent;
  return /\b(Chrome|Chromium|Edg)\//.test(agent) || (/Macintosh.*Version\/[\d.]+ Safari\//.test(agent) && navigator.maxTouchPoints < 2);
}
const STYLE = `
.gallery-box { position: relative; }
.gallery-box > iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; color-scheme: normal; zoom: var(--gallery-scale, 1); }
.gallery-box[data-drawn=transform] > iframe { zoom: 1; inset: 0 auto auto 0; width: calc(100% / var(--gallery-scale)); height: calc(100% / var(--gallery-scale)); transform: scale(var(--gallery-scale)); transform-origin: 0 0; }
.gallery-box > iframe:fullscreen { zoom: 1; }
.gallery-box > .gallery-live { z-index: 0; }
.gallery-box > .gallery-first { z-index: 1; }
.gallery-box > .gallery-said { position: absolute; z-index: 2; left: 50%; bottom: 16px; transform: translateX(-50%); box-sizing: border-box; width: max-content; max-width: calc(100% - 32px); margin: 0; padding: 8px 12px; border-radius: 8px; font: 13px/1.5 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif; color: #fff; background: #2f2f2f; }
.gallery-box > .gallery-said:empty { display: none; }${POINTER}${CARET}`;

/** The service worker, at work for this page too: a promise of it. */
async function carrier() {
  const { serviceWorker: container } = navigator;
  const registration = await container.register(`${BASE}sw.js`, { scope: BASE });
  const worker = registration.active ?? registration.waiting ?? registration.installing;
  while (worker.state !== "activated" && worker.state !== "redundant") await once(worker, "statechange");
  if (!container.controller) await Promise.race([once(container, "controllerchange"), wait(1000)]);
  return worker;
}
const SILENT = 30000; // ms without a byte of a pack: its files are asked for by themselves
let incoming = null; // the pack the window waits for: when it was asked for, how much of it has come (of 1)
/** Brings `files`, which are the pack `pack` (src/site/packs.mjs), into the browser's cache by one answer, unpacked by a thread of its own; the service worker is told what is coming
 * and waits for it. A promise that `wanted` of them, all without it, are there; where they will not be, each is asked for by itself. Nothing is fetched where an earlier visit kept them. */
async function bring(pack, files, carried, wanted = files) {
  if (!files || !globalThis.caches) return;
  const tell = (type, files) => void carried.then((worker) => worker.postMessage({ type, files: files.map((file) => `${ROOT}${file}`) })).catch(() => {});
  tell("gallery-coming", files);
  const mine = (incoming ??= { since: performance.now(), part: 0 });
  const text = URL.createObjectURL(new Blob([UNPACK], { type: "text/javascript" }));
  const thread = new Worker(text);
  const left = new Set(files);
  await new Promise((resolve) => {
    let silent = 0;
    const heard = () => { clearTimeout(silent); silent = setTimeout(() => end(`nothing of ${pack} for ${SILENT / 1000} s`), SILENT); };
    const end = (why) => { clearTimeout(silent); if (why) console.warn("Gallery:", why); if (left.size) tell("gallery-come", [...left]); thread.terminate(); URL.revokeObjectURL(text); resolve(); };
    thread.onerror = (event) => end(event.message);
    heard();
    void caches.match(`${ROOT}${wanted[0]}`, { cacheName: STORE }).then((kept) => { if (kept) end(); }, () => {}); // (the thread asks the same: whichever hears it first, this page being busy with its first pictures)
    thread.onmessage = ({ data }) => {
      heard();
      if (data.part) return void (mine.part = data.part);
      if (!data.file) return end(data.failed);
      left.delete(data.file);
      tell("gallery-come", [data.file]);
      if (!wanted.some((file) => left.has(file))) resolve();
    };
    thread.postMessage({ url: new URL(`${ROOT}${pack}`, location.href).href, store: STORE, root: new URL(ROOT, location.href).href, wanted: wanted[0] });
  });
}
/** The server and the pages' way to it, for one live window. */
function begin({ sid, language, tell, carried: worker, ...ours }) {
  const server = new Worker(`${ROOT}server.js`, { type: "module" });
  const up = new Promise((resolve, reject) => {
    server.onmessage = ({ data }) => (data.event ? tell(data.event, data) : data.failed ? reject(new Error(data.failed)) : resolve(data.marks));
    server.onerror = (event) => reject(new Error(event.message ?? "the server did not start"));
  });
  up.catch(() => {});
  const { port1: port, port2 } = new MessageChannel();
  server.postMessage({ port: port2 }, [port2]);
  server.postMessage({ base: BASE, root: ROOT, sid, language, disk: `disk.${language}.json` });
  const waiting = new Map();
  let serial = 0;
  port.onmessage = ({ data }) => waiting.get(data.id)?.(data);
  const hand = (op, asked) => new Promise((resolve, reject) => {
    const id = ++serial;
    waiting.set(id, ({ answer, failed }) => { waiting.delete(id); if (failed) reject(new Error(failed)); else resolve(answer); });
    port.postMessage({ id, op, ...asked });
  });
  lives.set(sid, {
    ...ours,
    stream(url, { head, part, end }) {
      const id = ++serial;
      waiting.set(id, (said) => { if (said.head) head(said.head); if (said.part) part(said.part); if (said.end || said.failed) { waiting.delete(id); end(); } });
      port.postMessage({ id, url, stream: true, headers: { accept: "text/event-stream" } });
      return () => { waiting.delete(id); port.postMessage({ id, abort: true }); };
    },
  });
  const give = (worker) => {
    const { port1, port2: theirs } = new MessageChannel();
    server.postMessage({ port: port1 }, [port1]);
    worker.postMessage({ type: "gallery-port", sid, root: ROOT }, [theirs]);
  };
  const asked = ({ data, source }) => { if (data?.type === "gallery-port-please" && (data.sid === sid || data.sid === "any")) give(source); };
  navigator.serviceWorker.addEventListener("message", asked);
  navigator.serviceWorker.startMessages?.();
  const carried = worker.then((worker) => { give(worker); return worker; });
  carried.catch(() => {});
  return { up, hand, carried, end() { navigator.serviceWorker.removeEventListener("message", asked); server.terminate(); port.close(); lives.delete(sid); } };
}

export function mount(box, { sample = SAMPLE, language: spoken = "en", theme: look = null, start = "auto", wear = () => {}, say = null, scale = 1, below = 0 } = {}) {
  if (sample !== SAMPLE) throw new Error(`no sample "${sample}" on this site: "${SAMPLE}"`);
  let language = spoken in SAMPLES ? spoken : Object.keys(SAMPLES)[0];
  let theme = look;
  let state = "";
  let life = null; // { sid, keep, own (begin's), frame, over }
  let open = SAMPLES[language].open; // that document, by the name it has now
  const heard = new Map();
  const emit = (name, said = {}) => { for (const run of [...(heard.get(name) ?? [])]) try { run(said); } catch (error) { console.error(error); } };
  const become = (name) => { state = name; box.dataset.state = name; };
  const tested = isTested();

  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.append(style);
  box.classList.add("gallery-box");
  let small = 1; // how large the window is drawn
  let hidden = below; // how much of its foot is under the screen's edge, in px of the page
  const draw = (size) => { if (size === small) return; small = size; box.style.setProperty("--gallery-scale", size); box.dataset.drawn ??= zooms() ? "zoom" : "transform"; };
  draw(scale);
  // (Gallery's presentation, and a picture shown as large as the screen, have all of the screen: nothing is cut of them, and they are drawn as large as Gallery's are.)
  const whole = () => Boolean(document.fullscreenElement && document.fullscreenElement === life?.frame);
  const cut = () => (whole() ? 0 : hidden / small); // that in the window's own px
  const cutIn = (view) => view?.document?.documentElement?.style.setProperty("--site-below", `${cut()}px`);
  const line = say ? null : Object.assign(document.createElement("p"), { className: "gallery-said" });
  line?.setAttribute("role", "status");
  if (line) box.append(line);
  const speak = say ?? ((text) => { line.textContent = text ?? ""; });
  const hold = createHold(box, {
    changed: (inside) => emit("active", { inside }),
    taken: (event) => gallery.acts.yield(event),
    hand: (view, typed) => { if (state !== "ready") return; gallery.acts.touched(view, typed); emit("hand", { file: shown.now?.file ?? null, typed }); },
  });
  const shown = createShown({ emit, where: async (address) => { const found = await life?.own?.hand("shown", { address }); return found && { ...found, file: found.file && nameOf(found.file) }; } });

  // ---------- the first frame ----------

  // (The page may have two, the one for a phone or the other out of sight: the one that shows.)
  const stills = [...box.querySelectorAll(":scope > iframe.gallery-first")];
  let still = stills.find((each) => each.getClientRects().length) ?? null;
  for (const each of stills) if (each !== still) each.remove();
  const firstFile = () => `${ROOT}first.${language}.${sizeOf(box, small)}.html`;
  let carry = null;
  let wake; // (start: "tap") the visitor's first hand on it
  const woken = new Promise((resolve) => { wake = resolve; });
  const loaded = async (frame) => {
    const done = () => { try { return frame.contentDocument?.readyState === "complete" && frame.contentDocument.URL !== "about:blank" && (frame.contentDocument.querySelector("iframe[data-first-page]")?.contentDocument?.querySelector("main") ?? null) !== null; } catch { return false; } };
    for (let tries = 0; !done() && tries < 400; tries++) await wait(25);
    return done();
  };
  const paint = (frame, name) => {
    const work = frame?.contentDocument;
    const page = work?.querySelector("iframe[data-first-page]")?.contentDocument;
    for (const [each, attribute] of [[work, "data-theme"], [page, "data-doc-theme"]]) if (each?.documentElement) name ? each.documentElement.setAttribute(attribute, name) : each.documentElement.removeAttribute(attribute);
  };
  /** The first frame, over whatever is there. */
  const showStill = async () => {
    const had = still;
    if (!had || had.dataset.used) {
      const next = Object.assign(document.createElement("iframe"), { className: "gallery-first", title: words[language].title });
      next.style.visibility = "hidden";
      next.src = firstFile();
      box.append(next);
      await loaded(next);
      paint(next, theme);
      next.style.visibility = "";
      had?.remove();
      still = next;
    } else if (await loaded(had)) paint(had, theme);
    still.dataset.used = "true";
    cutIn(still.contentWindow);
    if (!still.contentDocument?.querySelector("iframe[data-first-page]")) return;
    hold.enter(still.contentWindow);
    const page = still.contentDocument.querySelector("iframe[data-first-page]");
    hold.enter(page.contentWindow);
    shown.still(still, { file: page.contentDocument.documentElement.dataset.firstFile, kind: "document" });
    carry = createCarry(still, { typed: () => emit("typed"), pressed: () => { if (state === "waiting") wake(); } });
  };

  // ---------- the live window ----------

  /** What a live window has once one can type in it: { work, doc }, or null. */
  const typable = (frame) => {
    const work = frame.contentDocument;
    const page = work?.querySelector(FRAME);
    const doc = page?.contentDocument;
    const root = doc?.documentElement;
    if (!root?.hasAttribute("data-doc-drawn") || !doc.querySelector("main [data-ge-block][contenteditable='true']")) return null;
    if ([...doc.querySelectorAll("main [data-doc-chart]")].some((chart) => !chart.querySelector("svg"))) return null;
    return { work, doc, frame };
  };
  let carried = null; // the service worker (carrier)
  const started = new Map(); // language -> what the window starts with has been fetched: a promise
  /** Asks for both, once: before the still is there, where the window is to come by itself. */
  const fetching = () => {
    if (!navigator.serviceWorker || !window.Worker) return null;
    if (!carried) (carried = carrier()).catch(() => {});
    if (!started.has(language)) started.set(language, bring(`start.${language}.zst`, EARLY?.[language], carried, ["server.js", `disk.${language}.json`]).catch(() => {})); // (what is wrong with the line the worker says)
    return started.get(language);
  };
  const live = async () => {
    const wrote = (key, value) => {
      if (key !== KEYS.theme || mine.over) return;
      theme = /dark/.test(value) ? "dark" : /light/.test(value) ? "light" : null;
      paint(still, theme);
      emit("theme", { name: theme });
    };
    const mine = { sid: Math.random().toString(36).slice(2, 10), keep: createKeep({ wrote }), hands: { tell: async () => ({ ok: false }), scene: (change) => change(), staged: () => false }, over: false };
    life = mine;
    ({ open } = SAMPLES[language]);
    become("starting");
    const marks = (gallery.marks = {});
    const mark = (name) => { marks[name] = performance.now(); performance.mark(`gallery ${name}`); }; // (seen in a browser's own look at how a page comes up)
    mark("begun");
    if (!navigator.serviceWorker || !window.Worker) throw Object.assign(new Error("no service worker here"), { why: "blocked" });
    mine.keep.set(KEYS.language, language);
    mine.keep.set(KEYS.sidebar, SIDEBAR);
    gallery.recents();
    if (theme) mine.keep.set(KEYS.theme, JSON.stringify(theme));
    await fetching();
    await carried.catch(() => {}); // (the server's own file comes by it, out of the cache)
    mark("brought");
    if (mine.over) return;
    const go = (hash) => { if (mine.frame?.contentWindow) mine.frame.contentWindow.location.hash = hash; };
    const tell = (event, { event: _, file, to, gone, ...said }) => {
      if (mine.over) return;
      if (event === "renamed") { if (file === open) open = to; shown.renamed(nameOf(file), nameOf(to)); return void emit(event, { file: nameOf(file), to: nameOf(to) }); }
      emit(event, { ...(file ? { file: nameOf(file) } : {}), ...said });
      if (gone) shown.gone(nameOf(file));
    };
    const enter = (view) => { const work = view.parent === window; hold.enter(view); shown.enter(view, work); if (work) wear(view.document); };
    const work = (hands) => { mine.hands = hands; }; // (what the workbench's own page does for the site's: ./shim.mjs)
    try { mine.own = begin({ sid: mine.sid, language, carried, store: mine.keep.store, tell, go, enter, work, staged: () => mine.hands.staged(), below: cut, quiet: () => hold.quiet, playing: () => gallery.acts.hand, mouse: (view, event) => gallery.acts.mouse(view, event), gate: () => gallery.acts.gate }); } catch (error) { throw Object.assign(error, { why: "blocked" }); }
    const blocked = mine.own.carried.then(() => mark("carried"), (error) => { throw Object.assign(error, { why: "blocked" }); });
    const [server] = await Promise.all([mine.own.up, blocked]);
    marks.server = server;
    mark("up");
    const address = await mine.own.hand("address", { file: open });
    mark("address");
    if (SAMPLES[language].outline) mine.keep.set(KEYS.outline, JSON.stringify([address.slice(address.indexOf("~"))])); // (kept by the document's key, "~fp-…/<id>": src/shared/preferences.mjs)
    if (mine.over) return;
    const frame = (mine.frame = Object.assign(document.createElement("iframe"), { className: "gallery-live", title: words[language].title, name: mine.sid, inert: true }));
    frame.allow = "clipboard-read; clipboard-write; fullscreen";
    frame.src = `${BASE}live/${mine.sid}/${address}`;
    box.prepend(frame);
    let now = null;
    for (const from = performance.now(); !(now = typable(frame)); await wait(25)) {
      if (mine.over) return;
      if (performance.now() - from > 90000) throw new Error("the window did not come up");
    }
    mark("shown");
    await new Promise((resolve) => { const next = setTimeout(resolve, 100); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(next); resolve(); })); });
    // (The word "Saved" beside the document's name fades in as it comes; over the first frame, which has it, that would be a blink.)
    const calm = () => { const work = frame.contentDocument; return work.querySelector(".session-badge") && !work.getAnimations().some((each) => each.playState === "running" && Number.isFinite(each.effect?.getComputedTiming().endTime)); };
    for (const from = performance.now(); !calm() && performance.now() - from < 500; await wait(16));
    for (let tries = 0; carry?.busy && tries < 400; tries++) await wait(25); // a word being composed is ended first (asked last: one may begin at any moment)
    if (mine.over) return;
    // The change: in one task, so that no letter falls between the two.
    now = typable(frame) ?? now;
    box.setAttribute("data-swapping", "");
    frame.inert = false;
    let whole = true;
    try { whole = carry?.into(now) ?? true; } catch (error) { whole = false; console.warn("Gallery:", error); } // (what cannot be carried over keeps no window from coming up)
    if (still) { still.style.visibility = "hidden"; still.inert = true; }
    box.removeAttribute("data-swapping");
    mark("ready");
    shown.live(frame);
    if (!whole) console.warn("Gallery: not every word of the first frame was carried over");
    setTimeout(() => { if (still?.inert) { still.remove(); still = null; } }, 1000);
    become("ready");
    speak(tested ? null : words[language].untested);
    if (!tested) setTimeout(() => { if (state === "ready") speak(null); }, 15000);
    emit("ready");
    // What the acts will ask for (a table's page is a hundred small modules), before the visitor scrolls there.
    const fetched = bring(`acts.${language}.zst`, AHEAD?.[language], carried).catch(() => {});
    // For the next visit, once this one is at rest.
    (window.requestIdleCallback ?? ((run) => setTimeout(run, 1000)))(async () => {
      await fetched;
      const worker = await mine.own.carried;
      const files = performance.getEntriesByType("resource").map(({ name }) => new URL(name)).filter(({ origin, pathname }) => origin === location.origin && /^[gp]\/[^/]+\/./.test(pathname.slice(BASE.length)) && !pathname.endsWith(".zst")).map(({ pathname }) => pathname);
      (navigator.serviceWorker.controller ?? worker).postMessage({ type: "gallery-visited", files: [...new Set([...files, `${ROOT}gallery.js`])] });
    }, { timeout: 8000 });
  };
  const fail = (error) => {
    if (life) { life.over = true; life.own?.end(); life.frame?.remove(); }
    const why = error?.why ?? "failed";
    console.warn("Gallery:", error);
    carry?.stop();
    become("failed");
    speak(words[language][why]);
    emit("failed", { why, words: words[language][why] });
    throw Object.assign(new Error(words[language][why]), { why, cause: error });
  };
  const run = () => { const going = live().catch(fail); going.catch(() => {}); return going; };
  /** Shown again by Back as the browser kept it. Gallery's pages end much of themselves as they are left (they hear of no write after it),
   * so the window is loaded anew behind the kept one, from the same server: every word is there. */
  const again = async () => {
    const mine = life;
    if (state !== "ready" || !mine?.frame || mine.over) return;
    const old = mine.frame;
    const frame = Object.assign(document.createElement("iframe"), { className: "gallery-live", title: old.title, name: mine.sid, inert: true });
    frame.allow = old.allow;
    frame.src = `${BASE}live/${mine.sid}/${old.contentWindow.location.hash}`;
    old.inert = true; // (a word typed into it now would go with it)
    box.prepend(frame);
    // (Not every page is one to type in: Home, a table.)
    for (const from = performance.now(); !typable(frame) && !(performance.now() - from > 2000 && frame.contentDocument?.querySelector(".row")); await wait(25)) {
      if (mine.over) return;
      if (performance.now() - from > 15000) break;
    }
    await new Promise((resolve) => { const next = setTimeout(resolve, 100); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(next); resolve(); })); });
    if (mine.over) return;
    mine.frame = frame;
    frame.inert = false;
    old.remove();
    shown.live(frame);
  };
  const back = (event) => { if (event.persisted) gallery.ready = again().catch((error) => console.warn("Gallery:", error)); };
  addEventListener("pageshow", back);
  const filled = () => cutIn(life?.frame?.contentWindow);
  document.addEventListener("fullscreenchange", filled);

  const nameOf = (file) => { const { folder, name } = SAMPLES[language]; return file.startsWith(`${folder}/`) ? `${name}/${file.slice(folder.length + 1)}` : file; };
  const pathOf = (file) => { const { folder, name } = SAMPLES[language]; return file.startsWith(`${name}/`) ? `${folder}/${file.slice(name.length + 1)}` : file; };
  const hand = async (op, asked) => { await gallery.ready; return life.own.hand(op, asked); };
  const files = new Map(); // a document's page in the window, by its address -> its file
  const gallery = {
    ready: null,
    marks: {},
    tested,
    get state() { return state; },
    get shown() { return shown.now; }, // (the build's: src/site/first.mjs)
    /** About how many ms the window's files are still on their way, by how the line has done until now. */
    get coming() { if (!incoming || incoming.part === 1) return 0; const { since, part } = incoming; const gone = performance.now() - since; return part ? (gone / part) * (1 - part) : gone * 10; },
    start: () => { wake(); return gallery.ready; },
    read: (name) => hand("read", { file: pathOf(name) }),
    write: (name, text) => hand("write", { file: pathOf(name), text }),
    ask: (name, route, body = null) => hand("ask", { file: pathOf(name), route, body }),
    edit: (name, edit) => hand("edit", { file: pathOf(name), edit }),
    address: (name) => hand("address", { file: pathOf(name) }),
    /** The version Gallery keeps of a document that is `text` (null: none), and a file put back as `text` with no mark left on it. */
    versionOf: (name, text) => hand("version", { file: pathOf(name), text }),
    async restore(name, text) {
      await gallery.drop(name, /./); // (what its page was left with, words and place: the next one would look for them in the file)
      return hand("restore", { file: pathOf(name), text });
    },
    /** What the pages of a document keep under names `which` is true of, gone; words that are not in its file yet, unless said otherwise. */
    async drop(name, which = /:(pending|state|check|lost)(:|$)/) {
      const id = (await hand("address", { file: pathOf(name) }))?.split("/").at(-1);
      if (id) life.keep.drop((key) => key.includes(id) && which.test(key));
    },
    /** The live window's own two documents: { frame, work, page (the document's frame), doc } (null: not there); tell(page, command, asked): what the workbench may ask of a
     * document's page; scene(change): ./change.mjs. */
    get window() { const frame = life?.frame ?? null; const work = frame?.contentDocument ?? null; const page = work?.querySelector(FRAME) ?? null; return { frame, work, page, doc: page?.contentDocument ?? null, ...life?.hands }; },
    /** What Gallery's pages keep for the visit (their sessionStorage) as `key`; `value`: kept there now, null: no more. */
    kept(key, value) { if (value === undefined) return life.keep.get(key, "sessionStorage"); life.keep.set(key, value, "sessionStorage"); return value; },
    /** The blocks the "/" menu puts first, as the sample has them. */
    recents() { life.keep.set("gallery-edit:recent-types", JSON.stringify(SAMPLES[language].recent)); }, // (src/editor/page/slash-menu/index.mjs)
    get still() { return still; },
    hold,
    /** How much of the window's foot is out of sight, in px of the page: what stands at a window's foot stands that much higher. */
    below(px) { hidden = px; for (const frame of [still, life?.frame]) cutIn(frame?.contentWindow); },
    /** How large the window is drawn (mount's `scale`), where that changes with the page's width. */
    scale(size) { draw(size); gallery.below(hidden); },
    /** The sample's acts (agent.json `acts`): what the window plays as the page is scrolled (./acts.mjs). */
    acts: null,
    async files() {
      const { folder } = SAMPLES[language];
      return (await hand("list", { file: folder })).map((name) => nameOf(`${folder}/${name}`));
    },
    async open(name) {
      const address = await hand("address", { file: pathOf(name) });
      if (!address) throw new Error(`no file ${name}`);
      life.frame.contentWindow.location.hash = address;
    },
    async press({ x, y }) {
      const root = gallery.window.work.documentElement;
      for (const from = performance.now(); root.hasAttribute("data-site-scene") && performance.now() - from < 1000;) await new Promise((resolve) => setTimeout(resolve, 20)); // (what a change of the whole window holds takes no press: ./change.mjs)
      if (hold.inside) return; // (he has pressed again, in the window itself)
      const place = placeOf(gallery.window.work, { x: x / small, y: y / small });
      if (!place) return;
      const { element } = place;
      const [page, line] = [element.ownerDocument, element.closest("[contenteditable='true']")];
      if (document.activeElement === document.body) hold.in(); // (the keys and the wheel come with it, unless the visitor has the keys somewhere else by now)
      gallery.acts.yield({ target: element, type: "pointerdown" });
      pressOn(place);
      if (!line?.isConnected || !hold.inside) return;
      const at = page.caretPositionFromPoint?.(place.x, place.y);
      line.focus({ preventScroll: true });
      if (at && line.contains(at.offsetNode)) page.getSelection().collapse(at.offsetNode, at.offset);
    },
    /** The file a document's page of the window is of (null: none). */
    async fileOf(view) {
      const { pathname } = view.location;
      if (!files.has(pathname)) files.set(pathname, hand("named", { address: pathname }).then((file) => file && nameOf(file)));
      return files.get(pathname);
    },
    /** What waits in a file to be kept or taken back, as the bar under it counts it: { added, removed }. */
    waiting: (name) => hand("waiting", { file: pathOf(name) }),
    agent: {
      file: () => nameOf(open),
      asks: () => gallery.acts.asks(),
      async ask(id) { if (state === "waiting") wake(); await gallery.ready; return gallery.acts.ask(id); },
    },
    theme(name) {
      theme = name;
      paint(still, name);
      life?.keep.set(KEYS.theme, name ? JSON.stringify(name) : null);
    },
    language(name) { if (name === language || !(name in SAMPLES)) return gallery.ready; language = name; return gallery.reset(); },
    reset() {
      const old = life;
      if (old) old.over = true;
      if (state === "waiting") { delete still.dataset.used; still.dataset.used = "true"; return showStill(); }
      become("starting");
      gallery.acts.forget();
      carry = null;
      ({ open } = SAMPLES[language]);
      // The first frame over it at once (the sample as it was), the old window gone behind it, a new one made.
      const showing = (FIRST ? showStill() : Promise.resolve()).then(() => { old?.own?.end(); old?.frame?.remove(); hold.out(); });
      gallery.ready = showing.then(run);
      gallery.ready.catch(() => {});
      return gallery.ready;
    },
    on(name, run) { if (!heard.has(name)) heard.set(name, new Set()); heard.get(name).add(run); return () => heard.get(name).delete(run); },
    close() { removeEventListener("pageshow", back); document.removeEventListener("fullscreenchange", filled); gallery.acts.end(); if (life) { life.over = true; life.own?.end(); life.frame?.remove(); } still?.remove(); line?.remove(); style.remove(); box.classList.remove("gallery-box"); delete box.dataset.state; },
  };
  const tapped = start === "tap" || (start === "auto" && (navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType) || (matchMedia("(pointer: coarse)").matches && matchMedia("(max-width: 768px)").matches)));
  if (!FIRST) { still?.remove(); still = null; } // (a plain build has none)
  gallery.acts = createActs({ gallery, box, scale: () => small, emit, sample: () => ({ ...SAMPLES[language], first: SAMPLES[language].open.slice(SAMPLES[language].folder.length + 1) }), path: (name) => `${SAMPLES[language].name}/${name}` });
  if (!tapped || !FIRST) become("starting");
  const begun = FIRST ? showStill() : Promise.resolve();
  if (tapped && FIRST) {
    become("waiting");
    box.addEventListener("focusin", () => wake(), { once: true });
  }
  // (The first frame comes before the live window; what that is made of is on its way meanwhile.)
  if (!tapped && FIRST) void fetching();
  const readied = tapped && FIRST ? begun.then(() => woken).then(run) : Promise.race([begun, wait(1500)]).then(run);
  readied.catch(() => {});
  gallery.ready = readied;
  return gallery;
}
