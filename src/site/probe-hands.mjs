// The site's window under a visitor's hand, on a built site, in under a minute: what the owner found broken as he clicked through it
// (2026-12-26), each done as he did it, with the mouse and the keys of a real Chrome, and looked at. Beside ./probe.mjs, which has the rest:
//
//   node src/site/probe-hands.mjs <folder> [--language en|zh] [--only open,icons,…] [--pictures <folder>]
//
// It ends with a line for each step and 1 where one failed, or where anything complained.
import fs from "node:fs";
import path from "node:path";
import en from "../shared/i18n/en.mjs";
import { HIDDEN } from "./absent.mjs";
import { doc as docOf, drive, live as liveOf, spot, until, wait } from "./drive.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at === -1 ? fallback : process.argv[at + 1]; };
const folder = path.resolve(process.argv[2] ?? "release/site");
const language = option("--language", "en");
const only = option("--only", "").split(",").filter(Boolean);
const pictures = option("--pictures", null);
const t = (words) => (language === "zh" ? words : en[words] ?? (() => { throw new Error(`no English of "${words}"`); })());
const must = (truth, what) => { if (!truth) throw new Error(what); };
/** As ./probe.mjs has them: a document's own script, which Gallery does not run in the page; a plain build's first frame. */
const KNOWN = [/^page error: Executing inline script violates the following Content Security Policy/, /\/first\.en\.\w+\.html$/];
const [REPORT, TRIP] = language === "zh" ? ["工作汇报.html", "北京旅行.html"] : ["Progress report.html", "Beijing trip.html"];
const { acts } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "samples", "everyday", language, "agent.json"), "utf8"));
const SIZE = "size=1116x620&scale=0.9&theme=dark"; // the site's own at 1536 x 730, with what the screen cuts of it (BELOW)
const BELOW = 112;

let bad = 0;
const tell = (name, good, words) => { if (!good) bad += 1; console.log(`${good ? "ok    " : "FAILED"} ${name.padEnd(8)} ${words}`); };
await drive(folder, async ({ page, url, said }) => {
  const live = () => liveOf(page);
  const doc = () => docOf(page);
  const press = async (element, how) => { const [x, y] = await spot(element); await page.mouse.move(x, y, { steps: 5 }); await page.mouse.click(x, y, how); };
  const named = async (frame, words, selector = "button, .menu-item") => (await frame.evaluateHandle((words, selector) => [...document.querySelectorAll(selector)].filter((each) => each.getClientRects().length && [each.innerText, each.getAttribute("aria-label")].some((said) => said?.replace(/\s+/g, " ").trim().startsWith(words))).at(-1) ?? null, words, selector)).asElement();
  const pressNamed = async (frame, words, selector) => press(await until(() => named(frame, words, selector), `"${words}" to press`));
  const row = async (name) => (await live()).$(`.row[data-path="${name}"]`);
  const show = async (name) => { await press(await row(name)); await until(async () => (await doc())?.evaluate((title) => document.readyState === "complete" && Boolean(document.querySelector("main h1")) && Boolean(document.querySelector("[data-ge-block]")) && title, true).catch(() => false), `${name} open to edit`); await wait(500); };
  const flat = async (frame, selector) => until(() => frame.evaluate((selector) => { const img = document.querySelector(selector); return img?.complete && img.naturalWidth > 0 && /^data:image\/svg|\/edit\/icon\?value=/.test(img.src); }, selector).catch(() => false), `a flat picture at ${selector}`, 6000);
  /** What a menu that closes leaves to fade (a copy in a shadow root, closed to a page: written down as it is made): the items in it that show, though the site hides them. */
  const listen = async (frame) => frame.evaluate((hidden) => {
    if (window.leftBehind) return;
    window.leftBehind = { fades: 0, shown: [] };
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function attachShadow(how) {
      const root = attach.call(this, how);
      const look = () => {
        if (!root.querySelector(".menu, [class*=menu], [role=menu]")) return;
        window.leftBehind.fades += 1;
        for (const each of root.querySelectorAll(".menu-item, [role=menuitem], button")) if (each.getClientRects().length && hidden.includes(each.textContent.trim())) window.leftBehind.shown.push(each.textContent.trim());
      };
      requestAnimationFrame(look);
      return root;
    };
  }, HIDDEN);
  const faded = async (frame, what) => {
    const { fades, shown } = await until(() => frame.evaluate(() => { const { fades, shown } = window.leftBehind; if (!fades) return null; window.leftBehind = { fades: 0, shown: [] }; return { fades, shown }; }), `${what} fades`, 2000);
    must(!shown.length, `${what} shows ${[...new Set(shown)].join(", ")} as it goes`);
    return fades;
  };

  const STEPS = {
    async open() {
      await page.goto(`${url}?lang=${language}&${SIZE}&below=${BELOW}`);
      await page.waitForFunction(() => window.gallery, { timeout: 20000 });
      await page.evaluate(() => gallery.ready);
      await until(async () => (await doc())?.$("[data-ge-block]"), "the first document, to edit");
      await wait(600);
    },
    // An icon added to a document from its page, and the ones in it: drawn flat, everywhere, and a picker with something in it.
    async icons() {
      let d = await doc();
      await flat(d, "main aside > .doc-icon img");
      const [x, y] = await spot(await d.$("main h1"), [.1, .4]);
      await page.mouse.move(x, y, { steps: 4 });
      await press(await until(() => d.$(".ge-add-icon[data-shown]"), `"${t("添加图标")}" over the title`));
      await flat(d, "main .doc-header > .doc-icon img");
      await flat(await live(), `.row[data-path="${REPORT}"] img`);
      d = await doc();
      await press(await d.$("main aside > .doc-icon"));
      const pictures = await until(() => d.evaluate(() => {
        const all = [...document.querySelectorAll(".ge-picker-cell[data-emoji]")].filter((each) => each.getClientRects().length);
        const drawn = all.filter((each) => [each, ...each.querySelectorAll("*")].some((part) => /url\(/.test(getComputedStyle(part).backgroundImage) || part.localName === "img" || part.localName === "svg"));
        return all.length > 20 && drawn.length === all.length && all.length;
      }).catch(() => 0), "the callout's picker, with flat pictures in it");
      await page.keyboard.press("Escape");
      await wait(300);
      return `${pictures} pictures in the picker`;
    },
    // A menu that closes fades as it was, without the items the site hides.
    async menus() {
      const w = await live();
      const d = await doc();
      await listen(w);
      await listen(d);
      const away = async () => { const [x, y] = await spot(await (await doc()).$("main h1"), [.9, .5]); await page.mouse.click(x, y); };
      const open = {
        "a row's menu": async () => press(await row(REPORT), { button: "right" }),
        "the document's menu": async () => pressNamed(w, t("操作"), ".icon-btn"),
        "the folder's menu": async () => press(await until(() => w.evaluateHandle((words) => [...document.querySelectorAll(".sidebar *, aside *")].find((each) => !each.children.length && each.getClientRects().length && each.textContent.trim() === words) ?? null, t("我的文档")).then((each) => each.asElement()), "the folder's row"), { button: "right" }),
      };
      for (const [what, how] of Object.entries(open)) {
        await how();
        await until(() => w.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].some((each) => each.getClientRects().length)), `${what} opens`);
        await wait(250);
        await away();
        await faded(w, what);
        await wait(250);
      }
      await press(await d.$("main p"), { button: "right" });
      await wait(400);
      await page.keyboard.press("Escape");
    },
    // The whole screen, presenting: nothing of the sidebar under the document; and the cut foot back behind it.
    async present() {
      const w = await live();
      const foot = () => w.evaluate(() => ({ below: Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--site-below")) || 0, full: Boolean(document.fullscreenElement), tall: innerHeight, frame: Math.max(...[...document.querySelectorAll("iframe")].map((each) => each.getBoundingClientRect().bottom)) }));
      const was = await foot();
      must(was.below > 0, "nothing of the window is under the edge");
      await pressNamed(w, t("操作"), ".icon-btn");
      await pressNamed(w, t("演示视图"), ".menu-item");
      const on = await until(async () => { const now = await foot(); return now.full && now.below === 0 && now; }, "the whole screen, with no foot cut");
      await wait(400);
      must(Math.abs((await foot()).frame - on.tall) < 2, `the document ends ${Math.round(on.tall - (await foot()).frame)}px over the screen's end`);
      await page.keyboard.press("Escape");
      await w.evaluate(() => document.fullscreenElement && document.exitFullscreen());
      await until(async () => { const now = await foot(); return !now.full && Math.abs(now.below - was.below) < 1; }, "the window as it was");
      await wait(300);
    },
    // The search, with nothing typed: the files read last, none of them chosen until the visitor comes to one.
    async search() {
      await show(TRIP);
      const w = await live();
      await press(await w.$('[aria-label^="搜索"], [aria-label^="Search"]'));
      const rows = () => w.evaluate(() => [...document.querySelectorAll(".search-item")].map((each) => each.classList.contains("active")));
      await until(async () => (await rows()).length, "a file read before");
      must(!(await rows()).includes(true), "a file is chosen though the visitor came to none");
      await page.keyboard.press("ArrowDown");
      await until(async () => (await rows())[0], "the first chosen by its key");
      await page.keyboard.press("Escape");
      await wait(300);
    },
    // The button for a note at the right of a line the mouse is over: as each act rests, beside the empty box the last one opens (which goes to the line it is pressed on), and
    // under a mouse that lay still in the window while the act's own hand was there.
    async notes() {
      const enter = (name, how) => page.evaluate((name, how) => gallery.acts.enter(name, how), name, how);
      const away = () => page.mouse.move(5, 5);
      const plain = () => doc().then((d) => d.evaluateHandle((on) => [...document.querySelectorAll("main :is(p, li)")].find((each) => { const { top, bottom, width } = each.getBoundingClientRect(); return width > 200 && top > 0 && bottom < innerHeight && !each.closest("aside, figure, [data-doc-chart]") && each.textContent.trim() !== on; }), acts.more.on)).then((each) => each.asElement());
      const button = async () => (await doc()).$(".ge-note-add");
      const over = async (what) => {
        const [x, y] = await spot(await plain(), [.8, .5]);
        await page.mouse.move(x - 12, y, { steps: 3 });
        await page.mouse.move(x, y, { steps: 3 });
        return until(button, `the button for a note, ${what}`, 2500);
      };
      for (const name of ["agent", "write", "more"]) for (const play of [true, false]) {
        await enter(name, { play });
        await over(`"${name}" ${play ? "played" : "at its end at once"}`);
        await away();
      }
      const box = async () => (await doc()).evaluate(() => [...document.querySelectorAll(".ge-note-card")].map((each) => Math.round(each.getBoundingClientRect().top)));
      const [first] = await box();
      const [x, y] = await spot(await over("beside the empty box"));
      await page.mouse.move(x, y, { steps: 4 });
      await wait(120);
      await page.mouse.click(x, y);
      await until(async () => { const all = await box(); return all.length === 1 && all[0] !== first; }, "the empty box at the line pressed, and no other");
      await until(async () => (await doc()).evaluate(() => document.hasFocus() && document.activeElement.matches(".ge-note-card textarea")), "the box to write in");
      await press(await (await doc()).$("main h1"));
      await until(async () => !(await box()).length, "the box gone");
      const rest = await spot(await plain(), [.8, .5]);
      await enter("agent", { play: false });
      await page.mouse.move(rest[0] - 9, rest[1], { steps: 3 });
      await page.mouse.move(...rest, { steps: 3 });
      await enter("more");
      await until(button, "the button under a mouse that has not moved", 2500);
      await away();
      await page.evaluate(() => gallery.acts.leave("more"));
      await wait(400);
    },
    // The home page: all of it over the screen's edge, with nothing to scroll; and the wide card pushes the one it is dragged onto.
    async home() {
      const w = await live();
      await pressNamed(w, t("首页"), ".sidebar *, aside *");
      const d = await until(async () => { const each = await doc(); return (await each?.$(".gallery-card .gallery-stats, .gallery-card [data-doc-component='gallery/stats'] *").catch(() => null)) && each; }, "the home page");
      await wait(900);
      const { tall, seen } = await d.evaluate(() => ({ tall: document.documentElement.scrollHeight, seen: innerHeight }));
      must(tall <= seen, `the home page is ${tall - seen}px too tall for the window`);
      const at = () => d.evaluate(() => Object.fromEntries([...document.querySelectorAll(".gallery-card")].map((each) => [/gallery\/([\w-]+)/.exec(each.innerHTML)?.[1] ?? each.querySelector("[data-doc-component]")?.dataset.docComponent.split("/")[1], Number(each.dataset.y)])));
      const card = async (name) => (await d.evaluateHandle((name) => document.querySelector(`[data-doc-component="gallery/${name}"]`).closest(".gallery-card"), name)).asElement();
      const before = await at();
      const box = await (await card("stats")).boundingBox();
      const [x, y] = await spot(await card("stats"), [.5, .5]);
      await page.mouse.move(x, y, { steps: 4 });
      const [gx, gy] = await spot(await until(async () => d.$(".ge-board-grip[data-shown]"), "the card's grip"));
      await page.mouse.move(gx, gy, { steps: 4 });
      await page.mouse.down();
      await page.mouse.move(gx, gy + box.height * 1.1, { steps: 14 });
      await wait(300);
      await page.mouse.up();
      const after = await until(async () => { const now = await at(); return now.stats > before.stats && now; }, "the numbers further down");
      must(after.recent >= after.stats + 2, `the recent files stay at row ${after.recent} under the numbers at row ${after.stats}`);
      return `the numbers from row ${before.stats} to ${after.stats}, the recent files from ${before.recent} to ${after.recent}`;
    },
  };
  for (const [name, run] of Object.entries(STEPS)) {
    if (only.length && name !== "open" && !only.includes(name)) continue;
    const from = performance.now();
    const complaints = said.length;
    let result = "";
    try { result = (await run()) ?? ""; } catch (error) {
      tell(name, false, String(error.message ?? error).split("\n")[0]);
      if (pictures) await page.screenshot({ path: path.join(pictures, `hands-${name}-failed-${language}.png`) }).catch(() => {});
      if (name === "open") break;
      await page.keyboard.press("Escape").catch(() => {});
      continue;
    }
    const wrong = said.slice(complaints).filter((line) => !KNOWN.some((each) => each.test(line)));
    tell(name, !wrong.length, wrong.length ? `complained: ${wrong.join(" / ").slice(0, 700)}` : `${(performance.now() - from).toFixed(0)} ms${result ? `, ${result}` : ""}`);
    if (pictures) await page.screenshot({ path: path.join(pictures, `hands-${name}-${language}.png`) });
  }
}, { base: option("--base", "/"), width: 1536, height: 900, scale: 1.25, most: 180 });
process.exitCode = bad ? 1 : 0;
