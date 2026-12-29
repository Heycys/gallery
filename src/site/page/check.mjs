// The finished page used as a visitor uses it, in some three minutes: the page and the live window in it, together.
//
//   node src/site/page/check.mjs <the site (src/site/build-all.mjs --out)> [--only stands,plays,…] [--pictures <folder>]
//
//   stands   on every screen, in both languages: what there is to read is in the page before a script runs; the window stands at one place on the first screen and in
//            every act, and the screen's lower edge takes its share of it; the words of an act stand between the bar and the window, the second line in one row on a
//            screen 1440 wide and more; the Agent's window stands whole in the screen, and clear of the button for a note; nothing moves as the window goes live; the scrollbar is the page's own; the ending takes
//            little more than one screen, with two rows of gray under each way; every link leads somewhere, and away from the page only in a new tab
//   plays    the Agent's request is typed and sent by itself, and it does what is asked of it; then act by act with the keys: each is shown once and then asks the visitor, its
//            words sharp; the wheel over the window scrolls the page; back again, by the dots too; the Agent's window closed stays away; then the window goes up with the page
//   gives    the visitor's own system under the closing sentence, the skill's file, both commands copied, the questions, the other language at the same place
//   early    what is pressed in the picture before the window is live is answered at once and done as soon as it can be, on a slow line, where the Agent is done long before; and
//            where the window never will be live that is said
//   calm     with reduced motion each act stands there at its end, and nothing moves
//   lit      the light behind the window comes in once, weak, and none of it reaches the bar; the window's sidebar and top bar are glass before it, live or a picture, the top bar within three
//            levels of the page under it; another size of the window has another picture, and there is never more than one; the page's bar is glass while the window is behind it and closed
//            after that; and nothing of all this for whoever has transparency turned off
//   silent   without a script it is a page to read, pictures with it
//   phone    tap into any picture, switch examples, edit across keyboard scroll and resize, rotate before and after starting
// One line for each; 1 where something is not so, or anything complained.
import fs from "node:fs";
import path from "node:path";
import { drive, wait } from "../drive.mjs";
import { ACTS, BUILDS, LANGUAGES, REPOSITORY, SKILL } from "./words.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at === -1 ? fallback : process.argv[at + 1]; };
const folder = path.resolve(process.argv[2] ?? (() => { throw new Error("the built site is wanted"); })());
const only = option("--only", "").split(",").filter(Boolean);
const pictures = option("--pictures", null);
if (pictures) fs.mkdirSync(pictures, { recursive: true });
const site = JSON.parse(fs.readFileSync(path.join(folder, "site.json"), "utf8"));
const KNOWN = [/favicon\.ico/, /Content Security Policy/]; // (a document's own frame refuses what is not its own: so it does in Gallery)
const places = ["start", ...ACTS];

const must = (is, what) => { if (!is) throw new Error(what); };
const until = async (look, what, most = 9000) => { for (const from = performance.now(); performance.now() - from < most; await wait(40)) { const found = await look().catch(() => null); if (found) return found; } throw new Error(`not seen in ${most / 1000} s: ${what}`); };
// Pick a particular translation even on a Chinese test machine, or after a switch.
const address = (url, language) => `${url}${LANGUAGES[language].place}${language === "en" ? "?lang=en" : ""}`;
const plain = (words) => words.replace(/[\s\u00a0\u200b]/g, "");
/** What stands where, in px of the screen. */
const boxes = (page) => page.evaluate(() => {
  const box = (el) => { if (!el || getComputedStyle(el).visibility === "hidden" || getComputedStyle(el).display === "none") return null; const { x, y, width, height, right, bottom } = el.getBoundingClientRect(); return { x, y, width, height, right, bottom }; };
  const on = document.querySelector(".say.on");
  return {
    act: document.documentElement.dataset.act, wide: innerWidth, high: innerHeight, over: document.documentElement.scrollWidth - document.documentElement.clientWidth, y: scrollY,
    window: box(document.querySelector(".window")), agent: box(document.querySelector(".agent")), bar: box(document.querySelector(".bar")), head: box(on?.querySelector("h1, h2")), line: box(on?.querySelector(".line")),
    rows: (() => { const all = document.createRange(); all.selectNodeContents(on.querySelector(".tell")); const rects = [...all.getClientRects()].filter((each) => each.width > 2); return Math.round((Math.max(...rects.map((each) => each.bottom)) - Math.min(...rects.map((each) => each.top))) / parseFloat(getComputedStyle(on.querySelector(".line")).lineHeight)); })(),
    words: ["h1, h2", ".tell", ".try"].map((each) => on?.querySelector(each)?.textContent ?? ""), told: on?.hasAttribute("data-told"), shown: getComputedStyle(on).opacity,
  };
});
const go = (page, place) => page.evaluate((place) => { const a = Object.assign(document.createElement("a"), { href: place === "start" ? "#top" : `#${place}` }); document.body.append(a); a.click(); a.remove(); }, place);
const live = (page) => until(() => page.evaluate(() => document.documentElement.dataset.live === "yes"), "the window live", 60000);
const at = (page, name) => until(() => page.evaluate((name) => document.documentElement.dataset.act === name, name), `the page in "${name}"`).catch(async (error) => { throw new Error(`${error.message}; it is ${await page.evaluate(() => `in "${document.documentElement.dataset.act}" at ${Math.round(scrollY)}, ${location.pathname}${location.hash}`)}`); });
/** All that moves on the page has arrived. */
const still = (page) => until(() => page.evaluate(() => document.getAnimations().every((each) => each.playState !== "running" || each.effect.getTiming().iterations === Infinity)), "the page at rest");
const same = (a, b, what) => { for (const side of ["x", "y", "width", "height"]) must(Math.abs(a[side] - b[side]) < 0.5, `${what}: its ${side} is ${b[side].toFixed(1)}, was ${a[side].toFixed(1)}`); };
/** Whether the act's words are as sharp as the same drawn anew: Chrome may keep the letters as they were drawn on their way, between two rows of points. */
const sharp = async (page) => {
  const { x, y, width, height } = await page.$eval(".say.on", (each) => { const { x, y, width, height } = each.getBoundingClientRect(); return { x, y: y + scrollY, width, height }; });
  const look = () => page.screenshot({ clip: { x, y, width, height }, captureBeyondViewport: false });
  const came = await look();
  for (const display of ["none", ""]) await page.$eval(".say.on", async (each, display) => { each.style.display = display; await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); }, display);
  return Buffer.compare(came, await look()) === 0;
};
/** The button for a note, which comes at the right of a line the pointer rests on, is not under the Agent's window: asked of a line beside it. */
const noteClear = async (page, agent) => {
  const look = (of) => page.evaluate((of, { y, bottom }) => {
    const work = [...document.querySelectorAll(".window iframe")].find((each) => each.contentDocument?.querySelector(".app"));
    const paper = work.contentDocument.querySelector(".report-pane iframe.report-frame:not([data-pending]):not([data-warm])");
    const out = (el) => { let { left, right, top, bottom } = el.getBoundingClientRect(); for (const frame of [paper, work]) { const at = frame.getBoundingClientRect(), by = at.width / frame.contentWindow.innerWidth; [left, right] = [left, right].map((x) => at.left + x * by); [top, bottom] = [top, bottom].map((x) => at.top + x * by); } return { left, right, y: (top + bottom) / 2 }; };
    return [...paper.contentDocument.querySelectorAll(of)].map(out).find((each) => each.right > each.left && each.y > y && each.y < Math.min(bottom, innerHeight - 8)) ?? null;
  }, of, agent);
  const line = await look("main > p, main li:not(:has(ul, ol))");
  if (!line) return;
  await page.mouse.move(line.left + (line.right - line.left) * 0.6, line.y, { steps: 4 });
  const button = await until(() => look(".ge-note-add"), "the button for a note beside the Agent's window", 4000);
  must(button.right <= agent.x - 4, `the button for a note ends at ${Math.round(button.right)}, the Agent's window begins at ${Math.round(agent.x)}`);
  await page.mouse.move(agent.x / 2, 90); await until(async () => !(await look(".ge-note-add")), "the button for a note gone", 4000);
};
const snap = async (page, name) => { if (pictures) await page.screenshot({ path: path.join(pictures, `${name}.png`), captureBeyondViewport: false }); };
const resize = (page, width, height) => page.setViewport({ ...page.viewport(), width, height });
/** Counts the pictures of the light the page has made and not freed (before it is opened); how many there are, and the most there were at once. */
const countLights = (page) => page.evaluateOnNewDocument(() => {
  const all = new Set(); const [make, free] = [URL.createObjectURL, URL.revokeObjectURL]; window.lights = { made: 0, most: 0, get now() { return all.size; } };
  URL.createObjectURL = (it) => { const url = make.call(URL, it); if (/^image\//.test(it.type)) { all.add(url); window.lights.made += 1; window.lights.most = Math.max(window.lights.most, all.size); } return url; };
  URL.revokeObjectURL = (url) => { all.delete(url); free.call(URL, url); };
});
/** The gray of the screen at places of it, in px, each the mean of a small square. */
const grays = async (page, places) => page.evaluate(async (picture, places) => {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob()); const draw = new OffscreenCanvas(image.width, image.height).getContext("2d", { willReadFrequently: true }); draw.drawImage(image, 0, 0);
  return places.map(([x, y]) => { const { data } = draw.getImageData(Math.round(x * devicePixelRatio) - 4, Math.round(y * devicePixelRatio) - 4, 9, 9); let sum = 0; for (let i = 0; i < data.length; i += 4) sum += (data[i] + data[i + 1] + data[i + 2]) / 3; return sum / (data.length / 4); });
}, await page.screenshot({ encoding: "base64", captureBeyondViewport: false }), places);
const clean = (said) => { const wrong = said.filter((line) => !KNOWN.some((each) => each.test(line))); must(!wrong.length, `complained: ${wrong.join(" / ").slice(0, 600)}`); };

const WAYS = {
  stands: [["1536x730", "zh"], ["1536x730", "en"], ["1440x900", "zh"], ["1440x900", "en"], ["1920x1080", "zh"], ["1366x625", "zh"], ["1024x768", "en"]].map(([size, language]) => [`${size}.${language}`, { size, language }, async ({ page, url, said }) => {
    const words = LANGUAGES[language];
    const html = plain((await (await fetch(address(url, language))).text()).replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]*>/g, "").replaceAll("&amp;", "&").replaceAll("&quot;", '"'));
    const read = [words.first, ...Object.values(words.acts)].flatMap(({ headline, line }) => [headline, line]).concat(words.end.headline, words.end.line, words.end.more[0], words.command.code, words.skill.code, words.questions.all.flat(), words.app.about, words.command.about, words.skill.about);
    for (const each of read) must(html.includes(plain(each)), `not in the page before a script: "${each}"`);
    await page.evaluateOnNewDocument(() => { window.shifted = []; new PerformanceObserver((list) => { for (const each of list.getEntries()) if (each.value >= 1e-4) window.shifted.push(...each.sources.map(({ node }) => `${node?.nodeName}.${node?.className ?? ""} ${each.value.toFixed(4)}`)); }).observe({ type: "layout-shift", buffered: true });
      addEventListener("DOMContentLoaded", () => { const from = performance.now(); const look = () => { if (document.documentElement.classList.contains("wait")) requestAnimationFrame(look); else window.waited = performance.now() - from + 1; }; look(); }); });
    // (Less than that is the caret going on beside what is typed in the Agent's box.)
    // The first picture waits for the letters in the page, not for the file with the rest of them: that is held back until the words stand there.
    const net = await page.createCDPSession();
    const held = [];
    net.on("Fetch.requestPaused", ({ requestId }) => held.push(requestId));
    await net.send("Fetch.enable", { patterns: [{ urlPattern: "*.woff2" }] });
    await page.goto(address(url, language), { waitUntil: "domcontentloaded" });
    const waited = await until(() => page.evaluate(() => window.waited), "the words");
    must(waited < 250, `the words stood there ${Math.round(waited)} ms after they could have`);
    for (const each of held) await net.send("Fetch.continueRequest", { requestId: each });
    await net.send("Fetch.disable");
    await until(() => page.evaluate(() => document.readyState === "complete"), "all of the page");
    const first = await boxes(page);
    must((await page.evaluate(() => innerWidth - document.documentElement.clientWidth)) === 12, "the scrollbar is not the page's own");
    await live(page); await wait(500);
    const now = await boxes(page);
    for (const each of ["window", "agent", "head", "line"]) same(first[each], now[each], `the ${each} as the window goes live`);
    const shifted = await page.evaluate(() => window.shifted);
    must(!shifted.length, `something moved as the page came: ${shifted.join(", ")}`);
    const cut = first.window.bottom - first.high;
    must(cut / first.window.height > 0.12 && cut / first.window.height < 0.22, `the screen's edge takes ${Math.round((100 * cut) / first.window.height)} % of the window`);
    must(first.window.x >= 32 && first.window.width <= 1240, `the window is ${first.window.width} wide, ${first.window.x} from the screen's edge`);
    const seen = [`window ${Math.round(first.window.width)}x${Math.round(first.window.height)} at ${Math.round(first.window.y)}, ${Math.round(cut)} of it cut`];
    for (const place of places) {
      await go(page, place); await at(page, place); await still(page);
      if (place === "start") { await until(() => page.$(".agent-asks button"), "what else can be asked"); await wait(60); await still(page); }
      const { window: here, agent, bar, head, line, rows, words: shown, shown: whole, over, wide } = await boxes(page);
      same(first.window, here, `the window in "${place}"`);
      const mine = place === "start" ? words.first : words.acts[place];
      must(plain(shown.join("")) === plain(mine.headline + mine.line + (mine.try ?? "")), `the words in "${place}" are "${shown.join(" ")}"`);
      must(wide < 1440 || rows === 1, `the second line in "${place}" takes ${rows} rows`);
      must(+whole === 1, `the words in "${place}" are not all there: ${whole}`);
      must(head.y >= bar.bottom + 8 && line.bottom <= here.y - 14, `the words in "${place}" stand from ${Math.round(head.y)} to ${Math.round(line.bottom)}, the bar ends at ${bar.bottom}, the window begins at ${here.y}`);
      must(head.x >= here.x - 1 && head.right <= here.right + 1 && over <= 0, `the words in "${place}" are wider than the window, or the page than the screen`);
      must(Boolean(agent) === (place === "start"), `the Agent's window in "${place}": ${agent ? "there" : "gone"}`);
      if (agent) must(agent.x >= 0 && agent.right <= first.wide && agent.y > here.y + 40 && agent.bottom <= first.high - 8, `the Agent's window is not whole in the screen: ${JSON.stringify(agent)}`);
      if (agent && first.wide >= 1264) await noteClear(page, agent);
      if (place === "start") must(plain(await page.$eval(".agent", (el) => el.textContent)).includes(plain(words.agent.end.join(""))), "the Agent does not say that it is done");
      await snap(page, `${size}.${language}.${place}`);
    }
    await go(page, "download"); await until(() => page.evaluate(() => document.querySelector(".window").getBoundingClientRect().bottom < 60), "the window gone up", 4000); await wait(700);
    const end = await page.evaluate(() => { const top = document.querySelector(".end-words h2").getBoundingClientRect().top; const last = document.querySelector(".ways").getBoundingClientRect().bottom; return { top, last, high: innerHeight, bar: document.querySelector(".bar").getBoundingClientRect().bottom }; });
    must(end.top > end.bar + 24, "the closing sentence stands under the bar");
    must(await page.evaluate(() => { const [line, stage] = [parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hair")), document.querySelector(".stage").getBoundingClientRect().bottom]; return stage >= document.querySelector(".window").getBoundingClientRect().bottom + line - .01; }), "the stage takes the line at the window's lower edge, which goes up with it");
    must(end.last - end.top < end.high * 0.96, `the ending is ${Math.round(end.last - end.top)} px high on a screen of ${end.high}`);
    const about = await page.$$eval(".about", (all) => all.map((each) => each.offsetHeight / parseFloat(getComputedStyle(each).lineHeight)));
    must(first.wide < 1440 || about.join() === "2,2,2", `the gray words under the ways take ${about.join(", ")} rows`);
    seen.push(`the ending ${Math.round(end.last - end.top)} high, to ${Math.round(end.last)}`);
    await snap(page, `${size}.${language}.download`);
    const links = await page.$$eval("a[href]", (all) => all.map((each) => each.getAttribute("href")));
    const beside = await page.$$eval("a[href]", (all) => all.filter((each) => !each.matches(".build, .file, .bar-language") && (each.target === "_blank") !== !each.getAttribute("href").startsWith("#")).map((each) => each.textContent));
    must(!beside.length, `these do not open where they should: ${beside.join(", ")}`);
    for (const each of new Set(links)) {
      if (each.startsWith("#")) must(await page.$(each), `no place for ${each}`);
      else if (each.startsWith("/")) must((await fetch(new URL(each, url))).status === 200, `nothing at ${each}`);
      else must(each === REPOSITORY || each.startsWith(`${REPOSITORY}/`), `a link elsewhere: ${each}`);
    }
    for (const file of [...Object.values(BUILDS), SKILL]) must(links.includes(`${REPOSITORY}/releases/download/v${site.version}/${file(site.version)}`), `no link to ${file(site.version)}`);
    const notices = await (await fetch(`${url}third-party-notices.txt`)).text();
    for (const each of ["Inter", "Noto Sans SC", "Geist Mono"]) must(notices.includes(each), `the notices do not name ${each}`);
    clean(said);
    return seen;
  }]),

  plays: [["1536x730", "zh"], ["1440x900", "en"]].map(([size, language]) => [`${size}.${language}`, { size, language }, async ({ page, url, said }) => {
    const words = LANGUAGES[language];
    const seen = [];
    await page.goto(address(url, language), { waitUntil: "load" });
    const lines = () => page.$$eval(".agent-room li:not(.unseen)", (all) => all.map((each) => ({ who: each.className, words: each.textContent })));
    const box = () => page.$eval(".agent-typed", (el) => el.textContent);
    await until(async () => plain(await box()) === plain(words.agent.ask), "the request, typed", 6000);
    must((await lines()).length === 0, "the Agent is at work before anything was asked of it");
    await until(async () => (await box()) === "" && (await lines()).length, "the request sent, and the Agent at work", 3000);
    await live(page);
    const offered = await until(() => page.$$eval(".agent-asks button", (all) => all.length > 1 && all.map((each) => each.textContent)), "what else can be asked");
    must(plain((await lines()).at(-1).words) === plain(words.agent.end.join("")) && (await lines()).filter(({ who }) => who === "step").length === 2, `the Agent said ${JSON.stringify(await lines())}`);
    await wait(300); await still(page);
    await page.click(".agent-asks button");
    await until(async () => (await lines()).filter(({ who }) => who === "answer").length === 2, "the Agent's answer to what was pressed");
    await until(() => page.$$eval(".agent-asks button", (all, much) => all.length === much, offered.length - 1), "one less to be asked");
    await page.click(".agent-box input"); await page.keyboard.type("Hi"); await page.keyboard.press("Enter");
    await until(async () => plain((await lines()).at(-1).words) === plain(words.agent.own[0]), "an honest answer to the visitor's own words");
    { const { agent, window: here, high } = await boxes(page); must(agent.bottom <= high - 8 && agent.y > here.y + 40, "the Agent's window grew out of the screen, or over the window's upper part"); }
    for (const name of ACTS) {
      await page.keyboard.press("PageDown"); await at(page, name);
      const from = performance.now();
      await until(() => page.evaluate((name) => document.getElementById(name).hasAttribute("data-told"), name), `"${name}" shown to its end`);
      seen.push(`${name} ${((performance.now() - from) / 1000).toFixed(1)} s`);
      await wait(300); await still(page); must(await sharp(page), `the words of "${name}" stay as soft as they were on their way`);
    }
    // Back, act by act, and no act is shown a second time; where the Agent has spoken all of it stands there, and what it can be asked for anew.
    const visible = () => page.evaluate(() => [...document.querySelectorAll(".agent, .agent li")].every((each) => getComputedStyle(each).visibility === "visible"));
    for (const [press, name] of [["PageUp", ACTS.at(-2)], ["PageUp", ACTS.at(-3)], ["Home", "start"]]) { await page.keyboard.press(press); await at(page, name); await wait(400); }
    await until(async () => plain((await lines()).at(-1)?.words ?? "") === plain(words.agent.end.join("")) && (await page.$$(".agent-asks button")).length === offered.length && visible(), "the Agent's window as its act ends, back on the first screen", 3000);
    // Closed, it stays away; the dots lead anywhere.
    await still(page); await page.click(".agent-close"); await until(() => page.$(".agent[data-sunk]"), "the Agent's window gone", 2000);
    for (const [i, name] of [[3, ACTS.at(-1)], [0, "start"]]) {
      await (await page.$$(".dots a"))[i].click(); await at(page, name); await wait(500);
      must(await page.$eval(".dots [aria-current]", (each, i) => [...each.parentElement.children].indexOf(each) === i, i), `the dot of "${name}" is not the bright one`);
    }
    must(await page.$(".agent[data-sunk]"), "the Agent's window came back after it was closed");
    await go(page, ACTS.at(-2)); await at(page, ACTS.at(-2)); await wait(400);
    // The wheel over the window is the page's.
    const { window: here } = await boxes(page);
    const before = await page.evaluate(() => scrollY);
    await page.mouse.move(here.x + here.width * 0.6, here.y + 200);
    await page.mouse.wheel({ deltaY: -120 }); await wait(500);
    must((await page.evaluate(() => scrollY)) < before - 40, "the wheel over the window does not scroll the page");
    await go(page, ACTS.at(-1)); await at(page, ACTS.at(-1)); await wait(300);
    await page.keyboard.press("PageDown");
    await until(() => page.evaluate(() => { const { top } = document.querySelector(".end-words h2").getBoundingClientRect(); return top > 56 && top < innerHeight * 0.6; }), "one press after the last act the ending");
    clean(said);
    return seen;
  }]),

  // As a visitor on Windows, and as one on Linux, whom no build is offered first: whatever this runs on.
  gives: [["1536x730", "zh", "Windows"], ["1440x900", "en", "Windows"], ["1440x900", "zh", "Linux"]].map(([size, language, platform]) => [`${size}.${language}${platform === "Windows" ? "" : ".linux"}`, { size, language }, async ({ page, url, said, browser }) => {
    const words = LANGUAGES[language];
    await page.setUserAgent((await browser.userAgent()).replace("Headless", "").replace(/\([^)]*\)/, platform === "Linux" ? "(X11; Linux x86_64)" : "(Windows NT 10.0; Win64; x64)"), { platform, platformVersion: "", architecture: "x86", model: "", mobile: false });
    await browser.defaultBrowserContext().overridePermissions(new URL(url).origin, ["clipboard-read", "clipboard-write"]);
    await page.goto(address(url, language), { waitUntil: "load" });
    await until(() => page.evaluate(() => document.documentElement.dataset.system), "whose system it is");
    const system = await page.evaluate(() => [document.documentElement.dataset.system, document.querySelector(".own .build")?.dataset.system ?? "none", document.querySelectorAll(".build").length]);
    must(system[0] === (platform === "Windows" ? "windows" : "none") && system[0] === system[1] && system[2] === 3, `the visitor's system is ${system[0]}, the button for ${system[1]}, ${system[2]} builds in all`);
    await live(page); await go(page, "download"); await wait(1200);
    const led = await page.evaluate(() => scrollY);
    for (const [name, rows] of [["command", words.command.code], ["skill", words.skill.code]]) {
      await page.click(`[data-way="${name}"] button`);
      await until(() => page.evaluate(async (all) => (await navigator.clipboard.readText()).replaceAll("\r", "") === all, rows.join("\n")), `${name} in the clipboard`, 2000);
      must(await page.$(`[data-way="${name}"] [data-done]`), `${name}: nothing says that it was copied`);
    }
    // The closing sentence names the skill, and leads to its column: that is in sight, and lights up.
    await page.click(".end-words a"); await wait(400);
    must(await page.evaluate(() => { const way = document.getElementById("skill"); const { top, bottom } = way.getBoundingClientRect(); return top > 56 && bottom <= innerHeight && +getComputedStyle(way, "::before").opacity > .9; }), "the skill's column does not say that it was meant");
    await go(page, "questions"); await wait(900);
    const questions = await page.$$(".ask summary");
    for (const each of questions.slice(1, 3)) {
      const before = await each.evaluate((el) => el.getBoundingClientRect().top);
      await each.click(); await wait(700);
      must(await each.evaluate((el) => el.parentElement.open), "a question does not open");
      must(Math.abs((await each.evaluate((el) => el.getBoundingClientRect().top)) - before) < 1, "what was pressed moved");
    }
    must(await page.$eval('[data-way="skill"] .file', (each) => each.getBoundingClientRect().bottom <= each.closest(".do").querySelector(".copy").getBoundingClientRect().top + 1), "the skill's file does not stand over its command");
    // By the keyboard the closing is reached from the first screen, and stands where the press led.
    await go(page, "start"); await at(page, "start"); await until(() => page.evaluate(() => scrollY < 2), "the page back at its top"); await wait(300);
    await until(() => page.$(".agent-asks button"), "the Agent at rest");
    await page.focus(".agent input"); await page.keyboard.press("Tab");
    must(await page.evaluate(() => document.activeElement?.closest(".end-words") !== null), "the next stop after the Agent's box is not the closing's link to the skill");
    await page.keyboard.press("Tab");
    must(await page.evaluate(() => document.activeElement === document.querySelector(".own .build, .builds .build")), "the stop after that is not the first download");
    await until(() => page.evaluate((led) => Math.abs(scrollY - led) < 2, led), "the closing where a press on Download leads", 3000);
    // The link before everything else leads past the scene: what it leads to has the keyboard, and no frame around it.
    await go(page, "start"); await until(() => page.evaluate(() => scrollY < 2), "the page at its top"); await page.focus("a.skip"); await page.keyboard.press("Enter"); await wait(300);
    must(await page.evaluate(() => { const at = document.activeElement; return at?.tabIndex === -1 && at.matches("section, main, [id]") && getComputedStyle(at).outlineStyle === "none"; }), "a frame is drawn around the section the skip link leads to");
    // Two presses in a row, the first still on its way: the second counts.
    await go(page, "start"); await until(() => page.evaluate(() => scrollY < 2), "the page at its top again");
    await go(page, "download"); await wait(150); await go(page, "start");
    await until(() => page.evaluate(() => scrollY < 2 && document.documentElement.dataset.act === "start"), "the top, pressed on the way to the closing", 3000);
    // The other language, at the same act.
    await go(page, "download"); await wait(900); await go(page, "formats"); await at(page, "formats"); await until(() => page.evaluate(() => scrollY < document.querySelector(".scene").offsetHeight - document.querySelector(".stage").offsetHeight), "the page back in the scene"); await wait(200);
    await page.mouse.move(700, 180); await page.hover(".bar-language");
    await Promise.all([page.waitForNavigation({ waitUntil: "load" }), page.click(".bar-language")]);
    must((await page.evaluate(() => document.documentElement.lang)) !== words.html, "the language stays");
    await at(page, "formats");
    // Download pressed before the window is live: the files that open in it later do not take the page back.
    await page.goto(address(url, language), { waitUntil: "load" });
    must(!(await page.evaluate(() => document.documentElement.dataset.live)), "the window was live before anything could be pressed");
    await page.click('.bar a[href="#download"]');
    await live(page); await wait(700);
    const stands = await page.evaluate(() => scrollY);
    must(Math.abs(stands - led) < 2, `the window has taken the page from ${led} to ${stands}`);
    clean(said);
    return [`${system[0]} first`];
  }]),

  early: [["1536x730", "zh", "accept"], ["1440x900", "en", "file"], ["1536x730", "zh", "note"], ["1440x900", "zh", "blocked"]].map(([size, language, what]) => [`${size}.${language}.${what}`, { size, language, ...(what === "blocked" ? {} : { line: { mbit: 1.6, latency: 300 } }) }, async ({ page, url, said }) => {
    const words = LANGUAGES[language];
    if (what === "blocked") await page.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, "serviceWorker", { get: () => undefined }); });
    await page.goto(address(url, language), { waitUntil: "domcontentloaded" });
    const last = () => page.evaluate(() => [...document.querySelectorAll(".agent-room li:not(.unseen)")].at(-1)?.textContent ?? "");
    const [finished, possible] = words.agent.end;
    if (what === "note") { await wait(1200); await page.click('.dots a[href="#more"]'); }
    else await until(async () => (await last()) && plain(await last()) === plain(finished + possible.at(-1)), "the Agent done, and nothing said yet of what only a live window can do", 30000);
    must((await page.evaluate(() => document.documentElement.dataset.live)) === (what === "blocked" ? "no" : undefined), "the window is live already: this was not tried");
    /** Where a part of the window is on the page: `of` in the document's page (`doc`) or in the workbench's; the text of what is found. */
    const part = (frame, of, doc) => page.evaluate((frame, of, doc) => {
      const outer = [...document.querySelectorAll(`.window ${frame}`)].find((each) => getComputedStyle(each).visibility === "visible");
      const inner = doc ? outer?.contentDocument.querySelector("iframe[data-first-page], .report-pane iframe.report-frame:not([data-pending]):not([data-warm])") : null;
      const el = [...((inner ?? outer)?.contentDocument.querySelectorAll(of) ?? [])].filter((each) => each.getClientRects().length).at(-1);
      if (!el) return null;
      const [{ left, top, width, height }, at, box] = [el.getBoundingClientRect(), inner?.getBoundingClientRect() ?? { left: 0, top: 0 }, outer.getBoundingClientRect()];
      const by = box.width / outer.contentWindow.innerWidth;
      return { x: box.left + (at.left + left + Math.min(60, width / 2)) * by, y: box.top + (at.top + top + height / 2) * by, words: el.textContent.trim() };
    }, frame, of, doc);
    const [of, doc] = { file: ['.row[aria-label$=".md"]', false], note: [".ge-note-card textarea", true] }[what] ?? [".ge-changes:not([hidden]) button", true];
    const place = await until(() => part(".gallery-first.act", of, doc), "what is to be pressed, in the picture", 10000);
    await page.mouse.click(place.x, place.y);
    await until(() => page.$eval(".early", (el, say) => el.textContent === say && +getComputedStyle(el).opacity > .9, what === "blocked" ? words.window.failed : words.window.opening), "an answer to a press in the picture", 1000);
    await snap(page, `early.${what}`);
    if (what === "blocked") { must(plain(await last()) === plain(finished + possible.at(-1)), "the Agent asks for what cannot be done"); return ["said that it cannot be"]; }
    await live(page);
    if (what === "note") {
      await until(() => page.evaluate((of) => { const field = document.activeElement.contentDocument?.activeElement?.contentDocument?.activeElement; return field?.matches(of); }, of), "the caret in the box for a note, as was pressed", 6000);
      await page.keyboard.type("ok");
      await until(() => page.evaluate((of) => [...document.querySelector(".gallery-live").contentDocument.querySelectorAll("iframe.report-frame")].some((each) => each.contentDocument?.querySelector(of)?.value === "ok"), of), "the note as it was typed", 2000);
      clean(said);
      return ["done once it was live"];
    }
    await until(async () => plain(await last()) === plain(finished + possible) && !(await page.$(".sheet")) && (await page.$(".agent-asks button")), "the rest of what the Agent says, and what else can be asked", 6000);
    if (what === "accept") await until(async () => (await part(".gallery-live", "main h1", true)) && !(await part(".gallery-live", ".ge-changes:not([hidden]) button", true)), "the change accepted, as was pressed", 4000);
    else await until(async () => place.words.startsWith((await part(".gallery-live", "main h1", true))?.words), `"${place.words}" opened, as was pressed`, 4000);
    await until(() => page.$eval(".early", (el) => !el.textContent), "the line gone", 2000);
    await wait(900);
    if (what === "file") must(place.words.startsWith((await part(".gallery-live", "main h1", true))?.words), "the act took back the file the visitor had pressed");
    await snap(page, `early.${what}.after`);
    clean(said);
    return ["done once it was live"];
  }]),

  calm: [["1536x730.zh", { size: "1536x730", language: "zh" }, async ({ page, url, said }) => {
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.goto(address(url, "zh"), { waitUntil: "load" });
    await live(page);
    await until(() => page.evaluate((last) => document.querySelector(".agent").textContent.includes(last) && document.querySelector(".agent-asks button"), LANGUAGES.zh.agent.end.join("")), "what the Agent says at the end");
    for (const name of ACTS) {
      await page.keyboard.press("PageDown"); await at(page, name);
      await until(() => page.evaluate((name) => document.getElementById(name).hasAttribute("data-told"), name), `"${name}" at its end`);
      const moving = await page.evaluate(() => document.getAnimations().map((each) => each.effect?.getKeyframes().some(({ transform }) => transform && transform !== "none")).filter(Boolean).length);
      must(!moving, `${moving} things move in "${name}"`);
    }
    clean(said);
    return ["every act at its end"];
  }]],

  lit: [["1536x730", "zh", ""], ["1440x900", "en", ""], ["1536x730", "zh", "plain"]].map(([size, language, what]) => [`${size}.${language}${what && `.${what}`}`, { size, language }, async ({ page, url, said }) => {
    await countLights(page);
    if (what) { const media = await page.createCDPSession(); await media.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] }); }
    await page.goto(address(url, language), { waitUntil: "load" });
    const lit = () => page.evaluate(() => { const light = document.querySelector(".light"); return Boolean(light?.hasAttribute("data-lit") && getComputedStyle(light).opacity === "1"); });
    /** The grounds of the workbench's page in the window: how many have the picture in them. */
    const glass = () => page.evaluate(() => [...document.querySelectorAll(".window > .box > iframe")].filter((each) => getComputedStyle(each).visibility === "visible").map((each) => [".sidebar", ".topbar"].map((of) => { const it = each.contentDocument.querySelector(of); return Boolean(it) && each.contentWindow.getComputedStyle(it).backgroundImage.includes("url(\"blob:"); })));
    const bar = () => page.evaluate(() => { const bar = document.querySelector(".bar"), sheet = getComputedStyle(bar, "::before"); return { open: getComputedStyle(bar).backgroundColor.endsWith(", 0)"), glass: sheet.content !== "none" && sheet.visibility === "visible" && /blur/.test(sheet.backdropFilter) }; });
    const half = () => page.evaluate(() => { const [scene, stage] = [".scene", ".stage"].map((each) => document.querySelector(each)); scrollTo({ top: Math.round((scene.offsetHeight - stage.offsetHeight + innerHeight / 2) / 4) * 4, behavior: "instant" }); });
    if (what) {
      await live(page); await wait(1500);
      must((await page.evaluate(() => window.lights.made)) === 0 && !(await lit()) && !(await glass()).flat().some(Boolean), "a light where transparency is turned off");
      must((await page.$eval(".agent", (each) => getComputedStyle(each).backdropFilter)) === "none", "the Agent's window is glass where transparency is turned off");
      await half(); await wait(600);
      const now = await bar(); must(!now.open && !now.glass, "the bar is glass where transparency is turned off");
      clean(said);
      return ["no light, no glass"];
    }
    await until(lit, "the light"); const first = await page.evaluate(() => document.documentElement.dataset.live ?? "a picture");
    await until(async () => (await glass()).every((each) => each.every(Boolean)), "the window glass as the light is there");
    await live(page); await until(() => page.$("#start[data-told]"), "the first act shown"); await wait(400); await still(page);
    must((await glass()).every((each) => each.every(Boolean)), "the live window is no glass");
    must(/blur/.test(await page.$eval(".agent", (each) => getComputedStyle(each).backdropFilter)), "the Agent's window is no glass");
    const { window: here } = await boxes(page);
    const [ground, shoulder, side, top, paper] = await grays(page, [[here.x / 4, 80], [here.x - 8, here.y + 60], [here.right + 8, here.y + 180], [here.x + here.width * .62, here.y + 20], [here.x + here.width * .62, here.y + 52]]);
    must(shoulder - ground > 6 && shoulder - ground < 18 && side - ground > 4 && side - ground < 18, `the light behind the window is ${(shoulder - ground).toFixed(1)} levels over the ground at the left, ${(side - ground).toFixed(1)} at the right`);
    must(Math.abs(top - paper) <= 3, `the top bar's gray is ${top.toFixed(1)}, the page's under it ${paper.toFixed(1)}`);
    const seen = [`with ${first === "yes" ? "the live window" : first}`, `${shoulder.toFixed(1)} and ${side.toFixed(1)} on ${ground.toFixed(1)}`, `the top bar ${top.toFixed(1)}, the page ${paper.toFixed(1)}`];
    // Another size, twice in a row: the one that stands at the end counts.
    const [width, height] = size.split("x").map(Number);
    for (const [wide, high] of [[width - 90, height], [width - 180, height - 40]]) { await resize(page, wide, high); await wait(60); }
    must(!(await lit()), "the light stands where the window has been");
    await until(lit, "the light for another size"); await wait(300);
    must((await glass()).every((each) => each.every(Boolean)), "the window is no glass after its size has changed");
    const { most, now, made } = await page.evaluate(() => ({ most: window.lights.most, now: window.lights.now, made: window.lights.made }));
    must(now === 1 && most === 1 && made <= 3, `${made} pictures of the light were made, ${most} at once, ${now} are kept`);
    // A narrow window has none, and has it back once it is wide again.
    await resize(page, 800, height); await wait(400); must(!(await page.$eval(".light", (each) => each.getClientRects().length)), "a light where nothing is pinned");
    await resize(page, width, height); await until(lit, "the light, back"); must((await page.evaluate(() => window.lights.now)) === 1, "a picture of the light is not freed");
    // Up under the bar, and gone.
    must(!(await bar()).glass, "the bar is glass before anything is behind it");
    await half(); await wait(500); { const now = await bar(); must(now.open && now.glass, "the bar is no glass while the window goes up behind it"); } await snap(page, `${size}.${language}.half`);
    await go(page, "download"); await wait(1200); { const now = await bar(); must(!now.open && !now.glass, "the bar is not closed once the window has gone"); }
    clean(said);
    return seen;
  }]),

  silent: ["zh", "en"].map((language) => [`1440x900.${language}`, { size: "1440x900", language }, async ({ page, url }) => {
    const words = LANGUAGES[language];
    await page.setJavaScriptEnabled(false);
    await page.goto(address(url, language), { waitUntil: "load" }); await wait(400);
    const text = plain(await page.evaluate(() => { const hidden = []; for (const each of document.querySelectorAll("h1, h2, h3, .tell, .way p, summary")) { const { width, height } = each.getBoundingClientRect(); const { opacity, visibility } = getComputedStyle(each); if (!width || !height || opacity === "0" || visibility === "hidden") hidden.push(each.textContent); } return hidden.length ? `HIDDEN ${hidden.join(" / ")}` : document.body.innerText; }));
    must(!text.startsWith("HIDDEN"), `not to be seen without a script: ${text}`);
    for (const { headline, line, try: hand } of Object.values(words.acts)) { must(text.includes(plain(headline)) && text.includes(plain(line)), `not to be read: ${headline}`); must(!text.includes(plain(hand)), `asked to try what is not live: ${hand}`); }
    const [pictures, over] = await page.evaluate(() => [document.querySelectorAll(".still iframe.wide").length, document.documentElement.scrollWidth - document.documentElement.clientWidth]);
    must(over <= 0, "the page is wider than the screen");
    must(pictures === places.length, `${pictures} pictures of the window, not ${places.length}`);
    return [`${pictures} pictures`];
  }]),

  language: [["402x874", { size: "402x874", mobile: true }, async ({ page, url, said }) => {
    await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, "languages", { value: ["fr", "zh-Hant", "en"] }));
    await page.goto(`${url}?from=phone#write`, { waitUntil: "load" });
    await until(async () => page.url() === `${url}zh/?from=phone#write`, "Chinese with the original query and section");
    const switchTo = async (lang) => {
      await page.waitForSelector(".bar-language");
      await Promise.all([page.waitForNavigation({ waitUntil: "load" }), page.click(".bar-language")]);
      must(await page.evaluate((to) => document.documentElement.lang === to, lang), `manual switch to ${lang}`);
    };
    await switchTo("en");
    await page.goto(url, { waitUntil: "load" });
    must(page.url() === url, "the visitor's choice of English was lost");
    await switchTo("zh-CN");
    await page.goto(`${url}manual/`, { waitUntil: "load" });
    await until(async () => page.url() === `${url}zh/manual/`, "the manual follows the language choice");
    clean(said);
    return ["browser order, switch, return and manual"];
  }]],

  phone: ["zh", "en"].map((language) => [`390x844.${language}`, { size: "390x844", language, mobile: true }, async ({ page, url, said }) => {
    await page.setUserAgent("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36", { platform: "Android", platformVersion: "15", architecture: "", model: "K", mobile: true });
    await countLights(page);
    await page.goto(address(url, language), { waitUntil: "load" }); await wait(600);
    must(!(await page.$(".own .build")), "a build of the desktop app is offered as the phone's own");
    const now = await page.evaluate(() => ({ pinned: document.documentElement.hasAttribute("data-pinned"), over: document.documentElement.scrollWidth - document.documentElement.clientWidth, small: [...document.querySelectorAll("a, button, summary")].filter((each) => { const { width, height } = each.getBoundingClientRect(); return width && height && Math.max(height, parseFloat(getComputedStyle(each, "::before").height) || 0) < 40; }).map((each) => each.textContent.trim()) }));
    must(!now.pinned && now.over <= 0, `pinned: ${now.pinned}, ${now.over} px too wide`);
    must(!now.small.length, `too small for a finger: ${now.small.join(", ")}`);
    await snap(page, `phone.${language}`);
    for (const width of [320, 360, 402, 874, 430, 390]) {
      await resize(page, width, width === 874 ? 402 : 844); await wait(150);
      const bar = await page.evaluate(() => {
        const all = [...document.querySelectorAll(".bar > a, .bar-links a")].filter((each) => each.getClientRects().length), at = all.map((each) => each.getBoundingClientRect());
        return { github: all.some((each) => /^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(each.href)), clear: at.every(({ left, right }, index) => left >= 0 && right <= innerWidth && (!index || left >= at[index - 1].right)), rows: all.every((each) => { const words = document.createRange(); words.selectNodeContents(each); return words.getClientRects().length === 1; }), said: all.map((each) => each.textContent.trim()).join(" · ") };
      });
      must(bar.github && bar.clear && bar.rows, `the bar of a phone ${width} wide: ${JSON.stringify(bar)}`);
      const filled = await page.$$eval(`.still .box > iframe.${width > 600 ? "wide" : "phone"}`, (frames) => frames.length === 4 && frames.every((frame) => {
        const box = frame.parentElement.getBoundingClientRect(), view = frame.getBoundingClientRect();
        const size = !frame.classList.contains("phone") || Math.abs(frame.offsetWidth - 390 / .8) < 1;
        return size && +getComputedStyle(frame).zoom === 1 && ["left", "top", "right", "bottom"].every((side) => Math.abs(view[side] - box[side]) < 1);
      }));
      must(filled, `the previews should fill their boxes at ${width}px, with phone content at 80%`);
    }
    must(await page.evaluate(() => window.lights.made === 0 && ![...document.querySelectorAll(".light, .bar")].some((each) => each.matches(".light") ? each.getClientRects().length : getComputedStyle(each, "::before").content !== "none")), "something of the light is made on a phone");
    must(await page.evaluate(() => document.querySelectorAll(".still .tap").length === 4 && !document.querySelector(".gallery-live")), "four launchers before the first tap");
    const open = async (id) => {
      const button = await page.$(`#${id} .tap`);
      await button.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await button.tap();
      await until(() => page.evaluate((name) => {
        const view = document.querySelector(`.inline[data-screen="${name}"]:not([inert]) .gallery-live`);
        if (!view || document.querySelectorAll(".gallery-live").length !== 1) return false;
        const preview = document.querySelector(`#${name} .still .phone`);
        if (Math.abs(view.offsetWidth - preview.offsetWidth) > 1 || Math.abs(view.offsetHeight - preview.offsetHeight) > 1) return false;
        const a = view.getBoundingClientRect(), b = document.querySelector(`#${name} .still`).getBoundingClientRect();
        return ["top", "left", "right", "bottom"].every((key) => Math.abs(a[key] - b[key]) < 1);
      }, id), `the live window over ${id}`, 60000);
    };
    // Tap through both frames, as a finger does. Giving focus by script would miss a covered window.
    const press = async (selector) => {
      const spot = await until(() => page.evaluate((sel) => {
        const outer = document.querySelector(".inline .gallery-live");
        const inner = outer.contentDocument.querySelector(".report-pane .report-view > iframe.report-frame:not([data-pending]):not([data-warm]):not([data-site-going])");
        const field = inner?.contentDocument?.querySelector(sel);
        if (!field?.getClientRects().length) return null;
        const [a, b, c] = [outer, inner, field].map((el) => el.getBoundingClientRect());
        const scale = a.width / outer.offsetWidth;
        return { x: a.x + (b.x + c.x + 22) * scale, y: a.y + (b.y + c.y + c.height / 2) * scale };
      }, selector), selector);
      await page.touchscreen.tap(spot.x, spot.y);
    };
    const type = async (selector) => {
      const focused = () => page.evaluate((sel) => {
        const here = document.activeElement.contentDocument?.activeElement?.contentDocument?.activeElement;
        return here?.matches(sel) ? (here.value || here.textContent || "empty") : null;
      }, selector);
      await press(selector);
      await until(focused, `focus on ${selector}`);
      // A phone reveals the caret by shifting the enclosing page. This used to blur the editor.
      await page.evaluate(() => scrollBy(0, 112));
      await resize(page, 402, 530);
      await wait(200);
      must(await focused(), "focus lost as the keyboard came up");
      await page.keyboard.sendCharacter("试写");
      await until(async () => (await focused())?.includes("试写"), "typing after the keyboard opened");
      await resize(page, 402, 874);
    };
    const first = language === "zh" ? "write" : "start";
    await open(first);
    for (const [width, height] of [[874, 402], [402, 874]]) {
      await resize(page, width, height);
      await until(() => page.evaluate((id) => {
        const frame = document.querySelector(".inline .gallery-live");
        const outer = document.querySelector(`#${id} .box`).getBoundingClientRect(), inner = frame.getBoundingClientRect();
        return +getComputedStyle(frame).zoom === 1 && ["top", "left", "right", "bottom"].every((side) => Math.abs(outer[side] - inner[side]) < 1);
      }, first), `live window after rotation to ${width}px`);
    }
    await page.$eval(".inline", (el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await type("main h1[contenteditable=true]");
    await open(first === "start" ? "write" : "start");
    await type("main h1[contenteditable=true]");
    await open("formats");
    await press(".picker .picker-row:nth-child(2)");
    await until(() => page.evaluate(() => ![...document.querySelector(".inline .gallery-live").contentDocument.querySelectorAll(".report-frame")].some((frame) => frame.contentDocument?.querySelector(".picker .picker-row")?.getClientRects().length)), "table option selected");
    await open("more");
    await type(".ge-note-card textarea");
    clean(said);
    return ["four interactive examples, focus retained after scroll"];
  }]),
};

let bad = 0;
for (const [way, runs] of Object.entries(WAYS)) for (const [name, { size, mobile = false, line = null }, look] of runs) {
  if (only.length && !only.includes(way) && !only.includes(`${way}.${name}`)) continue;
  const [width, height] = size.split("x").map(Number);
  // 1536 px across are the 1920 points of a screen set to 125 %: there a line and a letter can lie between two rows of points.
  await drive(folder, look, { base: option("--base", "/"), width, height, mobile, line, ...(width === 1536 ? { scale: 0, args: ["--force-device-scale-factor=1.25"] } : { scale: mobile ? 2 : 1 }) })
    .then((seen) => console.log(`ok     ${way.padEnd(7)} ${name.padEnd(13)} ${seen.join("; ")}`), (error) => { bad += 1; console.log(`FAILED ${way.padEnd(7)} ${name.padEnd(13)} ${String(error.message ?? error).split("\n")[0]}`); });
}
process.exit(bad ? 1 : 0);
