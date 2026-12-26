// What the window plays as the site's page is scrolled: four short acts, every step of them made in the real product. Their files, their words and the
// Agent's changes are the sample's (src/site/samples/<sample>/<language>/agent.json, `acts`); how each is played stands here:
//
//   agent     { file, edits, asks, already, gone } an Agent's `edits` ([{ beat, edit }], ./edited.mjs) come in one after the other, each marked. `asks`: what may be asked for
//                                                  afterwards ([{ id, words, says, edit }]; `already`, `gone`: what is said where that is there by now, and where the file is
//                                                  not there any more)
//   write     { file, after, type, row }           a note half written: the words `type` under its heading `after`, "/", the menu of blocks open with `row` chosen
//   formats   { files, sort, cell }                files pressed in the sidebar one after the other; the last, a table, comes sorted by a column, and the options of one cell are opened
//   more      { file, beside, on }                 a file, then another drawn from the sidebar to the right half, then the box for a note opened beside the line `on` of the first
//
//   await acts.enter(name, { play, signal })   its file shown and played (play: false: its end at once). "ended"; "left" as `signal` says so or another act is
//                                              entered; "yours" when the visitor pressed or typed in the window meanwhile, or has put its file in the trash
//   await acts.leave(name)                     the window as it is before every act: the sample's first document, as it was
//   acts.beats(name)                           its moments, [{ beat, at: ms }], as they come about when nothing is slow; each told as it comes ("beat")
//
// What a person does is done by a hand (./pointer.mjs, ./typist.mjs), drawn but in "more"; an Agent has none. The visitor's own press or letter comes first: the
// play gives way in that very moment, and leaves the window as it stands at the act's end or as a person would have left it, never half way.
// Each act takes back what it wrote, once another file stands over it. A file the visitor changed is theirs from then on (`mine`): no act writes in it, and
// nothing puts it back.
import { createPointer } from "./pointer.mjs";
import { createTypist } from "./typist.mjs";

const rest = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const stop = () => { clearTimeout(ring); reject(signal.reason); };
  const ring = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  signal?.addEventListener("abort", stop, { once: true });
});
const until = async (test, most = 2000, signal = null) => { for (const from = performance.now(); performance.now() - from < most; await rest(12, signal)) { const got = test(); if (got) return got; } return null; };
/** `promise`, or `signal`'s end before it. */
const unless = (signal, promise) => new Promise((resolve, reject) => { if (signal?.aborted) return reject(signal.reason); signal?.addEventListener("abort", () => reject(signal.reason), { once: true }); promise.then(resolve, reject); });

/** The browser draws as fast as it can again: four frames running that came when they were due. (What a page just opened has to do yet would stop the first letters.) At most `most` ms. */
async function steady(signal, most = 900) {
  const from = performance.now();
  for (let [last, good] = [from, 0]; good < 4 && last - from < most; ) {
    await new Promise((resolve) => { const late = setTimeout(resolve, 60); requestAnimationFrame(() => { clearTimeout(late); resolve(); }); });
    if (signal?.aborted) throw signal.reason;
    const now = performance.now();
    good = now - last < 34 ? good + 1 : 0;
    last = now;
  }
}

/** The moments of each act and when they come (ms), when nothing is slow. */
const BEATS = {
  agent: { start: 0, lead: 600, diagram: 1300, end: 1700 },
  write: { start: 0, typing: 680, menu: 2950, end: 3960 },
  formats: { start: 0, code: 650, log: 1870, table: 3080, options: 4160, end: 4320 },
  more: { start: 0, trip: 360, drag: 1270, beside: 2720, button: 3850, note: 4830, end: 5040 },
};
const WRITING = 370; // ms from an Agent's write to its words in the page
const LOOK = 1000; // ms a file stands there before the act goes on
const FRAMES = ".report-pane .report-view > iframe.report-frame:not([data-pending]):not([data-warm]):not([data-site-going])";
const OVER = ".modal, .menu, .pref-overlay, .ag-overlay, .xf-overlay, .icon-picker-frame"; // what the visitor may have left open over the window

// A file's text without what an act does to it, and without the marks Gallery gives a block that is typed in: with another one than before, somebody else has been at it.
const line = (text) => text.replace(/ data-block-id="[^"]*"/g, "").replace(/\s+/g, " ").trim();
/** `text` without `words` typed after `after`, however far they came. */
const untyped = (text, after, words) => {
  for (let far = words.length; far > 0; far--) { const at = text.indexOf(after + words.slice(0, far)); if (at !== -1) return text.slice(0, at + after.length) + text.slice(at + after.length + far); }
  return text;
};
const BARE = {
  write: (text, { after, type }) => line(untyped(line(text), `${after} `, type).replace(/ ?\/ ?$/, "")),
  agent: (text, { edits, asks = [] }) => [...edits, ...asks].flatMap(({ edit }) => edit).reduce((words, { find, to }) => words.replace(line(to), () => line(find)), line(text)),
};

export function createActs({ gallery, box, scale, sample, path: pathIn, emit }) {
  const mine = new Set(); // the visitor's files
  const was = new Map(); // file -> { text: as it was before an act wrote in it, bare(text): that without the act's doing }
  const names = new Map(); // file -> the name it has now
  let kept = null; // the files the visitor had side by side as they left the act "more", where those are not its own two
  let run = null; // the act the window is in: { name, state: "waiting" | "playing" | "ended" | "yours" | "left", from, control, … }
  let latest = null; // the act asked for last: it may still wait for the one before to be tidied up
  let chain = Promise.resolve(); // one act is tidied up before the next begins
  const work = () => gallery.window.work;
  const frames = () => [...(work()?.querySelectorAll(FRAMES) ?? [])];
  const doc = () => frames()[0]?.contentDocument ?? null;
  const path = (name) => names.get(pathIn(name)) ?? pathIn(name);
  const of = (name) => sample().acts?.[name] ?? (() => { throw new Error(`no act "${name}"`); })();
  const hand = createPointer(box, { work: () => work()?.defaultView, scale });
  let mouse = null; // where the visitor's own was last over the window, in the workbench's px
  /** The hand has gone, and the visitor's mouse is the pages' again: they are told where it rests, for it may not move by itself (over a line of text the button for a note comes, as anywhere in Gallery). */
  const theirs = () => { if (mouse && box.matches(":hover")) hand.visitor(mouse); };
  const typist = createTypist(box, { page: () => frames()[0], scale });
  const say = (beat) => { if (run && !run.said.includes(beat)) { run.said.push(beat); emit("beat", { act: run.name, beat, at: Math.round(performance.now() - run.from) }); } };

  // ---------- whose a file is ----------

  let naming = Promise.resolve(); // (which file a page is of is asked)
  gallery.on("typed", () => mine.add(path(sample().acts.agent.file))); // (into the first frame)
  gallery.on("renamed", ({ file, to }) => {
    for (const [name, now] of [...names, [file, file]]) if (now === file) names.set(name, to);
    if (mine.delete(file)) mine.add(to);
    if (was.has(file)) { was.set(to, was.get(file)); was.delete(file); }
    kept = kept?.map((each) => (each === file ? to : each)) ?? null;
  });
  /** Act `run` is about to write in `file`. (Its page is not kept once another file is shown: src/workbench/app/features/report/ReportView.tsx keepsPage. It would take the
   * act's words that go for words of the reader's that somebody took.) */
  async function remember(run, file) {
    if (!was.has(file)) was.set(file, { text: await gallery.read(file), bare: (text) => BARE[run.name](text, of(run.name)) });
    frames()[0]?.setAttribute("data-hand", "");
  }
  /** What waits in a document's page written to its file (as before it is closed; Ctrl+S would say so aloud). */
  const saved = (page) => gallery.window.tell(page, "prepare-close", { hold: true });
  /** The page in `frame` shows something else than it did, a moment later than it was asked to; or Gallery has loaded it anew for that. */
  const changes = (frame) => {
    const page = frame.contentDocument;
    let seen = false;
    const watch = new page.defaultView.MutationObserver(() => (seen = true));
    watch.observe(page.querySelector("main") ?? page.body, { childList: true, subtree: true, characterData: true }); // (a table's page has no main)
    return until(() => seen || !frame.isConnected || frame.contentDocument !== page, 1200).then(() => { watch.disconnect(); return rest(16); });
  };
  /** `file` as it was before the acts, with no mark left on it; a file somebody else has been at stays as it is. */
  async function restore(file) {
    await naming;
    if (!was.has(file)) return;
    const { text, bare } = was.get(file);
    const page = shows(file) ? frames()[0] : null;
    if (page) await saved(page);
    const now = await gallery.read(file).catch(() => null);
    if (now === null || bare(now) !== bare(text)) mine.add(file);
    if (!mine.has(file) && now !== text) {
      const version = page && gallery.shown.kind !== "table" && (await gallery.versionOf(file, text)); // (a table's page takes none)
      const seen = page && changes(page);
      if (version && (await gallery.window.tell(page, "restore-version", { version })).ok) { await gallery.drop(file); await seen; } else await gallery.restore(file, text);
    }
    was.delete(file);
  }

  // ---------- files ----------

  let asked = null; // the file an act asked for last: it may still be on its way, the one before it shown
  const shows = (file) => gallery.shown?.file === file;
  const opened = (file, signal) => until(() => shows(file) && asked === file, 6000, signal);
  /** What `change()` does to the window, shown as one soft change of all of it (./change.mjs). */
  const scene = (change) => gallery.window.scene(change);
  const panes = () => [...(work()?.querySelectorAll(".report-pane") ?? [])];
  /** Two side by side: the right one closed, each of its tabs by its own button. (A note's box an act left open goes too.) */
  async function alone(signal) {
    unpose();
    const tabs = () => [...work().querySelectorAll('.report-pane[data-pane="b"] .doc-tab-close')];
    for (let left = tabs(); left.length && panes().length > 1; left = tabs()) {
      left[0].click();
      if (!(await until(() => panes().length < 2 || tabs().length < left.length, 2500, signal))) return;
    }
  }
  async function open(name, signal) {
    const file = path(name);
    const there = shows(file) && (asked === null || asked === file);
    asked = file;
    const go = async () => { await alone(signal); if (!there) { await unless(signal, gallery.open(file)); await opened(file, signal); } };
    if (panes().length > 1 || (!there && menuOpen())) await scene(go); else if (!there) await go();
  }
  /** (An open menu of blocks, a cell's options, a note's box go with their page, in a scene: Gallery closes it as the page is left, and the bare "/" would stand there until the next one comes.) */
  const menuOpen = () => Boolean(doc()?.querySelector(".ge-pop, .picker, .ge-note-card"));
  /** What the act before left over the page (its "/" and the menu of it, a note's empty box, the right half) gone softly, for an act whose first step is taken on that page: the hand would go
   * through the menu, and the bare "/" stand there as it presses. (Two halves become one in a scene; of a page that stays as it is only what goes fades.) */
  async function settled(run) {
    if (panes().length > 1) return scene(async () => { await alone(run.signal); await rest(30, run.signal); });
    const going = (run.over?.isConnected ? [...doc().querySelectorAll(".ge-pop, .ge-slash"), run.over] : [posed?.querySelector(".ge-note-card")]).filter(Boolean);
    if (!going.length) return;
    const fades = still() ? [] : going.map((each) => each.animate({ opacity: [1, 0] }, { duration: 130, easing: "ease-out", fill: "forwards" }));
    try { if (fades.length) await rest(140, run.signal); } finally {
      unslash(run.over);
      unpose();
      for (const each of fades) each.cancel();
      if (fades.length && run.over?.isConnected) run.over.animate({ opacity: [0, 1] }, { duration: 160, easing: "ease-out" });
    }
  }
  /** The menu that stands at the "/" of an act (`menu`: that line) closed, and the "/" gone with it. */
  function unslash(menu) {
    if (!menu?.isConnected || menu.textContent.trim() !== "/") return;
    typist.key("Escape");
    typist.at(menu);
    doc().execCommand("delete");
  }
  /** File `name` shown as it was before the acts; where it is shown with what an act did to it, one soft change. */
  async function afresh(name, signal) {
    const file = path(name);
    if (shows(file) && was.has(file) && panes().length < 2) return scene(() => restore(file));
    await open(name, signal);
    await restore(file);
  }
  /** `file` opened in the right half, as by Alt and a press on its row. */
  async function openBeside(file, signal) {
    const at = row(file);
    if (!seen(at)) return;
    const view = work().defaultView;
    at.dispatchEvent(new view.MouseEvent("click", { bubbles: true, cancelable: true, view, altKey: true }));
    await until(both, 1500, signal);
  }
  const both = () => frames().length === 2 && frames().every(({ contentDocument: page }) => page?.readyState === "complete" && page.body?.innerText.trim());
  let putting = Promise.resolve(); // the file that is just being put back: nothing else begins with it meanwhile
  /** Every file but those of `but` put back behind act `mine`, once another stands over them. Where the next act is asked for before that is done, what is left is that one's to put back:
   * it may have begun to write in one of them. */
  async function tidy(mine, but = []) {
    const left = () => (latest === mine ? [...was.keys()].find((file) => !but.includes(file)) : null);
    if (!left()) return;
    await until(() => latest !== mine || !work()?.querySelector("[data-site-going]"), 1500);
    for (let file = left(); file; file = left()) await (putting = restore(file));
  }
  const there = async (names) => { const all = await gallery.files(); return names.filter((name) => all.includes(path(name))); };
  /** The block that says `words`, once it can be typed in. */
  const typable = (words, signal) => until(() => { const found = block(words); return found?.isContentEditable && found; }, 3000, signal);
  const block = (words) => [...(doc()?.querySelectorAll("main [data-ge-block]") ?? [])].findLast((each) => each.textContent.trim() === words) ?? null;
  const row = (file) => work()?.querySelector(`.row[data-path="${CSS.escape(file.slice(file.indexOf("/") + 1))}"]`) ?? null;
  /** Whether `element` stands in the part of the window that is seen. */
  const seen = (element) => { const { top, bottom, right, width } = element?.getBoundingClientRect() ?? {}; return width > 0 && right > 0 && top >= 0 && bottom <= work().defaultView.innerHeight; };
  /** The sidebar as an act needs it for file `name`: shown, and its files in it. (The visitor may have folded the one or the other; on a phone it is no part of the picture.) */
  async function unfold(name, signal) {
    const folded = [work().querySelector(".app.peekable #tbMenu"), work().querySelector('.section[data-folder] .sec-toggle[aria-expanded="false"]')].filter(Boolean);
    for (const each of folded) hand.tap(each);
    if (folded.length) await until(() => seen(row(path(name))), 600, signal);
  }
  /** What the visitor left open over the window (a menu, a dialog) closed, as Escape closes it. */
  async function clear() {
    for (let tries = 0; tries < 3; tries++) {
      const over = work()?.querySelector(OVER);
      if (!over) return;
      const { KeyboardEvent } = work().defaultView;
      over.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
      await rest(60);
    }
  }

  /** The words of a piece of a file, tag after tag. */
  const wordsOf = (text) => text.replace(/<[^>]*>/g, "\n").split("\n").map((each) => each.trim()).filter(Boolean);
  /** What an Agent's `edit` left in the document shown, scrolled to where it is seen: the page glides there, unless it is in sight. */
  function show(edit) {
    const page = doc();
    const all = [...(page?.querySelectorAll("main :is(p, li, td, tr, h1, h2, h3)") ?? [])].map((each) => ({ each, said: each.textContent })).sort((a, b) => a.said.length - b.said.length);
    const places = edit.flatMap(({ to }) => all.find(({ said }) => wordsOf(to).every((word) => said.includes(word)))?.each.getBoundingClientRect() ?? []); // (the smallest that has all of its words: a number alone may stand elsewhere too)
    if (!places.length) return;
    const view = page.defaultView;
    const [top, bottom] = [Math.min(...places.map((each) => each.top)), Math.max(...places.map((each) => each.bottom))];
    const foot = view.innerHeight - 72; // (the bar of an outside change stands there)
    if (top >= 0 && bottom <= foot) return;
    view.scrollBy({ top: Math.max(bottom - foot, top - foot / 3), behavior: still() ? "instant" : "smooth" });
  }
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- a note's box that is open, with nobody in it yet ----------

  // Gallery keeps the box of a new note as long as the focus is in it, and the focus is the site's page's until the visitor is in the window (./shim.mjs). So the document's page is
  // told that its box has it, until the visitor's hand comes into the window or the page goes: then the box loses it as any box does, and with no words in it nothing of it stays.
  const BOX = ".ge-note-card textarea";
  let posed = null;
  function pose(page) {
    const { get } = Object.getOwnPropertyDescriptor(page.defaultView.Document.prototype, "activeElement");
    Object.defineProperty(page, "activeElement", { configurable: true, get: () => page.querySelector(BOX) ?? get.call(page) });
    posed = page;
  }
  /** `target`: what the visitor pressed; in the box, it is theirs to write in. */
  function unpose(target = null) {
    const page = posed;
    posed = null;
    if (!page) return;
    delete page.activeElement;
    const field = page.querySelector(BOX);
    const view = page.defaultView;
    if (!field || !view) return;
    if (field.closest(".ge-note-card").contains(target)) return void view.setTimeout(() => { if (field.isConnected) field.focus({ preventScroll: true }); }, 0);
    for (const type of ["blur", "focusout"]) field.dispatchEvent(new view.FocusEvent(type, { bubbles: type === "focusout", composed: true }));
  }

  // ---------- the hand ----------

  /** A press on it, by a way to it; false: it is not there any more. */
  const press = async (run, target, how = {}) => { const there = await hand.to(target, { signal: run.signal, ...how }); if (there) await hand.press({ signal: run.signal }); return there; };
  /** Where the hand comes into the window: beside where it is going, as it was somewhere before. */
  const appear = (x, y) => { const view = work().defaultView; hand.set({ x: view.innerWidth * x, y: view.innerHeight * y }); };
  const ON_ROW = [.42, .55];
  /** File `name` opened by a press on its row in the sidebar (where that is folded away: opened): { shown: the promise of its page }. */
  async function pressRow(run, name, how) {
    const file = path(name);
    const at = row(file);
    asked = file;
    return { shown: seen(at) && (await press(run, at, { at: ON_ROW, ...how })) ? opened(file, run.signal) : open(name, run.signal) };
  }

  // ---------- the acts ----------

  // begin (`now`: for its end at once): its file shown and as it was, true where there is something to play; play; finish: what is left of it at once, for a visitor who is in the window already;
  // atOnce: all of it, behind the page before it; end: as another act begins.
  const ACTS = {
    write: {
      async begin(run, act) {
        const file = path(act.file);
        gallery.recents();
        await afresh(act.file, run.signal);
        if (mine.has(file)) return false;
        const host = await typable(act.after, run.signal);
        if (!host) return false;
        await remember(run, file);
        doc().defaultView.scrollTo({ top: 0, behavior: "instant" });
        typist.at(host);
        typist.left = act.type;
        run.host = host;
        return true;
      },
      async play(run, act) {
        // (Slow enough to be read along, one thing after another: nothing else goes on while the page still has something to do, or the menu is put together.)
        typist.show();
        await Promise.all([rest(420, run.signal), steady(run.signal)]);
        say("typing");
        this.line(run);
        await rest(260, run.signal);
        await typist.type(act.type, { signal: run.signal, time: 1500 });
        await Promise.all([this.keep(run), rest(260, run.signal)]);
        this.newLine(run);
        await rest(280, run.signal);
        this.slash(run);
        await rest(480, run.signal);
        while (!this.on(act.row) && run.steps < 8) { this.down(run); await rest(260, run.signal); }
      },
      /** The words are in the file before the menu opens: Gallery saves nothing as long as that stands, and would come to say so beside the name, long after the act is over. (Asked for it closes such
       * a menu: that is opened once it has answered.) */
      keep: (run) => unless(run.signal, saved(frames()[0])),
      line(run) { if (!run.line) { run.line = true; typist.key("Enter"); } },
      newLine(run) { if (!run.next) { run.next = true; typist.key("Enter"); } },
      /** (Gallery has a menu that is opened from the keys stand there at once; here nobody pressed one, and it comes as it does from the mouse: src/editor/page/ui.mjs appear.) */
      slash(run) {
        this.newLine(run);
        const page = doc();
        const come = () => {
          const menu = page.querySelector(".ge-pop");
          if (!menu || still()) return Boolean(menu);
          const transformOrigin = menu.getBoundingClientRect().top < typist.home.getBoundingClientRect().top ? "0 100%" : "0 0";
          menu.animate([{ opacity: 0, transform: "scale(.96)", transformOrigin }, { opacity: 1, transform: "none", transformOrigin }], { duration: 170, easing: "cubic-bezier(.23, 1, .32, 1)" });
          return true;
        };
        typist.put("/");
        if (!come()) { const watch = new page.defaultView.MutationObserver(() => { if (come()) watch.disconnect(); }); watch.observe(page.body, { childList: true, subtree: true }); setTimeout(() => watch.disconnect(), 1000); }
        run.steps = 0;
        run.menu = typist.home;
        say("menu");
      },
      down(run) { run.steps += 1; typist.key("ArrowDown"); },
      chosen: () => doc()?.querySelector(".ge-pop [data-active]")?.textContent.trim() ?? "",
      /** Whether the menu's chosen row is the one named so. */
      on(label) { return this.chosen().startsWith(label); },
      async finish(run) {
        if (!run.host || run.menu) return;
        this.line(run);
        if (typist.left) { typist.put(typist.left); typist.left = ""; }
      },
      async atOnce(run, act) {
        await this.finish(run);
        await this.keep(run);
        this.slash(run);
        await until(() => this.chosen(), 1200, run.signal);
        await rest(90, run.signal); // (its rows come once more)
        while (!this.on(act.row) && run.steps < 8) { const now = this.chosen(); this.down(run); await until(() => this.chosen() !== now, 60, run.signal); }
      },
      /** The visitor presses while the menu stands: on it, it is theirs; anywhere else, it closes, and the "/" that opened it goes with it. */
      pressed(run, { target, type }) {
        const { menu } = run;
        if (!/^pointer/.test(type) || target.closest?.(".ge-pop")) return void (run.menu = null);
        run.menu = null;
        unslash(menu);
      },
    },
    agent: {
      async begin(run, act, now) {
        const file = path(act.file);
        run.edits = [...act.edits];
        if (now && !shows(file) && (await this.ahead(run, act, file))) return true;
        const here = shows(file) && !was.has(file); // (it stands there as it was, or as the visitor has it by now: its place is theirs)
        await afresh(act.file, run.signal);
        await remember(run, file);
        if (!here || !mine.has(file)) doc().defaultView.scrollTo({ top: 0, behavior: "instant" });
        return true;
      },
      async play(run, act) {
        const at = BEATS.agent;
        let [before, last] = [at.start, run.from]; // (each as long after the one before it, however slow that was)
        while (run.edits.length) {
          const [next] = run.edits;
          await rest(at[next.beat] - before - WRITING - (performance.now() - last), run.signal);
          run.edits.shift();
          await this.write(act, [next]);
          [before, last] = [at[next.beat], performance.now()];
          say(next.beat);
        }
        await rest(at.end - before, run.signal);
      },
      /** An Agent's writes, until they are seen in the page. */
      async write(act, edits) {
        const file = path(act.file);
        const wrote = await gallery.edit(file, edits.flatMap(({ edit }) => edit));
        const words = edits.flatMap(({ edit }) => edit.flatMap(({ to }) => wordsOf(to)));
        if (wrote && shows(file)) await until(() => { const text = doc()?.querySelector("main")?.textContent ?? ""; return words.every((each) => text.includes(each)); }, 1500);
        return wrote;
      },
      /** The end of it at once, where another file is shown: the changes are in the file before its page opens. (What an Agent changes in a file nobody has open, Gallery
       * keeps, and marks as it is opened.) False: the file is the visitor's. */
      async ahead(run, act, file) {
        await restore(file);
        if (mine.has(file)) return false;
        await remember(run, file);
        await gallery.edit(file, run.edits.flatMap(({ edit }) => edit));
        const told = run.edits.splice(0);
        await open(act.file, run.signal);
        frames()[0]?.setAttribute("data-hand", "");
        await until(() => doc()?.querySelector(".ge-changes:not([hidden])"), 1200, run.signal);
        for (const { beat } of told) say(beat);
        return true;
      },
      async finish(run, act) {
        const file = path(act.file);
        const left = run.edits.splice(0);
        if (!left.length) return;
        if (!was.has(file) && !mine.has(file)) await remember(run, file);
        await this.write(act, left);
        for (const { beat } of left) say(beat);
      },
    },
    formats: {
      async begin(run, act) {
        run.table = path(act.files.at(-1));
        run.key = `gallery-data-view:${(await gallery.address(run.table)).split("/").at(-1)}`; // (how the table is looked at, its sort and its filters: src/editor/page/data-view/index.mjs)
        await unfold(act.files[0], run.signal);
        if (shows(run.table)) await open(act.files[0], run.signal); // (played again from its own end)
        if (!gallery.kept(run.key)) {
          const [heads] = (await gallery.read(run.table).catch(() => "")).split("\n");
          const col = heads.trim().split(",").indexOf(act.sort);
          if (col !== -1) gallery.kept(run.key, JSON.stringify({ mode: "grid", spec: { sort: { col, desc: false }, filters: [], search: "" } }));
          run.view = gallery.kept(run.key);
        }
        return true;
      },
      async play(run, act) {
        const files = await there(act.files);
        await settled(run);
        appear(.31, .72);
        for (const [at, name] of files.entries()) {
          await (await pressRow(run, name, { time: at ? 300 : 340 })).shown;
          say(["code", "log", "table"][act.files.indexOf(name)]);
          if (!at) void tidy(run).catch(() => {});
          if (name === act.files.at(-1)) break;
          await rest(LOOK - 420, run.signal); // (each file is looked at; then the hand goes on)
          const after = row(path(files[at + 1]));
          if (seen(after)) await hand.to(after, { at: ON_ROW, signal: run.signal, time: 280 });
          await rest(140, run.signal);
        }
        if (files.at(-1) !== act.files.at(-1)) return;
        await rest(380, run.signal);
        if (!(await this.options(run, act.cell))) await this.options(run, act.cell, true); // (a slow browser may have lost a press)
        say("options");
        await rest(160, run.signal);
      },
      /** The options of a cell opened by two presses on it: whether they stand there. `now`: at once, by a hand that is not drawn. (A page just opened may draw its rows once more, and a press is
       * lost: then again.) */
      async options(run, cell, now = false) {
        const at = [.62, .55]; // (beside its words)
        const it = () => this.cell(cell); // (looked for each time: its row may be drawn anew)
        if (!(await until(it, 2000, run.signal))) return false;
        if (now) {
          for (let tries = 0; tries < 12 && !this.list(); tries += 1) {
            if (it()) hand.tap(it(), at);
            await until(() => this.list(), tries % 2 ? 160 : 30, run.signal);
          }
          return this.list();
        }
        if (this.list()) return true;
        if (!(await press(run, it, { at, time: 460 }))) return false;
        await rest(90, run.signal);
        await hand.press({ signal: run.signal });
        return Boolean(await until(() => this.list(), 900, run.signal));
      },
      list: () => { const all = doc()?.querySelectorAll(".picker .picker-row") ?? []; return all.length > 1; },
      head: (name) => [...(doc()?.querySelectorAll(".dv-head-row > .dv-th") ?? [])].find((each) => each.title === name) ?? null,
      cell({ row, column }) {
        const at = this.head(column)?.dataset.col;
        const words = (line) => [...line.querySelectorAll(".dv-cell")].map((each) => each.textContent.trim());
        return [...(doc()?.querySelectorAll(".dv-row") ?? [])].find((line) => row.every((each) => words(line).includes(each)))?.querySelector(`.dv-cell[data-col="${at}"]`) ?? null;
      },
      async finish() {},
      async atOnce(run, act) {
        const last = (await there(act.files)).at(-1);
        if (last) await open(last, run.signal);
        if (last === act.files.at(-1) && (await this.options(run, act.cell, true))) say("options");
      },
      /** The sort goes with the act, unless the visitor made another of it. */
      async end(run) {
        if (run.view && gallery.kept(run.key) === run.view) gallery.kept(run.key, null);
      },
    },
    more: {
      async begin(run, act) {
        const all = await gallery.files();
        run.beside = all.includes(path(act.beside));
        kept = kept?.filter((each) => all.includes(each)) ?? null;
        if (!kept?.length) kept = null;
        await unfold(act.beside, run.signal);
        return true;
      },
      async play(run, act) {
        if (kept) return this.atOnce(run, act);
        const there = shows(path(act.file));
        if (there) await settled(run); // (else what stands over the page goes with it)
        await open(act.file, run.signal);
        if (there && this.lies(this.line(act))) await scene(() => this.stand(act)); else this.stand(act);
        say("trip");
        void tidy(run);
        const from = row(path(act.beside));
        if (run.beside && seen(from)) {
          await rest(LOOK - 100, run.signal);
          hand.set(from, { at: ON_ROW, shown: false });
          hand.down();
          say("drag");
          await rest(140, run.signal);
          const main = work().querySelector(".main").getBoundingClientRect();
          const arrived = this.passing();
          try { await hand.to({ x: main.left + main.width * .76, y: work().defaultView.innerHeight * .45 }, { signal: run.signal, time: 820, on: ({ x }) => { if (x > main.left + main.width / 2) arrived(); } }); } finally { arrived(); }
          await rest(180, run.signal);
          await scene(async () => { hand.up({ there: true }); await until(both, 1500, run.signal); this.stand(act); }); // (nothing of the window can be asked for by its place meanwhile)
          hand.out({ now: true });
          say("beside");
          await rest(LOOK - 300, run.signal);
        }
        await this.note(run, act);
      },
      line: (act) => [...(doc()?.querySelectorAll("main li") ?? [])].find((each) => each.textContent.trim() === act.on) ?? null,
      /** How far the page has to go for `line` to be seen with the box for a note under it, in px; 0: it need not. */
      lies(line) {
        if (!line) return 0;
        const { top, bottom } = line.getBoundingClientRect();
        const low = line.ownerDocument.defaultView.innerHeight - 76; // (the box is 44 px high, 8 under the line)
        return top < 0 ? top - 24 : Math.max(0, Math.ceil(bottom - low));
      },
      /** The page where its line is seen, at its top wherever the window is not very low: behind the page before it, or in the change of the window, so that nobody sees it scrolled. */
      stand(act) {
        const line = this.line(act);
        const by = this.lies(line);
        if (by) line.ownerDocument.defaultView.scrollBy({ top: by, behavior: "instant" });
      },
      /** The box for a note opened beside the line `on`, by the product's own button there: a mouse over it, the button come (Gallery waits for 400 ms), pressed. (No button where the visitor has
       * a note on that line already.) `now`: at once, by the product's own keys for it. */
      async note(run, act, now = false) {
        const line = this.line(act);
        if (!line) return;
        const view = doc().defaultView;
        if (now) {
          if (doc().querySelector(".ge-note-marker")) return; // (theirs)
          const words = () => { const each = line.querySelector("[data-ge-block]") ?? line; return each.isContentEditable && each; };
          if (!(await until(words, 2000, run.signal))) return; // (a page just opened: its editor hears no key yet)
          await gallery.window.tell(frames()[0], "annotate", {}).catch(() => {}); // (nor is a mark drawn there before its notes have been read)
          if (doc()?.querySelector(".ge-note-marker")) return;
          pose(doc());
          for (let tries = 0; tries < 6 && !doc().querySelector(BOX); tries += 1) {
            typist.at(words());
            line.dispatchEvent(new view.KeyboardEvent("keydown", { key: "m", code: "KeyM", keyCode: 77, ctrlKey: true, altKey: true, bubbles: true, cancelable: true, composed: true }));
            await until(() => doc()?.querySelector(BOX), 250, run.signal);
          }
          if (doc()?.querySelector(BOX)) say("note"); else unpose();
          return;
        }
        const button = () => doc()?.querySelector(".ge-note-add");
        hand.set(line, { at: [.8, .5], shown: false });
        if (!(await until(button, 1500, run.signal))) return;
        say("button");
        await rest(720, run.signal); // (it is seen before it is pressed)
        hand.set(button(), { shown: false });
        await rest(160, run.signal);
        pose(doc());
        await hand.press({ signal: run.signal });
        const stands = await until(() => doc()?.querySelector(BOX), 1500, run.signal);
        hand.out({ now: true });
        theirs();
        if (!stands) return unpose();
        say("note");
        await rest(200, run.signal);
      },
      /** What lights up under the file is not seen until the hand is where it is going (what this gives says so): on its way it goes over the left half, which would take the file too, and
       * over the lines of the text. */
      passing() {
        const pages = [work(), doc()].map((page) => {
          const sheet = new page.defaultView.CSSStyleSheet();
          sheet.replaceSync(".split-drop, .ge-drop-line, .ge-drop-tint { visibility: hidden !important; }");
          page.adoptedStyleSheets = [...page.adoptedStyleSheets, sheet];
          return [page, sheet];
        });
        return () => { for (const [page, sheet] of pages.splice(0)) page.adoptedStyleSheets = page.adoptedStyleSheets.filter((each) => each !== sheet); };
      },
      /** (Stopped on the way, what stands there then is none of the visitor's making; the page on its way is given its time.) */
      async finish(run) { run.stands = ""; setTimeout(async () => { run.stands = (await side()).join(); }, 700); },
      /** (`kept`: the two the visitor had side by side when they were last in this act.) */
      async atOnce(run, act) {
        const [left, right] = kept ?? [path(act.file), run.beside ? path(act.beside) : null];
        await scene(async () => {
          await alone(run.signal);
          asked = left;
          if (!shows(left)) { await unless(run.signal, gallery.open(left)); await opened(left, run.signal); }
          if (right) await openBeside(right, run.signal);
          if (kept) return;
          doc()?.defaultView.scrollTo({ top: 0, behavior: "instant" });
          this.stand(act);
          await this.note(run, act, true);
        });
      },
      async end(run) {
        const now = await side();
        const { file, beside } = of("more");
        kept = run.touched && run.stands !== "" && now.length && now.every(Boolean) && now.join() !== (run.stands ?? [path(file), path(beside)].join()) ? now : null;
      },
    },
  };
  /** The files that are shown, the left one first. */
  const side = () => Promise.all(frames().map((frame) => gallery.fileOf(frame.contentWindow)));

  /** The act that plays gives way: `why` "left" (the page has gone on) or "yours" (the visitor's hand is in the window). */
  function cut(why) {
    if (run?.state !== "playing") return;
    const mine = run;
    mine.state = why;
    mine.control.abort(why);
    mine.open?.();
    hand.out({ now: why === "yours" });
    if (why !== "yours") return;
    typist.hide();
    mine.finishing = ACTS[mine.name].finish(mine, of(mine.name)).catch(() => {}).then(() => { if (run === mine) say("end"); });
  }

  return {
    /** (In the order the sample has them.) */
    get names() { return Object.keys(sample().acts ?? {}).filter((name) => ACTS[name]); },
    /** The visitor's files, by the names the sidebar has for them. */
    mine,
    /** The visitor's own hand on a document's page (`view`): what they type in is theirs. */
    touched(view, typed) {
      if (!typed) return;
      const file = gallery.fileOf(view);
      naming = Promise.all([naming, file.then((name) => { if (name) mine.add(name); })]);
    },
    /** Whether an act plays with the hand that is drawn: the visitor's own mouse, moved over the window meanwhile, is not told to its pages (its presses are). */
    get hand() { return run?.state === "playing" && hand.on; },
    /** The visitor's own mouse has moved in a page of the window (`view`). */
    mouse(view, { clientX: x, clientY: y }) {
      try { for (let at = view; at !== work()?.defaultView; at = at.parent) { const { left, top } = at.frameElement.getBoundingClientRect(); x += left; y += top; } mouse = { x, y }; } catch {} // (a page that is just going)
    },
    /** What the page shown next waits for, behind the one before it (./change.mjs); null: nothing. */
    get gate() { return run?.gate ?? null; },
    /** The visitor pressed or typed in the window (`event`): before any of its pages hears of it. */
    yield(event) {
      if (run) run.touched = true;
      if (run?.state === "playing") cut("yours"); else typist.hide();
      unpose(event.target);
      if (run?.menu) ACTS.write.pressed(run, event);
    },
    state: (name) => (run?.name === name ? run.state : null),
    beats: (name) => Object.entries(BEATS[name] ?? {}).map(([beat, at]) => ({ beat, at })),
    /** The files of an act. */
    files: (name) => Object.values(of(name)).flat().filter((each) => typeof each === "string" && /\.\w+$/.test(each)).map(path),
    enter(name, { play = true, signal = null } = {}) {
      const act = of(name);
      if (!play && latest?.name === name && latest.state !== "left" && !latest.control.signal.aborted) return latest.going; // (there already, or on the way)
      cut("left");
      const control = new AbortController();
      const mine = { name, state: "waiting", from: performance.now(), control, signal: control.signal, said: [] };
      if (signal?.aborted) control.abort("left");
      signal?.addEventListener("abort", () => { if (run === mine) cut("left"); else control.abort("left"); }, { once: true });
      latest = mine;
      mine.going = chain.then(async () => {
        await gallery.ready.catch(() => {});
        if (mine.signal.aborted || latest !== mine || gallery.state !== "ready") { mine.state = "left"; return "left"; }
        const before = run;
        await before?.finishing;
        await putting.catch(() => {});
        run = mine;
        mine.state = "playing";
        mine.from = performance.now();
        if (!play) mine.gate = new Promise((resolve) => { mine.open = () => { mine.gate = null; resolve(); }; });
        const { [name]: how } = ACTS;
        try {
          typist.hide();
          say("start");
          mine.over = before?.menu ?? null;
          if (before) await ACTS[before.name].end?.(before);
          await clear();
          let ready = false;
          const all = async () => {
            ready = await how.begin(mine, act, !play);
            if (!["formats", "more"].includes(name)) void tidy(mine, [path(act.file)]);
            if (ready) await (play ? how.play(mine, act) : how.atOnce ? how.atOnce(mine, act) : how.finish(mine, act));
          };
          if (!play && (panes().length > 1 || menuOpen())) await scene(all); else await all();
          if (mine.signal.aborted) throw mine.signal.reason;
          mine.open?.();
          if (!play && ready && act.type) typist.show();
          mine.state = "ended";
          hand.out();
          say("end");
          if (!play) void tidy(mine, [act.file ? path(act.file) : mine.table]);
          return "ended";
        } catch (error) {
          mine.open?.();
          if (mine.signal.aborted) return mine.state === "yours" ? "yours" : "left";
          hand.out({ now: true });
          mine.state = "left";
          if (!act.file || (await there([act.file])).length) throw error;
          Object.assign(mine, { state: "yours", stands: "" }); // (the visitor has put its file in the trash: the window stays as they left it)
          say("end");
          return "yours";
        }
      });
      chain = mine.going.catch(() => {});
      return mine.going;
    },
    leave(name) {
      if ((latest ?? run)?.name !== name) return chain;
      cut("left");
      const next = (latest = { name: "", state: "waiting", control: new AbortController() });
      return (chain = chain.then(async () => {
        const before = run;
        if (latest !== next || !before) return;
        await before.finishing;
        await putting.catch(() => {});
        typist.hide();
        await ACTS[before.name].end?.(before);
        await clear();
        run = null;
        const { first } = sample();
        const file = path(first);
        if (!(await there([first])).length) await alone(); else if (shows(file) && panes().length < 2) await scene(() => restore(file)); else await open(first);
        await tidy(next);
      }).catch((error) => console.warn("Gallery:", error)));
    },
    /** What may still be asked of the Agent in the act "agent": [{ id, words }], and one of them done: { lines, added, removed, says }. */
    asks: () => (sample().acts?.agent?.asks ?? []).map(({ id, words }) => ({ id, words })),
    async ask(id) {
      const act = of("agent");
      const { edit, says } = act.asks.find((each) => each.id === id) ?? (() => { throw new Error(`nothing to ask by "${id}"`); })();
      const file = path(act.file);
      if (run?.state === "playing") cut("yours");
      await run?.finishing;
      await putting.catch(() => {});
      if (!(await there([act.file])).length) return { lines: [], added: 0, removed: 0, says: act.gone };
      await open(act.file);
      if (!mine.has(file)) await remember({ name: "agent" }, file);
      const wrote = await ACTS.agent.write(act, [{ edit }]);
      if (wrote) show(edit);
      const text = await gallery.read(file);
      const lines = edit.flatMap(({ to }) => { const at = text.indexOf(to); return at === -1 ? [] : [text.slice(0, at).split("\n").length]; }).sort((a, b) => a - b);
      return { lines, ...(await gallery.waiting(file)), says: wrote ? says : act.already };
    },
    /** The sample as it was: nothing of what was played is there any more. */
    forget() { cut("left"); hand.out({ now: true }); typist.hide(); run = latest = asked = kept = posed = mouse = null; for (const each of [mine, was, names]) each.clear(); },
    end() { cut("left"); hand.end(); typist.end(); },
  };
}
