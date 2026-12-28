// The site's window tried as a visitor uses it, on a built site, in about two minutes:
//
//   node src/site/probe.mjs <folder> [--language en|zh] [--only open,acts,…] [--pictures <folder>]
//
// The window is as large, as small drawn and as far under the screen's edge as on the site's page. Each step does something by hand (the mouse and the keys of a real Chrome), or has
// the window play (src/site/browser/acts.mjs), and looks for what it leaves: in the files, in the window, in what the site's page is told. It ends with a line for each and 1 where
// one failed, or where anything complained that is not on the list below.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import en from "../shared/i18n/en.mjs";
import { FRAME, doc as docOf, drive, live as liveOf, spot, until, wait } from "./drive.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at === -1 ? fallback : process.argv[at + 1]; };
const folder = path.resolve(process.argv[2] ?? "release/site");
const language = option("--language", "en");
const only = option("--only", "").split(",").filter(Boolean);
const pictures = option("--pictures", null);
const t = (words) => (language === "zh" ? words : en[words] ?? (() => { throw new Error(`no English of "${words}"`); })());
const { acts, open: first } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "samples", "everyday", language, "agent.json"), "utf8"));
const must = (truth, what) => { if (!truth) throw new Error(what); };

/** What a page may say and nothing be wrong: a document's own script, which Gallery does not run in the page (it says so in its console); the first frame a plain build has not. */
const KNOWN = [/^page error: Executing inline script violates the following Content Security Policy/, /\/first\.en\.\w+\.html$/];
/** And in one step alone: a document that is put in the trash as it is shown is asked after once more. */
const KNOWN_IN = { trash: [/404.*\/__gallery\/folder\/doc\?id=/] };
const SIZE = "size=1116x620&scale=0.9&below=112&theme=dark";
const KINDS = { html: "document", md: "markdown", csv: "table", jsonl: "table", xlsx: "table", ts: "text" };

const downloads = fs.mkdtempSync(path.join(process.env.GALLERY_SITE_TEMP ?? os.tmpdir(), "gallery-site-saved-"));
let bad = 0;
const tell = (name, good, words) => { if (!good) bad += 1; console.log(`${good ? "ok    " : "FAILED"} ${name.padEnd(8)} ${words}`); };
await drive(folder, async ({ page, url, said, asked }) => {
  const live = () => liveOf(page);
  const doc = () => docOf(page);
  const told = (name, from = 0) => page.evaluate((name, from) => window.told.slice(from).filter(([each]) => each === name).map(([, said]) => said), name, from);
  const heard = () => page.evaluate(() => window.told.length);
  const read = (name) => page.evaluate((name) => gallery.read(name), name);
  const enter = (name, how) => page.evaluate((name, how) => gallery.acts.enter(name, how), name, how);
  const leave = (name) => page.evaluate((name) => gallery.acts.leave(name), name);
  const press = async (element, at, how) => { await page.mouse.click(...await spot(element, at), how); return element; };
  /** What `find()` finds, once it is the same at the same place twice: a table draws its rows anew as it is changed, and they glide to their places. */
  const still = (find, what) => {
    const place = (one) => one?.evaluate((each) => { const { left, top, width } = each.getBoundingClientRect(); return width && `${left},${top}`; }).catch(() => null);
    return until(async () => { const one = await find(); const at = await place(one); await wait(90); return at && (await place(one)) === at && one; }, what);
  };
  /** The last thing shown in `frame` that is pressed and says `words`. */
  const named = async (frame, words, selector = "button, .menu-item") => (await frame.evaluateHandle((words, selector) => [...document.querySelectorAll(selector)].filter((each) => each.getClientRects().length && [each.innerText, each.getAttribute("aria-label")].some((said) => said?.replace(/\s+/g, " ").trim().startsWith(words))).at(-1) ?? null, words, selector)).asElement();
  const pressNamed = async (frame, words, selector) => press(await until(() => named(frame, words, selector), `"${words}" to press`));
  const menu = async (...words) => { await pressNamed(await live(), t("操作"), ".icon-btn"); for (const each of words) await pressNamed(await live(), each, ".menu-item, .mi-swap"); };
  /** A block of the document shown, by how its words end. */
  const block = async (words) => (await (await doc()).evaluateHandle((words) => [...document.querySelectorAll("main :is([data-ge-block], [data-ge-new])")].findLast((each) => each.textContent.trim().endsWith(words)) ?? null, words)).asElement();
  const row = async (name) => (await live()).$(`.row[data-path="${name}"]`);
  const files = async () => page.evaluate(async () => Object.fromEntries(await Promise.all((await gallery.files()).filter((each) => !each.endsWith(".xlsx")).map(async (each) => [each, await gallery.read(each)]))));
  let file = "";
  const file_ = (name) => `${file.slice(0, file.lastIndexOf("/"))}/${name}`;
  let was = null; // every file as the sample has it
  const other = async () => { const now = await files(); return Object.keys(was).filter((each) => now[each] !== was[each]); };

  /** What is not as it should be as act `name` rests; null: nothing. */
  const amiss = (name, frame = FRAME) => page.evaluate((name, act, frame) => {
    const { work, doc } = gallery.window;
    const words = (element) => element?.textContent.replace(/\s+/g, " ").trim() ?? "";
    const seen = (element) => { const { top, bottom, height } = element?.getBoundingClientRect() ?? {}; return height > 0 && top >= 0 && bottom <= element.ownerDocument.defaultView.innerHeight; };
    if (document.querySelector(".gallery-pointer[data-on]")) return "the hand is still drawn";
    const said = [...work.querySelectorAll(".toast.show")].map(words).join("");
    if (said) return `the window says "${said}"`;
    if (work.querySelector("[data-site-over], [data-site-down]")) return "something is lit as if the hand were still there";
    const all = words(doc?.querySelector("main"));
    return {
      write() {
        const line = act.type.trim();
        if (![...doc.querySelectorAll("main :is([data-ge-block], [data-ge-new])")].some((each) => words(each) === line)) return `there is no line "${line}"`;
        const chosen = doc.querySelector(".ge-pop [data-active]");
        if (!words(chosen).startsWith(act.row)) return `"${words(chosen)}" is chosen in the menu, not "${act.row}"`;
        return seen(chosen.closest(".ge-pop")) ? null : "the menu is not all in sight";
      },
      agent() {
        const missing = act.edits.flatMap(({ edit }) => edit.flatMap(({ to }) => to.split(/<[^>]*>/))).map((each) => each.trim()).filter((each) => each && !all.includes(each));
        if (missing.length) return `the document has not "${missing.join('", "')}"`;
        const bar = doc.querySelector(".ge-changes:not([hidden])");
        const counts = [...(bar?.querySelectorAll(".ge-changes-plus, .ge-changes-minus") ?? [])].map(words).join(" ");
        if (counts !== `+${act.edits.length} −${act.edits.length}`) return `the bar says "${counts}"`;
        return seen(bar) ? null : "the bar is not all in sight";
      },
      formats() {
        const at = (title) => [...doc.querySelectorAll(".dv-head-row > .dv-th")].find((each) => each.title === title)?.dataset.col;
        const rows = [...doc.querySelectorAll(".dv-row")].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
        const numbers = rows.map((each) => parseFloat(words(each.querySelector(`.dv-cell[data-col="${at(act.sort)}"]`))));
        if (numbers.length < 8 || numbers.some((each, index) => index && !(each >= numbers[index - 1]))) return `the column is not sorted: ${numbers.join(", ")}`;
        const { row, column } = act.cell;
        const cell = rows.find((each) => { const cells = [...each.querySelectorAll(".dv-cell")].map(words); return row.every((one) => cells.includes(one)); })?.querySelector(`.dv-cell[data-col="${at(column)}"]`);
        if (!seen(cell)) return "the cell is out of sight";
        const list = [...doc.querySelectorAll(".picker")].at(-1);
        if (!(list?.querySelectorAll(".picker-row").length > 1)) return "the options of the cell are not open";
        if (Math.abs(list.getBoundingClientRect().left - cell.getBoundingClientRect().left) > 24) return "the options stand somewhere else";
        return seen(list) ? null : "the options are not all in sight";
      },
      more() {
        const pages = [...work.querySelectorAll(`.report-pane ${frame}`)];
        if (pages.length !== 2) return `${pages.length} of 2 pages stand there`;
        const poor = pages.filter((each) => each.clientWidth < 300 || !each.contentDocument?.body?.innerText.trim());
        if (poor.length) return "one of the two shows nothing";
        const box = pages[0].contentDocument.querySelector(".ge-note-card");
        if (!box) return "no box for a note is open";
        if (box.querySelector("textarea").value) return "the box for a note is not empty";
        const line = [...pages[0].contentDocument.querySelectorAll("main li")].find((each) => words(each) === act.on);
        if (!seen(line) || Math.abs(box.getBoundingClientRect().top - line.getBoundingClientRect().bottom) > 40) return "the box is not at its line";
        return seen(box) ? null : "the box is not all in sight";
      },
    }[name]();
  }, name, acts[name], frame);
  const right = async (name, how) => { let wrong = null; await until(async () => !(wrong = await amiss(name)), "", 1500).catch(() => { throw new Error(`"${name}" ${how}: ${wrong}`); }); };
  /** The window as before every act, and every file as it was. */
  const bare = async (how) => {
    await until(() => page.evaluate((file) => gallery.shown?.file === file && !document.querySelector(".gallery-pointer[data-on]"), file), `${how}: the first document again`);
    must((await page.evaluate(() => gallery.window.work.querySelectorAll(".report-pane").length)) < 2, `${how}: two panes are left`);
    await until(async () => !(await other()).length, "", 3000).catch(async () => { throw new Error(`${how}: not as it was: ${(await other()).join(", ")}`); });
    await until(async () => !(await (await doc()).$(".ge-changes:not([hidden])")), `${how}: no bar in the document`, 2000);
    must(!(await page.evaluate(() => gallery.acts.mine.size)), `${how}: files are taken for the visitor's`);
  };

  const STEPS = {
    async open() {
      await page.goto(`${url}?lang=${language}&${SIZE}`);
      await page.evaluate(() => gallery.ready);
      file = await page.evaluate(() => gallery.agent.file());
      must(file.endsWith(`/${first}`), `the first document is ${file}`);
      const opened = await until(async () => { const all = await told("opened"); return all.length && all; }, "\"opened\""); // (in a plain build, which has no first frame, just after it is ready)
      must(opened.length === 1 && opened[0].file === file && opened[0].kind === "document", `"opened" was told ${JSON.stringify(opened)}`);
      // The chart scripts are read as the site is built (ASKED, ./build.mjs): 3.5 MB no first visit waits for.
      must(!asked.some(({ name }) => /\/typescript\.js$/.test(name)), "the first visit fetched TypeScript");
      was = await files();
      return `${Math.round(await page.evaluate(() => gallery.marks.ready))} ms, ${asked.length} files, ${Math.round(asked.reduce((sum, { bytes }) => sum + bytes, 0) / 1024)} KB`;
    },
    /** Each act played, left, played again with the visitor's own mouse going over the window; then each at its end at once: every time the same rest, and nothing of it afterwards. */
    async acts() {
      const times = [];
      for (const name of Object.keys(acts)) {
        const from = await heard();
        const said = await enter(name);
        must(said === "ended", `"${name}" ended with "${said}"`);
        const beats = await told("beat", from);
        const known = await page.evaluate((name) => gallery.acts.beats(name).map(({ beat }) => beat), name);
        must(beats.map(({ beat }) => beat).join() === known.join(), `"${name}" told the beats ${beats.map(({ beat }) => beat).join(", ")}`);
        times.push(`${name} ${beats.at(-1).at}`);
        await right(name, "played");
        // (Nothing says anything new once it rests: beside the name it says "saved" from then on.)
        const badges = () => live().then((page) => page.evaluate(() => [...document.querySelectorAll(".topbar .session-badge")].map((each) => each.textContent.trim()).join()));
        const badge = await badges();
        for (let at = 0; at < 32; at++) { await wait(100); must((await badges()) === badge, `"${name}" at rest: "${badge}" turned into "${await badges()}"`); }
        if (pictures) await page.screenshot({ path: path.join(pictures, `probe-act-${name}-${language}.png`) });
        await leave(name);
        await bare(`"${name}" left`);
        const going = enter(name);
        const [x, y] = await spot(await (await live()).$(".topbar"));
        for (let at = 0; at < 30; at++) { await page.mouse.move(x + 14 * (at % 9), y + 40 + 9 * at); await wait(40); }
        must((await going) === "ended", `"${name}" is stopped by a mouse that only moves`);
        await right(name, "played again");
        await leave(name);
        await bare(`"${name}" left again`);
        const begun = performance.now();
        must((await enter(name, { play: false })) === "ended", `"${name}" at its end did not end`);
        times.at(-1) !== undefined && (times[times.length - 1] += ` (at once ${Math.round(performance.now() - begun)})`);
        await right(name, "at its end at once");
        await leave(name);
        await bare(`"${name}" at its end, left`);
      }
      return `${times.join(", ")} ms`;
    },
    /** How they go: the words of "write" letter by letter in an even hand, the drawn caret after them without a jump; the page of "more" where it is from first to last. */
    async pace() {
      const watch = (kind) => page.evaluate((kind) => {
        const all = window.watched = { on: true, letters: [], far: 0, along: 0, places: [] };
        const heard = new WeakSet();
        let last = null;
        const look = (now) => {
          if (!all.on) return;
          requestAnimationFrame(look);
          const doc = gallery.window.doc;
          if (!doc) return;
          if (kind === "write") {
            if (!heard.has(doc)) { heard.add(doc); doc.addEventListener("input", ({ data, timeStamp }) => { if (data && data !== "/") all.letters.push([data, performance.now()]); }, true); }
            const mark = document.querySelector(".gallery-caret[data-on]");
            const at = mark && mark.style.translate.split(" ").map(parseFloat);
            if (at && last && now - last.now < 25) { const far = Math.hypot(at[0] - last.at[0], at[1] - last.at[1]); all.far = Math.max(all.far, far); if (Math.abs(at[1] - last.at[1]) < .5) all.along = Math.max(all.along, far); }
            last = at ? { at, now } : null;
          } else if (doc.querySelector("main li")) { const place = Math.round(doc.scrollingElement.scrollTop); if (all.places.at(-1) !== place) all.places.push(place); }
        };
        requestAnimationFrame(look);
      }, kind);
      const seen = () => page.evaluate(() => { window.watched.on = false; return window.watched; });
      await enter("agent", { play: false });
      await watch("write");
      const from = await heard();
      await enter("write");
      const { letters, far, along } = await seen();
      const typed = letters.map(([data]) => data);
      must(typed.join("") === acts.write.type && typed.every((each) => [...each].length === 1), `the words came as ${JSON.stringify(typed)}`);
      const gaps = letters.slice(1).map(([, at], index) => Math.round(at - letters[index][1]));
      must(Math.min(...gaps) > 15, `two letters came ${Math.min(...gaps)} ms apart`);
      must(far < 64 && along < 24, `the caret jumped from one frame to the next: ${Math.round(along)}px along its line, ${Math.round(far)}px to another`);
      const took = (await told("beat", from)).at(-1).at;
      must(took > 3400, `"write" was over in ${took} ms`);
      await watch("more");
      await enter("more");
      const { places } = await seen();
      must(places.length === 1, `the page was scrolled: ${places.join(", ")}`);
      await leave("more");
      return `${letters.length} letters, ${Math.min(...gaps)} to ${Math.max(...gaps)} ms apart; the caret goes ${along.toFixed(1)}px a frame at most, ${far.toFixed(1)}px to another line; the page stays at ${places[0]}`;
    },
    /** From one to the next as a page is scrolled: down, up at their ends, too fast for any of them. */
    async ways() {
      const names = Object.keys(acts);
      for (const name of names) { must((await enter(name)) === "ended", `"${name}" did not end`); await right(name, "after the one before"); }
      for (const name of [...names].reverse()) { must((await enter(name, { play: false })) === "ended", `"${name}" did not end`); await right(name, "going up"); }
      for (const pause of [0, 60, 250, 700]) {
        const ends = names.map(async (name, at) => { await wait(at * pause); return enter(name); });
        const last = (await Promise.all(ends)).at(-1);
        must(last === "ended", `${pause} ms each: the last one ended with "${last}"`);
        await right(names.at(-1), `after the others, ${pause} ms each`);
      }
      // (There, away and back with no pause: what the act between puts back is not what the last one stands on.)
      for (const [at, name] of names.entries()) {
        const other = names.at(at - 1);
        const last = await page.evaluate(async (all) => { let last; for (const name of all) last = await gallery.acts.enter(name, { play: false }); return last; }, [name, other, name]);
        must(last === "ended", `"${name}" did not end`);
        await wait(1200);
        await right(name, `left for "${other}" and entered again at once`);
      }
      // (A browser that draws nothing just then does not begin a scene: the change is made without it.)
      const scenes = (begin) => page.evaluate((begin) => {
        const { work } = gallery.window;
        const never = new Promise(() => {});
        if (begin) delete work.startViewTransition; else work.startViewTransition = () => ({ ready: never, finished: never, updateCallbackDone: never });
      }, begin);
      await scenes(false);
      for (const name of [names[0], names.at(-1), names[1]]) { must((await enter(name, { play: false })) === "ended", `"${name}" did not end`); await right(name, "with no scene begun"); }
      await scenes(true);
      const said = await page.evaluate((name) => { const control = new AbortController(); setTimeout(() => control.abort(), 500); return gallery.acts.enter(name, { signal: control.signal }); }, names[0]);
      must(said === "left", `stopped by its signal it ended with "${said}"`);
      // (The sidebar folded away by the visitor, or the list of files in it: an act that presses there has both back.)
      for (const [name, folds] of [["formats", ".sb-toggle"], ["more", ".section[data-folder] .sec-toggle"]]) {
        await press(await (await live()).$(folds));
        await wait(300);
        await page.mouse.click(5, 5);
        must((await enter(name)) === "ended", `"${name}" with the sidebar folded did not end`);
        await right(name, "with the sidebar folded");
        must(await spot(await row(acts.more.beside)), "the sidebar stays folded");
      }
      await leave("more");
      await bare("left after all of them");
    },
    /** The visitor's press in the middle of an act: it is theirs at once, in a whole state, and what was only pressed is no file of theirs. */
    async cut() {
      for (const name of Object.keys(acts)) for (const after of [250, 900, 1500, 2100]) {
        const how = `"${name}" pressed after ${after} ms`;
        const going = enter(name);
        await wait(after);
        await page.mouse.click(...await spot(await (await live()).$(".topbar"), [.6, .5]));
        const said = await going;
        must(said === "yours" || said === "ended", `${how}: "${said}"`);
        await wait(250);
        const left = await page.evaluate((act) => {
          const { work, doc } = gallery.window;
          const words = act.type?.trim();
          const last = [...(doc?.querySelectorAll("main :is([data-ge-block], [data-ge-new])") ?? [])].map((each) => each.textContent.trim()).find((each) => words && each.length > act.after.length && (each.startsWith(words.slice(0, 2)) || each.includes(`${act.after}${words.slice(0, 2)}`)));
          return document.querySelector(".gallery-pointer[data-on]") ? "the hand" : work.querySelector(".split-drop:not([hidden])") ? "the frame of a drag" : work.querySelector("[data-site-over], [data-site-down]") ? "a row that is lit" : doc?.querySelector(".ge-pop, .picker, .ge-note-card") ? "what the act had opened" : last && !last.endsWith(words) ? `half of the words ("${last}")` : null;
        }, acts[name]);
        must(!left, `${how}: ${left} stayed`);
      }
      await page.mouse.click(5, 5);
      for (const name of Object.keys(acts)) await leave(name);
      await bare("pressed in");
    },
    /** The menu the first act rests with: a press beside it closes it and takes the "/" along, one on a row of it puts that block in. */
    async menu() {
      const name = file_(acts.write.file);
      await enter("write");
      await press(await block(acts.write.after));
      await until(async () => !(await (await doc()).$(".ge-pop")), "the menu closed");
      await until(async () => { const text = await read(name); return text.includes(acts.write.type.trim()) && !/^\/$/m.test(text); }, "the words without the \"/\" in the file");
      await leave("write");
      await bare("the menu closed");
      await enter("write");
      await press(await (await doc()).$(".ge-pop [data-active]"));
      await until(async () => (await doc())?.$("main table"), "the table");
      await page.keyboard.type("Typed", { delay: 20 });
      await until(async () => /\| *Typed/.test(await read(name)), "a word typed in it, in the file");
      const text = await read(name);
      await leave("write");
      must((await enter("write")) === "ended", "the act does not end with a file of the visitor's");
      await wait(300);
      must((await read(name)) === text, "the act wrote in a file that is the visitor's");
      await leave("write");
    },
    /** Words typed in one block while the Agent writes in others; its changes taken back, asked for again, kept. */
    async agent() {
      const [{ id }] = await page.evaluate(() => gallery.agent.asks());
      const { says, edit } = acts.agent.asks[0];
      const ask = () => page.evaluate((id) => gallery.agent.ask(id), id);
      const there = async () => (await read(file)).includes(edit[0].to);
      await enter("agent");
      await press(await (await doc()).$("main li [data-ge-block], main li[data-ge-block]"), "end");
      const from = await heard();
      const typing = page.keyboard.type(" Typed by hand, while it writes.", { delay: 45 });
      const [answer] = await Promise.all([ask(), typing]);
      must(answer.says === says && answer.lines.length === edit.length, `it answered ${JSON.stringify(answer)}`);
      await until(async () => (await read(file)).includes("Typed by hand, while it writes.") && (await there()), "both in the file");
      must(!(await (await doc()).$(".ge-conflicts:not([hidden]) .ge-conflict")), "a conflict");
      const by = (await told("changed", from)).map(({ by }) => by);
      must(by.includes("agent") && by.includes("visitor"), `"changed" by ${by.join(", ")}`);
      const bar = () => doc().then((page) => page.evaluate(() => [...document.querySelectorAll(".ge-changes:not([hidden]) :is(.ge-changes-plus, .ge-changes-minus)")].map((each) => each.innerText.trim()).join(" ")));
      await until(async () => (await bar()) === `+${answer.added} −${answer.removed}`, "its numbers in the bar");
      await pressNamed(await doc(), t("撤回"), ".ge-btn");
      await until(async () => (await told("reverted", from)).length, "\"reverted\"");
      await until(async () => (await read(file)).includes("Typed by hand, while it writes.") && !(await there()), "the Agent's changes gone, the visitor's words there");
      must((await ask()).says === says && (await there()), "it does not do it again after it was taken back");
      await wait(700); // (the bar comes up)
      await pressNamed(await doc(), t("确认"), ".ge-btn");
      await until(async () => (await told("accepted", from)).length, "\"accepted\"");
      await until(async () => !(await named(await doc(), t("确认"), ".ge-btn")), "the bar gone");
      must((await ask()).says === acts.agent.already, "it writes a second time what is there");
      return by.join(", ");
    },
    /** The table the third act rests with, by the visitor's hand: another sort, a status, a number, both taken back. */
    async table() {
      const name = file_(acts.formats.files.at(-1));
      const { row, column } = acts.formats.cell;
      const cell = async (title, of = row) => (await (await doc()).evaluateHandle((title, row) => {
        const at = [...document.querySelectorAll(".dv-head-row > .dv-th")].find((each) => each.title === title)?.dataset.col;
        return [...document.querySelectorAll(".dv-row")].find((each) => { const cells = [...each.querySelectorAll(".dv-cell")].map((one) => one.textContent.trim()); return row.every((one) => cells.includes(one)); })?.querySelector(`.dv-cell[data-col="${at}"]`) ?? null;
      }, title, of)).asElement();
      const order = () => doc().then((page) => page.evaluate(() => [...document.querySelectorAll(".dv-row")].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((each) => each.querySelector(".dv-num-words").textContent.trim()).join()));
      await enter("formats");
      const as = await read(name);
      const has = as.split("\n").map((each) => each.split(",")).find((cells) => row.every((each) => cells.includes(each)));
      const pick = async () => {
        const all = await until(async () => { const all = await (await doc()).$$(".picker .picker-row"); return all.length > 1 && all; }, "the options of a status");
        const words = await Promise.all(all.map((each) => each.evaluate((one) => one.textContent.trim())));
        await press(all[words.findIndex((each) => !has.includes(each))]);
        await until(async () => (await read(name)) !== as, "the status in the file");
        await still(() => cell(column), "the status changed");
        return words;
      };
      const undone = async () => { await page.keyboard.down("Control"); await page.keyboard.press("KeyZ"); await page.keyboard.up("Control"); await until(async () => (await read(name)) === as, "the status taken back"); };
      await pick(); // (from the list the act left open)
      await undone();
      const sorted = await order();
      const head = await (await doc()).evaluateHandle((title) => [...document.querySelectorAll(".dv-head-row > .dv-th")].find((each) => each.title === title), acts.formats.sort);
      await page.mouse.move(...await spot(head));
      await press(await until(() => head.$(".th-sort-btn"), "the arrow in the column's head"));
      await until(async () => (await order()) !== sorted, "the rows in another order");
      const again = await still(() => cell(column), "the status");
      await press(again);
      await press(again);
      const words = await pick();
      await undone();
      // (Its page is left and entered again: the visitor's sort and what they changed stay.)
      await press(await still(() => cell(column), "the status as it was"));
      await page.keyboard.press("ArrowRight");
      await page.keyboard.type("77");
      await page.keyboard.press("Enter");
      await until(async () => /,77,/.test(await read(name)), "a number typed in the file");
      await enter("agent", { play: false });
      must((await enter("formats", { play: false })) === "ended", "the act does not end with a table of the visitor's");
      must(/,77,/.test(await read(name)), "the act put the visitor's table back");
      return `${words.join(", ")}`;
    },
    /** A file drawn from the sidebar to the right half by the visitor's own mouse, and what they put side by side found again. */
    async drag() {
      await enter("more");
      await right("more", "before the drag");
      const name = acts.write.file;
      const [x, y] = await spot(await row(name), [.4, .5]);
      const pane = await (await live()).$('.report-pane[data-pane="b"]');
      const [toX, toY] = await spot(pane, [.5, .4]);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(toX, toY, { steps: 14 });
      await page.mouse.up();
      const shows = () => page.evaluate(async (frame) => Promise.all([...gallery.window.work.querySelectorAll(frame)].map((each) => gallery.fileOf(each.contentWindow))), FRAME);
      await until(async () => (await shows()).includes(file_(name)), "the file dragged beside the other");
      await wait(400);
      const mine = (await shows()).join();
      await page.mouse.click(5, 5);
      await enter("agent", { play: false });
      await enter("more");
      await until(async () => (await shows()).join() === mine, "the two the visitor had side by side");
      await leave("more");
      must((await page.evaluate(() => gallery.window.work.querySelectorAll(".report-pane").length)) < 2, "two panes are left");
      return mine;
    },
    /** Each file of the sample, and Home, by a click in the sidebar. */
    async opened() {
      const names = (await page.evaluate(() => gallery.files())).sort((a) => (a === file ? 1 : -1));
      for (const name of [null, ...names]) {
        const from = await heard();
        if (name) await press(await row(name.split("/").pop()), [.4, .5]); else await pressNamed(await live(), t("首页"), ".row, .sb-tab[role=button]");
        const said = await until(async () => (await told("opened", from))[0], `"opened" for ${name ?? "Home"}`);
        must(said.file === name && said.kind === (name ? KINDS[name.split(".").pop()] : "home"), `${name ?? "Home"} is told as ${JSON.stringify(said)}`);
      }
      return `${names.length} files`;
    },
    async note() {
      await wait(800); // (the page as it was is put back after the file)
      await press(await block(language === "zh" ? "通过了再提 PR。" : "once they pass."), [.2, .3], { count: 3 });
      await until(async () => (await doc())?.evaluate(() => !document.getSelection().isCollapsed && document.hasFocus()), "words selected");
      await page.keyboard.down("Control"); await page.keyboard.down("Alt"); await page.keyboard.press("KeyM"); await page.keyboard.up("Alt"); await page.keyboard.up("Control");
      await until(async () => (await doc())?.$(".ge-note-card"), "the note's card");
      await page.keyboard.type("A note of the probe", { delay: 10 });
      await page.keyboard.press("Enter");
      await until(async () => (await doc())?.evaluate(() => document.querySelector(".ge-note-marker, .ge-note-card") && !document.activeElement.matches("textarea")), "the note closed");
      await page.evaluate((name) => gallery.open(name), file_(acts.write.file));
      await wait(600);
      await page.evaluate((name) => gallery.open(name), file);
      await press(await until(async () => (await doc())?.$(".ge-note-marker").catch(() => null), "the note's mark when the document is opened again"));
      await until(async () => (await doc())?.evaluate(() => [...document.querySelectorAll(".ge-note-card")].some((each) => each.textContent.includes("A note of the probe") || [...each.querySelectorAll("textarea")].some(({ value }) => value.includes("A note of the probe")))), "its words");
      await page.keyboard.press("Escape");
    },
    async history() {
      await menu(t("历史版本"));
      const work = await live();
      const versions = await until(async () => { const count = (await work.$$(".hist-item")).length; return count > 1 && count; }, "more than one version");
      await until(() => work.evaluate(() => [...document.querySelectorAll(".hist-dialog iframe")].some((each) => each.contentDocument?.querySelector("main h1"))), "the version's page");
      const under = await work.evaluate(() => document.querySelector(".hist-dialog").getBoundingClientRect().bottom > innerHeight);
      must(!under, "its foot is under the screen's edge");
      await page.keyboard.press("Escape");
      await until(async () => !(await work.$(".hist-dialog")), "the history closed");
      return `${versions} versions`;
    },
    async search() {
      const work = await live();
      const words = acts.write.file.replace(/\.md$/, "");
      await press(await work.$(".sb-search"));
      await page.keyboard.type(words, { delay: 20 });
      await until(() => work.evaluate(() => document.querySelectorAll(".search-item").length), "something found");
      await page.keyboard.press("Enter");
      await until(() => page.evaluate((name) => gallery.shown?.file === name, file_(acts.write.file)), "the file found opened");
      await page.evaluate((name) => gallery.open(name), file);
      await until(async () => (await doc())?.$("main h1").catch(() => null), "the document again");
      await wait(500);
    },
    async export() {
      const cdp = await page.createCDPSession();
      await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
      await menu(t("导出"));
      const work = await live();
      await until(() => work.$(".xf-export"), "the export's dialog");
      await wait(300); // (it comes up)
      await pressNamed(work, t("导出"), ".xf-export button, .dialog-btn.primary");
      const name = await until(() => fs.readdirSync(downloads).find((each) => !/crdownload|tmp$/.test(each)), "a file saved", 15000);
      const text = fs.readFileSync(path.join(downloads, name), "utf8");
      must(text.includes("Typed by hand, while it writes."), `${name} does not hold what was typed`);
      await page.keyboard.press("Escape");
      return `${name}, ${Math.round(text.length / 1024)} KB`;
    },
    /** The box for a note that "more" rests with: pressed beside, it goes with no trace; written in, it is the visitor's, and the act after it writes over nothing. */
    async box() {
      const name = file_(acts.more.file);
      const card = async () => (await doc())?.$(".ge-note-card");
      const text = await read(name);
      for (const play of [true, false]) {
        await enter("more", { play });
        await right("more", "before a press");
        await press(await (await doc()).$("main h2"));
        await until(async () => !(await card()), "the empty box closed");
        await wait(400);
        must(!(await (await doc()).$(".ge-note-marker")) && (await read(name)) === text, "an empty box leaves something");
        await leave("more");
      }
      await enter("more");
      await press(await (await card()).$("textarea"));
      await page.keyboard.type("Before nine", { delay: 20 });
      await press(await (await doc()).$("main h2"));
      await until(async () => (await doc())?.$(".ge-note-marker"), "the mark of the note");
      await enter("write", { play: false });
      for (const play of [true, false]) {
        must((await enter("more", { play })) === "ended", "the act does not end with a note of the visitor's");
        const all = await until(async () => (await doc())?.$$(".ge-note-marker"), "the note again");
        must(all.length === 1 && !(await card()), "the act opened a box over the visitor's note");
        await enter("write", { play: false });
      }
      await leave("write");
    },
    /** Files of the acts put in the trash by the visitor: such an act leaves the window alone, a request to the Agent says so, and the one after it plays. */
    async trash() {
      const bin = async (name) => {
        await press(await row(name), [.4, .5], { button: "right" });
        await pressNamed(await live(), t("移到回收区"), ".menu-item");
        await until(async () => !(await page.evaluate(() => gallery.files())).includes(file_(name)), `${name} in the trash`);
      };
      await bin(acts.more.file);
      await bin(acts.agent.file);
      const shown = await until(() => page.evaluate((file) => gallery.shown?.file !== file && (gallery.shown?.file ?? "none"), file), "its page gone from the window");
      for (const name of ["more", "agent"]) for (const play of [true, false]) must((await enter(name, { play })) === "yours", `"${name}" without its file, ${play ? "played" : "at once"}`);
      const now = await page.evaluate(() => gallery.shown?.file ?? "none");
      must(now === shown, `the window shows ${now}, not ${shown}`);
      const answer = await page.evaluate(() => gallery.agent.ask(gallery.agent.asks()[0].id));
      must(answer.says === acts.agent.gone && !answer.lines.length, `the Agent says "${answer.says}"`);
      must((await enter("formats")) === "ended", "the act after it does not play");
      const table = file_(acts.formats.files.at(-1));
      const theirs = await page.evaluate((name) => gallery.acts.mine.has(name), table); // (after "table" it is the visitor's, as they sorted it)
      const before = theirs ? await read(table) : was[table];
      if (!theirs) await right("formats", "after files were put in the trash");
      await leave("formats");
      await until(async () => (await read(table)) === before, "the table as it was", 3000);
      return `the window shows ${shown}`;
    },
    async reset() {
      const at = page.url();
      const from = performance.now();
      await page.evaluate(() => { window.stayed = true; return gallery.reset(); });
      const took = Math.round(performance.now() - from);
      must((await page.evaluate(() => window.stayed)) && page.url() === at, "the page was loaded again");
      await bare("begun again");
      must((await enter("write")) === "ended", "the first act does not play");
      await right("write", "begun again");
      await leave("write");
      return `${took} ms`;
    },
    async left() {
      const kept = await page.evaluate(() => JSON.stringify([Object.keys(localStorage), Object.keys(sessionStorage)]));
      must(kept === "[[],[]]", `left behind: ${kept}`);
    },
  };
  for (const [name, run] of Object.entries(STEPS)) {
    if (only.length && name !== "open" && !only.includes(name)) continue;
    const from = performance.now();
    const complaints = said.length;
    let result = "";
    try { result = (await run()) ?? ""; } catch (error) {
      tell(name, false, String(error.message ?? error).split("\n")[0]);
      if (pictures) await page.screenshot({ path: path.join(pictures, `probe-${name}-failed-${language}.png`) }).catch(() => {});
      if (name === "open") break;
      await page.keyboard.press("Escape").catch(() => {});
      await page.mouse.click(5, 5).catch(() => {});
      continue;
    }
    const wrong = said.slice(complaints).filter((line) => ![...KNOWN, ...(KNOWN_IN[name] ?? [])].some((each) => each.test(line)));
    tell(name, !wrong.length, wrong.length ? `complained: ${wrong.join(" / ").slice(0, 700)}` : `${(performance.now() - from).toFixed(0)} ms${result ? `, ${result}` : ""}`);
    if (pictures) await page.screenshot({ path: path.join(pictures, `probe-${name}-${language}.png`) });
  }
}, { base: option("--base", "/"), width: 1536, height: 900, scale: 1.25, most: 400 }).finally(() => fs.rmSync(downloads, { recursive: true, force: true }));
process.exitCode = bad ? 1 : 0;
