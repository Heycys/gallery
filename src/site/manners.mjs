// How the site's window behaves in a page: whose the wheel and the keys are, what is said when it cannot be live, what stays after a visit, whose words are whose.
//
//   node src/site/manners.mjs <folder> [--only wheel,keys,…] [--pictures <folder>]
//
// (What Gallery itself does in it, and its acts: ./probe.mjs. The site has to be a whole build: a plain one has no first frame.)
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { doc, drive, FRAME, live, spot, until, wait } from "./drive.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at === -1 ? fallback : process.argv[at + 1]; };
const folder = path.resolve(process.argv[2] ?? "release/site");
const only = option("--only", "").split(",").filter(Boolean);
const pictures = option("--pictures", null);
const { acts } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "samples", "everyday", "en", "agent.json"), "utf8"));
const AGENTS = {
  iphone: ["Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1", "iPhone"],
  firefox: ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0", "Win32"],
};
const must = (truth, what) => { if (!truth) throw new Error(what); };
const middle = (page) => page.evaluate(() => { const { x, y, width, height } = document.querySelector("#gallery").getBoundingClientRect(); return [x + width * 0.62, Math.max(20, Math.min(innerHeight - 20, y + height / 2))]; });
const scrolled = async (page) => [await page.evaluate(() => Math.round(scrollY)), await (await doc(page)).evaluate(() => Math.round(document.scrollingElement.scrollTop))];
const opened = async (page, url, size = "") => { await page.goto(`${url}?start=load${size && `&size=${size}`}`); await page.evaluate(() => gallery.ready); };
/** The page's thread whose script is at an address with `name` in it runs `code` instead. */
const instead = (page, name, code) => page.evaluateOnNewDocument((name, code) => {
  const Own = window.Worker;
  window.Worker = class extends Own { constructor(script, more) { super(String(script).includes(name) ? URL.createObjectURL(new Blob([code], { type: "text/javascript" })) : script, more); } };
}, name, code);
const words = (page) => page.evaluate(() => document.querySelector(".gallery-said")?.textContent ?? "");
const enter = (page, name, how) => page.evaluate((name, how) => gallery.acts.enter(name, how), name, how);

/** `look` in the document, asked by the site's page (puppeteer loses the frames of a page Back shows again). */
const within = (page, look) => page.evaluate(`(${look})(document.querySelector(".gallery-live").contentDocument.querySelector(${JSON.stringify(FRAME)}).contentDocument)`);
/** The Agent is asked for something and does it, and it shows: its answer, the event, and the marks in the document. */
async function written(page) {
  const from = await page.evaluate(() => window.told.length);
  const said = await page.evaluate(() => gallery.agent.ask(gallery.agent.asks()[0].id));
  must(said.says === acts.agent.asks[0].says, `the Agent answers "${said.says}"`);
  await until(() => page.evaluate((from) => window.told.slice(from).some(([name]) => name === "waiting"), from), "the Agent's change after Back");
  await until(() => within(page, (inner) => inner.querySelectorAll(".ge-changes:not([hidden]) .ge-changes-plus").length > 0), "its marks after Back");
}

/** Every button and row of the first frame pressed once, each in a page of its own and before the live window is there: it comes up all the same. */
async function pressed({ page, url, said }) {
  const list = () => page.evaluate(() => {
    const frame = document.querySelector(".gallery-first");
    const { x, y } = frame.getBoundingClientRect();
    return [...frame.contentDocument.querySelectorAll("button, .row, .sb-page")].map((each) => { const box = (each.querySelector("svg") ?? each).getBoundingClientRect(); return { name: each.getAttribute("aria-label") ?? each.innerText.trim().slice(0, 20), x: x + box.x + box.width / 2, y: y + box.y + box.height / 2, seen: box.width > 0 && box.x >= 0 && box.x < frame.clientWidth }; }).filter(({ seen }) => seen);
  });
  const { isMobile } = page.viewport();
  let all = null;
  for (let at = 0; !all || at < all.length; at++) {
    await page.goto(`${url}?start=tap`);
    await page.waitForFunction(() => gallery.state === "waiting" && document.querySelector(".gallery-first")?.dataset.used);
    const now = await list();
    all ??= now;
    must(now.length > 3, "the first frame shows no buttons");
    const { name, x, y } = now[at];
    if (isMobile) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    const end = await page.evaluate(() => Promise.race([gallery.ready.then(() => "ready", (error) => error.message), new Promise((resolve) => setTimeout(resolve, 20000, "nothing started"))]));
    must(end === "ready", `"${name}" pressed before the window was live: ${end}`);
    must(!said.some((line) => line.includes("Gallery:")), `"${name}": ${said.at(-1)}`);
  }
  return `${all.length} pressed`;
}

const WAYS = {
  icons: pressed,
  thumbs: pressed,
  // The stills of the acts (./moments.mjs), each opened by itself: what the act rests with is in it, at the foot a page says is cut off.
  async stills({ page, url }) {
    const { acts: made } = JSON.parse(fs.readFileSync(path.join(folder, "site.json"), "utf8"));
    const HOLDS = { write: ".ge-pop [data-active]", agent: ".ge-changes:not([hidden]) .ge-changes-plus", formats: ".picker .picker-row:nth-child(2)", more: ".ge-note-card textarea" };
    let count = 0;
    for (const [language, each] of Object.entries(made)) for (const [act, sizes] of Object.entries(each)) for (const [size, file] of Object.entries(sizes)) {
      await page.goto(`${url}${file}?theme=dark&below=90`);
      const wrong = await page.evaluate((holds, act, size) => {
        const pages = [...document.querySelectorAll("iframe[data-first-page]")];
        if (!pages.length || pages.some((each) => !each.contentDocument?.body?.innerText.trim())) return "no document in it";
        if (pages.some((each) => each.contentDocument.documentElement.dataset.docTheme !== "dark") || document.documentElement.dataset.theme !== "dark") return "not dark";
        const foot = pages[0].getBoundingClientRect().bottom;
        if (Math.abs(innerHeight - foot - 90) > 1.5) return `its document ends ${Math.round(innerHeight - foot)} px over the foot`;
        if (act === "more" && size === "wide" && pages.length !== 2) return `${pages.length} documents`;
        const found = pages[0].contentDocument.querySelector(holds);
        const { x, y, width, height } = found?.getBoundingClientRect() ?? {};
        return !found ? `no ${holds}` : found.contains(pages[0].contentDocument.elementFromPoint(x + width / 2, y + height / 2)) ? null : `${holds} is not to be seen`;
      }, HOLDS[act], act, size);
      must(!wrong, `${file.split("/").pop()}: ${wrong}`);
      count += 1;
    }
    return `${count} stills`;
  },
  // A visitor's words saved in the very moment an Agent writes: the page is told of the two one after the other, each as its writer's. The pause between
  // the visitor's last letter and the Agent's write goes up by 10 ms from one time to the next, over the whole of what lies between two saves.
  async writers({ page, url }) {
    await opened(page, url);
    const after = "once they pass."; // (the end of a paragraph the Agent leaves alone)
    const [there, other] = [acts.agent.asks[1].edit[0].find, "<strong>741</strong>"]; // a number elsewhere, one way and back
    const line = await (await doc(page)).evaluateHandle((after) => [...document.querySelectorAll("main [data-ge-block]")].findLast((each) => each.textContent.trim().endsWith(after)), after);
    await page.mouse.click(...await spot(line, "end"));
    /** The words the visitor types, and all the rest (Gallery's own marks left out). */
    const parts = (text) => { const plain = text.replace(/ data-block-id="[^"]*"/g, ""); const at = plain.indexOf(after) + after.length; const end = plain.indexOf("</p>", at); return { mine: plain.slice(at, end), its: plain.slice(0, at) + plain.slice(end) }; };
    let was = parts(await page.evaluate(() => gallery.read(gallery.agent.file())));
    let typed = "";
    let writes = 0;
    for (let pause = 600, turn = 0; pause < 1020; pause += 10, turn += 1) { // (Gallery saves some 1.7 s after the last letter)
      const from = await page.evaluate(() => window.told.length);
      await page.keyboard.press("End");
      const letters = String.fromCharCode(97 + ((pause / 10) % 26)).repeat(3);
      await page.keyboard.type(letters);
      typed += letters;
      await wait(pause);
      const [find, to] = turn % 2 ? [other, there] : [there, other];
      must(await page.evaluate((find, to) => gallery.edit(gallery.agent.file(), [{ find, to }]), find, to), `${pause} ms: the Agent wrote nothing`);
      await until(() => page.evaluate(async (words, to) => { const now = await gallery.read(gallery.agent.file()); return now.includes(words) && now.includes(to) && window.told.findLast(([name]) => name === "changed")[1].text === now; }, typed, to), `${pause} ms: both in the file and told`);
      for (const { by, text } of await page.evaluate((from) => window.told.slice(from).filter(([name]) => name === "changed").map(([, { by, text }]) => ({ by, text })), from)) {
        const now = parts(text);
        if (by !== "visitor") must(now.mine === was.mine, `${pause} ms: "${now.mine.slice(was.mine.length)}", which the visitor typed, told as by ${by}`);
        if (by !== "agent") must(now.its === was.its, `${pause} ms: what the Agent wrote told as by ${by}`);
        was = now;
        writes += 1;
      }
      await wait(150);
    }
    return `${writes} writes told, 42 pauses`;
  },
  // On a computer the wheel moves the page until the visitor clicks into the window; a click outside gives it back.
  async wheel({ page, url }) {
    await opened(page, url, "860x420"); // (a window its document does not fit in)
    await page.mouse.move(...await middle(page));
    await page.mouse.wheel({ deltaY: 200 }); await wait(500);
    let [outside, inside] = await scrolled(page);
    must(outside > 100 && inside === 0, `before a click the wheel moved the page by ${outside} and the document by ${inside}`);
    await page.mouse.click(...await middle(page)); await wait(200);
    must(await page.evaluate(() => document.querySelector("#gallery").hasAttribute("data-active")), "a click did not make the wheel the window's");
    await page.mouse.wheel({ deltaY: 300 }); await wait(500);
    const next = await scrolled(page);
    must(next[1] > 100 && next[0] === outside, `after it the wheel moved the page by ${next[0] - outside} and the document by ${next[1]}`);
    await page.evaluate(() => scrollTo(0, 0)); await wait(100);
    await page.mouse.click(300, 30); await wait(100);
    await page.mouse.move(...await middle(page));
    await page.mouse.wheel({ deltaY: 200 }); await wait(500);
    [outside, inside] = await scrolled(page);
    must(outside > 100 && inside === next[1], `after a click outside the wheel moved the page by ${outside} and the document by ${inside - next[1]}`);
    // At its document's end the page goes on.
    await page.evaluate(() => scrollTo(0, 0)); await wait(100);
    await page.mouse.click(...await middle(page));
    for (let times = 0; times < 14; times++) { await page.mouse.wheel({ deltaY: 200 }); await wait(220); }
    must((await scrolled(page))[0] > 100, "at the end of the document the wheel stays in the window");
  },
  // The first frame does the same before the live window is there.
  async early({ page, url }) {
    await page.goto(`${url}?start=tap`);
    await page.waitForFunction(() => gallery.state === "waiting" && document.querySelector(".gallery-first")?.dataset.used);
    await page.mouse.move(...await middle(page));
    await page.mouse.wheel({ deltaY: 200 }); await wait(500);
    must(await page.evaluate(() => scrollY) > 100, "the wheel over the first frame did not move the page");
  },
  // While an act plays, the wheel over the window is the page's, the act goes on, and neither the keys nor the page's place are taken by it. Out of sight the same.
  async passing({ page, url }) {
    await opened(page, url);
    await page.evaluate(() => { document.querySelector("#log").hidden = true; }); // (as it grows and shrinks it moves the page itself)
    const names = Object.keys(acts);
    const held = () => page.evaluate(() => ({ at: Math.round(scrollY), focus: document.activeElement.localName, active: document.querySelector("#gallery").hasAttribute("data-active") }));
    for (const name of names) {
      await page.evaluate(() => scrollTo(0, 0));
      await page.mouse.move(...await middle(page));
      const going = enter(page, name);
      await wait(500);
      await page.mouse.wheel({ deltaY: 120 });
      must((await going) === "ended", `the wheel stops "${name}"`);
      const now = await held();
      must(now.at === 120, `the wheel over "${name}" moved the page by ${now.at}`);
      must(now.focus === "body" && !now.active, `"${name}" took the keys (${now.focus})`);
    }
    const files = await page.evaluate(() => gallery.files());
    await page.evaluate(() => scrollTo(0, 1e5)); await wait(200);
    const { at } = await held();
    must(at > 700, "the plain page is too short for this");
    for (const name of [...names, ...names.toReversed()]) must((await enter(page, name, name === names[0] ? undefined : { play: false })) === "ended", `"${name}" does not end out of sight`);
    for (const file of files) { await page.evaluate((file) => gallery.open(file), file); await wait(250); }
    await page.evaluate(() => gallery.agent.ask(gallery.agent.asks()[1].id));
    await wait(600);
    const now = await held();
    must(now.at === at, `something in the window took the page from ${at} to ${now.at}`);
    must(now.focus === "body", `something in the window took the keys (${now.focus})`);
  },
  // Escape and then Tab leaves the window for the next thing on the page; with Shift for the one before.
  async keys({ page, url }) {
    await opened(page, url);
    const where = () => page.evaluate(() => document.activeElement.dataset.do ?? (document.activeElement.id || document.activeElement.className));
    for (const [shift, to] of [[false, Object.keys(acts)[0]], [true, "out"]]) {
      await page.mouse.click(...await middle(page)); await wait(150);
      await page.keyboard.press("Tab"); await wait(50);
      must(await page.evaluate(() => document.activeElement.className === "gallery-live"), "Tab alone left the window");
      await page.keyboard.press("Escape");
      if (shift) await page.keyboard.down("Shift");
      await page.keyboard.press("Tab");
      if (shift) await page.keyboard.up("Shift");
      await wait(100);
      must((await where()) === to, `Escape, ${shift ? "Shift+" : ""}Tab went to "${await where()}", not to "${to}"`);
      must(!(await page.evaluate(() => document.querySelector("#gallery").hasAttribute("data-active"))), "the keys stayed the window's");
    }
    await page.focus("#out"); await page.keyboard.press("Tab"); await wait(100);
    must(await page.evaluate(() => document.activeElement.className === "gallery-live"), "Tab does not go into the window");
  },
  // Leaving right after a letter asks nothing and leaves nothing behind; Back begins anew, and an Agent's write shows.
  async leave({ page, url, said }) {
    await opened(page, url);
    await page.mouse.click(...await middle(page)); await page.keyboard.type("Words of a visitor");
    await page.goto(`${url}nowhere`); await wait(300);
    must(!said.some((line) => line.startsWith("dialog")), "it asked before it let go");
    must((await page.evaluate(() => JSON.stringify([Object.keys(localStorage), Object.keys(sessionStorage)]))) === "[[],[]]", "it left something in the browser's storage");
    await page.goBack(); await page.waitForFunction(() => window.gallery); await page.evaluate(() => gallery.ready); await wait(400);
    await written(page);
  },
  // The page kept by the browser and shown again by Back (one somebody clicked in is kept only sometimes, so nobody clicks here before):
  // the window is there with the words it had, an Agent's write shows, and one can type.
  async back({ page, url }) {
    await opened(page, url);
    await page.evaluate(async () => { const file = gallery.agent.file(); await gallery.write(file, (await gallery.read(file)).replace(/(<h1[^>]*>[^<]*)/, "$1 and words of a visitor")); window.left = true; });
    const heading = () => within(page, (inner) => inner.querySelector("main h1").textContent);
    await until(async () => (await heading()).includes("words of a visitor"), "the words");
    await wait(2000);
    await page.goto(`${url}nowhere`); await wait(300);
    await page.goBack(); await page.waitForFunction(() => window.gallery);
    must(await page.evaluate(() => window.left === true), "the browser did not keep the page, so this was not tried");
    const from = Date.now();
    await page.evaluate(() => gallery.ready);
    const took = Date.now() - from;
    must((await heading()).includes("words of a visitor"), "the words are gone");
    must((await page.$$(".gallery-live")).length === 1, "two windows are left");
    await written(page);
    await page.mouse.click(...await middle(page)); await page.keyboard.type("typed after");
    await until(() => page.evaluate(async () => (await gallery.read(gallery.agent.file())).includes("typed after")), "words typed after Back in the file");
    return `live again after ${took} ms`;
  },
  // Nothing runs: the first frame alone, and one line.
  async noscript({ page, url }) {
    await page.setJavaScriptEnabled(false);
    await page.goto(url); await wait(600);
    must(page.frames().some((frame) => /first\.en\.wide\.html/.test(frame.url())), "no first frame");
    must(/Scripts are off/.test(await page.$eval("noscript, main", (element) => element.ownerDocument.body.innerText)), "it says nothing");
  },
  async blocked({ page, url }) {
    await page.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, "serviceWorker", { get: () => undefined }); });
    await page.goto(url);
    must((await page.evaluate(() => gallery.ready.then(() => "ready", (error) => error.why))) === "blocked", "it did not say it was blocked");
    must(await words(page), "it says nothing");
    must(!(await page.$(".gallery-live")) && (await page.$(".gallery-first")), "the first frame did not stay");
    await page.mouse.click(...await middle(page)); await page.keyboard.type("nothing");
    must(!(await page.evaluate(() => document.querySelector(".gallery-first").contentDocument.querySelector("iframe").contentDocument.body.innerText.includes("nothing"))), "one types into a picture");
    must((await enter(page, "agent")) === "left", "an act plays in a window that is not live");
    return words(page);
  },
  async refused({ page, url }) {
    await page.evaluateOnNewDocument(() => { ServiceWorkerContainer.prototype.register = () => Promise.reject(new DOMException("not here", "SecurityError")); });
    await page.goto(url);
    must((await page.evaluate(() => gallery.ready.then(() => "ready", (error) => error.why))) === "blocked", "it did not say it was blocked");
    return words(page);
  },
  async broken({ page, url }) {
    await instead(page, "/server.js", "self.postMessage({ failed: 'broken by hand' })");
    await page.goto(url);
    must((await page.evaluate(() => gallery.ready.then(() => "ready", (error) => error.why))) === "failed", "it did not say it failed");
    must(await page.$(".gallery-first"), "the first frame did not stay");
    return words(page);
  },
  /** The pack of the window's files does not come: each of them is asked for by itself, and the window is live all the same. */
  async singly({ page, url, asked }) {
    await instead(page, "blob:", "self.onmessage = () => self.postMessage({ failed: 'no pack by hand' })");
    await page.goto(url);
    must((await page.evaluate(() => gallery.ready.then(() => "ready", (error) => error.why))) === "ready", "the window is not live");
    must(asked.some(({ name }) => name.endsWith("/server.js")) && !asked.some(({ name }) => name.endsWith(".zst")), "the files did not come by themselves");
  },
  /** What another build of the site left in the browser stays for a month: a tab opened before the site was published anew asks for it. Then it goes. */
  async builds({ page, url }) {
    await page.goto(url); await page.evaluate(() => gallery.ready);
    const DAY = 864e5;
    await page.evaluate(async (given) => { for (const [name, at] of given) { const cache = await caches.open(name); await cache.put("/gallery/g/x/app/file.js", new Response("words")); if (at) await cache.put("/gallery/used", new Response(String(at))); } },
      [["gallery-old", Date.now() - 31 * DAY], ["gallery-page-old", Date.now() - 31 * DAY], ["gallery-late", Date.now() - 29 * DAY], ["gallery-undated", 0], ["another-site", 0]]);
    await page.reload(); await page.evaluate(() => gallery.ready);
    const names = () => page.evaluate(() => caches.keys());
    await until(async () => !(await names()).some((name) => /old$/.test(name)), "what was left a month ago gone", 15000);
    await until(() => page.evaluate(async () => Date.now() - Number(await (await (await caches.open("gallery-undated")).match("/gallery/used"))?.text()) < 60000), "a build without a date seen today");
    const [left, own] = [await names(), await page.evaluate(() => /\/g\/([^/]+)/.exec(performance.getEntriesByType("resource").find(({ name }) => /\/g\/[^/]+\/gallery\.js/.test(name)).name)[1])];
    for (const name of ["gallery-late", "gallery-undated", "another-site", `gallery-${own}`]) must(left.includes(name), `"${name}" is gone; there are ${left.join(", ")}`);
  },
  /** A tab that was open before the site was published anew, looked at after it, with nothing left of what the browser fetched a while ago: what the acts open still opens in it, whole and with
   * its charts, and the new service worker does not take over in the middle of that, nor when the page is loaded again; it has its turn once no page of the site is open. */
  async older({ page, url, anew }) {
    const frames = fs.readdirSync(folder, { recursive: true }).filter((name) => path.basename(name) === "chart-frame.html").map((name) => name.split(path.sep));
    const [[kind, name]] = frames;
    must(frames.length === 1 && kind === "c" && name === createHash("sha256").update(fs.readFileSync(path.join(folder, ...frames[0]))).digest("hex").slice(0, 12), `the charts' frame is not at its content's address: ${frames.map((each) => each.join("/")).join(", ")}`);
    await page.goto(url); await page.evaluate(() => gallery.ready);
    const own = await page.evaluate(() => /\/g\/([^/]+)/.exec(performance.getEntriesByType("resource").find(({ name }) => /\/g\/[^/]+\/gallery\.js/.test(name)).name)[1]);
    await until(() => page.evaluate(async (own) => Boolean(await (await caches.open(`gallery-${own}`)).match("/gallery/used")), own), "the files of the acts kept", 30000);
    await wait(4000); // (the browser looks for a newer worker by itself a second after the last page of the window's, and until then an update asked for waits with it)
    anew();
    const cdp = await page.createCDPSession();
    await cdp.send("Network.enable"); await cdp.send("Network.clearBrowserCache");
    await page.evaluate(() => { void navigator.serviceWorker.getRegistration().then((registration) => registration.update()); });
    const files = await page.evaluate(() => gallery.acts.names.flatMap((name) => gallery.acts.files(name)).filter((file) => /\.(html|md)$/.test(file)));
    let charts = 0;
    for (const file of files) {
      await page.evaluate((file) => gallery.open(file), file);
      charts += await until(() => page.evaluate((file, frame) => {
        const doc = gallery.shown?.file === file && document.querySelector(".gallery-live").contentDocument.querySelector(frame)?.contentDocument;
        const all = doc ? [...doc.querySelectorAll("main [data-doc-chart]")] : [];
        return doc && doc.querySelector("main [data-ge-block][contenteditable='true']") && all.every((each) => each.querySelector("svg, iframe")) && 1 + all.length;
      }, file, FRAME), `"${file}" whole, with its charts, in a tab older than the site`) - 1;
    }
    must(charts > 0, "no file with a chart was opened");
    for (const name of await page.evaluate(() => gallery.acts.names)) must((await enter(page, name, { play: false })) === "ended", `"${name}" does not end in a tab older than the site`);
    const worker = () => page.evaluate(async () => { const { waiting, active } = await navigator.serviceWorker.getRegistration(); return { waiting: Boolean(waiting), at: active?.state, mine: navigator.serviceWorker.controller === active }; });
    await until(async () => (await worker()).waiting, "the new service worker waiting, not taking over under a live window", 8000);
    // (Each time with nothing asked for any more: a worker that is owed an answer by a page that has gone keeps its place for minutes.)
    await wait(3000); await page.reload(); await page.evaluate(() => gallery.ready);
    must((await worker()).waiting, "the new service worker took over as the page was loaded again");
    await wait(3000); await page.goto("about:blank"); await wait(2000);
    await page.goto(url); await page.evaluate(() => gallery.ready);
    const { waiting, at, mine } = await worker();
    must(!waiting && at === "activated" && mine, `with no page of the site open before, the new service worker is not there: waiting ${waiting}, the active one ${at}, the page's own ${mine}`);
    return `${files.length} files, ${charts} charts`;
  },
  // On a phone the page scrolls until the window is tapped; the tap starts it. Every act comes to its end there too, on a processor four times as slow as this one.
  async phone({ page, url }) {
    await page.goto(url);
    await page.waitForFunction(() => gallery.state === "waiting" && document.querySelector(".gallery-first")?.dataset.used);
    const cdp = await page.createCDPSession();
    const swipe = async () => {
      const [x, y] = await middle(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let at = 1; at <= 16; at += 1) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - at * 10 }] }); await wait(16); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await wait(400);
    };
    await swipe();
    const moved = await page.evaluate(() => Math.round(scrollY));
    must(moved > 60, `a finger on the first frame moved the page by ${moved}`);
    must((await page.evaluate(() => gallery.state)) === "waiting", "a swipe started it");
    await page.evaluate(() => scrollTo(0, 0));
    await page.touchscreen.tap(...await middle(page));
    await page.evaluate(() => gallery.ready); await wait(500);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    for (const name of Object.keys(acts)) for (const play of [true, false]) {
      must((await enter(page, name, { play })) === "ended", `"${name}" does not end`);
      await wait(400);
      const all = await within(page, (inner) => inner.body.innerText);
      const has = { write: acts.write.row, agent: acts.agent.edits[0].edit[0].to.replace(/<[^>]*>/g, ""), formats: acts.formats.cell.row[0], more: "Beijing" }[name];
      must(all.includes(has), `"${name}" rests without "${has}"`);
      if (name === "formats") must(await within(page, (inner) => [...inner.querySelectorAll(".dv-row")].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).some((row, at) => row.querySelector(".dv-num-words").textContent.trim() !== `${at + 1}`)), "its table is not sorted");
      if (pictures && play) await page.screenshot({ path: path.join(pictures, `manners-phone-${name}.png`) });
      await page.evaluate((name) => gallery.acts.leave(name), name);
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await page.touchscreen.tap(...await middle(page)); await wait(200);
    await swipe();
    const [outside, inside] = await scrolled(page);
    must(inside > 60 && outside < 20, `tapped, a finger moved the page by ${outside} and the document by ${inside}`);
    await page.touchscreen.tap(60, 20); await wait(200);
    await swipe();
    const after = await scrolled(page);
    must(after[0] > 60 && after[1] === inside, `after a tap outside a finger moved the page by ${after[0]} and the document by ${after[1] - inside}`);
    return words(page);
  },
  async firefox({ page, url }) { return named(page, url, "firefox"); },
  async iphone({ page, url }) { return named(page, url, "iphone"); },
};
/** A browser Gallery's editor is not tested in (by its name; the engine is still this Chrome's): the window works, and one line says so. */
async function named(page, url, name) {
  await page.setUserAgent({ userAgent: AGENTS[name][0], platform: AGENTS[name][1] });
  await page.evaluateOnNewDocument(() => { delete Navigator.prototype.userAgentData; });
  await opened(page, url);
  must(!(await page.evaluate(() => gallery.tested)), "it takes this browser for a tested one");
  const line = await words(page);
  must(line, "it says nothing");
  await wait(1200);
  const toast = await (await live(page)).evaluate(() => [...document.querySelectorAll(".toast.show")].map((each) => each.innerText.trim()).filter(Boolean).join(" / "));
  must(!toast, `Gallery says too: ${toast}`);
  return line;
}
const PHONES = ["phone", "iphone", "thumbs"];
const KNOWN = /favicon\.ico|Content Security Policy|nowhere/;
const LONG = { icons: 300, thumbs: 120, writers: 480, passing: 180, phone: 180, stills: 180 }; // s
const EXPECTED = { blocked: /Gallery:/, refused: /Gallery:/, singly: /Gallery: no pack by hand/, broken: /Gallery:|Failed to (load|fetch)|ERR_FAILED/ };
let bad = 0;
for (const [name, run] of Object.entries(WAYS)) {
  if (only.length && !only.includes(name)) continue;
  await drive(folder, async (given) => {
    let words = "";
    let good = true;
    try { words = (await run(given)) ?? ""; } catch (error) { good = false; words = String(error.message ?? error).split("\n")[0]; }
    const wrong = given.said.filter((line) => !KNOWN.test(line) && !EXPECTED[name]?.test(line));
    if (wrong.length) { good = false; words += ` | complained: ${wrong.join(" / ").slice(0, 600)}`; }
    if (pictures) await given.page.screenshot({ path: path.join(pictures, `manners-${name}.png`) }).catch(() => {});
    if (!good) bad += 1;
    console.log(`${good ? "ok    " : "FAILED"} ${name.padEnd(8)} ${words}`);
  }, { ...(PHONES.includes(name) ? { width: 390, height: 844, mobile: true } : { height: 900 }), most: LONG[name] });
}
process.exitCode = bad ? 1 : 0;
