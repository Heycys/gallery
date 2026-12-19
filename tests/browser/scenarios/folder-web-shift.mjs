import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { CASES, INPLACE_FILE, SCRIPT_FIRST_FILE, bigPage, longPage } from "../../fixtures/web-inplace/index.mjs";
import { SCALES, SCHEMES, compareWords, decodePng, openPreview, pixelDiff, regionsOf, sampleFrames, saidOf, saveFrames, snapshotWords, takeShot, withScaledFrame } from "../shift-meter.mjs";
import { expectedErrors, openSite } from "./folder-web.mjs";

// The shift meter's own proof (docs/testing.md "The shift meter"; tests/browser/shift-meter.mjs): that what the hard measure of a
// plain page edited in place (0 px) is taken with sees what it must, so that a 0 it says is a 0. folderWebShiftMeter, the samples
// first as they are said to be (tests/fixtures/web-inplace/index.mjs: 33 cases each with its targets, 2000 elements, past 2 MB, a
// script first), then on the sample (inplace.html) in a truly scaled window at 1×, 1.25×, 1.5× and 2×, light and dark: the scale
// is the window's own and the scheme reaches the page; two snapshots at rest equal word for word and pixel for pixel, a focused
// caret hidden; one word's paragraph pushed 1 px said as 1 px, those words alone, its pixels apart there alone, and put back 0;
// contenteditable="plaintext-only" on the paragraph written over indented lines said as ≥ 100 px (442 px here; the plan measured 217 px on another page),
// and taken off 0; a paragraph's padding moved over a 0.2 s transition said frame by frame, its frames between 0 and the end
// seen (what a word jumping for a moment is made of), Gallery's page and the workbench sampled alongside on one clock, once its
// screencast written as a strip and an animated PNG. Then the same page at 1.25× emulated (an unscaled window, CDP's
// deviceScaleFactor) lays its words out otherwise than the real 1.25× (what the measure must never be taken in), and every
// browser it opened is gone, its processes with it. GALLERY_SHIFT_FRAMES=<folder> keeps the screencast there.

/** A folder of the sample of plain-page editing (inplace.html), as a scenario registers one (openSite). */
export async function makeInplaceSite(t, name = "inplace") {
  const root = path.join(t.root, name);
  await fs.mkdir(root, { recursive: true });
  await fs.copyFile(INPLACE_FILE, path.join(root, "inplace.html"));
  return { root, id: null };
}

// The words of `selector` in the frame given a style for a moment (`style` an object of properties; null: taken off again), in
// the page's own world (as its scripts would), then two frames let pass.
const styleOf = (scaled, selector, style) => scaled.inner.evaluate(async (selector, style) => {
  const node = document.querySelector(selector);
  if (style) for (const [name, value] of Object.entries(style)) node.style.setProperty(name, value);
  else node.removeAttribute("style");
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}, selector, style);
// Where an element of the frame is in the window, CSS px.
const boxIn = async (scaled, selector) => {
  const at = await scaled.inner.evaluate((selector) => {
    const box = document.querySelector(selector).getBoundingClientRect();
    return { x: box.left, y: box.top, width: box.width, height: box.height };
  }, selector);
  const frame = (await regionsOf(scaled)).frame;
  return { x: frame.x + at.x, y: frame.y + at.y, width: at.width, height: at.height };
};
const within = (inner, outer, slack = 1) => Boolean(inner && outer) && inner.x >= outer.x - slack && inner.y >= outer.y - slack && inner.x + inner.width <= outer.x + outer.width + slack && inner.y + inner.height <= outer.y + outer.height + slack;
// The case's element scrolled to the frame's top third, at once (the sample's root scrolls smoothly: an instant scroll asked).
const scrollToCase = (scaled, selector) => scaled.inner.evaluate(async (selector) => {
  const node = document.querySelector(selector);
  scrollTo({ top: Math.max(0, node.getBoundingClientRect().top + scrollY - innerHeight / 3), behavior: "instant" });
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}, selector);

// The chrome.exe processes whose command line names one of `dirs` (the browsers' own user data folders): none once they are closed.
const chromesOf = (dirs) => {
  dirs = dirs.filter(Boolean);
  if (process.platform !== "win32" || !dirs.length) return [];
  const listed = spawnSync("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { $_.ProcessId.ToString() + ' ' + $_.CommandLine }"], { encoding: "utf8", windowsHide: true });
  return String(listed.stdout ?? "").split(/\r?\n/).filter((line) => dirs.some((dir) => line.includes(dir))).map((line) => Number(line.split(" ")[0]));
};
// A browser's own process still running (its ChildProcess not told of its exit: on Windows a pid answers process.kill(pid, 0)
// while a handle to the exited process is open, so the process object is asked).
const running = ({ chrome }) => Boolean(chrome?.pid) && chrome.exitCode === null && chrome.signalCode === null;

export async function folderWebShiftMeter(t, helpers) {
  // The samples themselves: the long page's 2000 elements, the big one past 2 MB, the script before the <meta charset>.
  const long = (longPage().match(/<(h2|p)>/g) ?? []).length;
  const big = Buffer.byteLength(bigPage());
  const early = await fs.readFile(SCRIPT_FIRST_FILE, "utf8");
  t.check(long === 2000 && big > 2 * 1024 * 1024 && early.indexOf("<script>") < early.indexOf("<meta charset"), "the samples: a long page of 2000 elements, a big one past 2 MB, a script before the <meta charset>", JSON.stringify({ long, big }));
  const site = await makeInplaceSite(t);
  const doc = await openSite(t, helpers, site, "inplace.html");
  const browsers = [];
  let real = null;
  for (const scale of SCALES) {
    for (const scheme of SCHEMES) {
      const label = `${scale}× ${scheme}`;
      await withScaledFrame(t, { scale, scheme, site, doc }, async (s) => {
        const chrome = s.browser.process();
        browsers.push({ chrome, pid: chrome?.pid, dir: (chrome?.spawnargs ?? []).find((arg) => arg.startsWith("--user-data-dir="))?.slice("--user-data-dir=".length) ?? null });
        const page = await s.inner.evaluate(() => ({ dpr: devicePixelRatio, dark: matchMedia("(prefers-color-scheme: dark)").matches }));
        const theme = await s.page.evaluate(() => document.documentElement.getAttribute("data-theme"));
        t.check(s.dpr === scale && page.dpr === scale, `${label}: the window's own scale, in the workbench and in the page's frame`, JSON.stringify({ workbench: s.dpr, frame: page.dpr }));
        t.check(page.dark === (scheme === "dark") && theme === scheme, `${label}: the scheme reaches the page and the workbench`, JSON.stringify({ page, theme }));
        // Once: every case of CASES in the sample, each of its targets there.
        if (scale === SCALES[0] && scheme === SCHEMES[0]) {
          const absent = await s.inner.evaluate((cases) => cases.flatMap(({ id, targets }) => [`[data-case="${id}"]`, ...targets].filter((selector) => !document.querySelector(selector))), CASES.map(({ id, targets }) => ({ id, targets })));
          t.check(CASES.length === 33 && absent.length === 0, `${label}: the sample's 33 cases, each with its targets`, JSON.stringify(absent));
        }

        // At rest: two snapshots equal word for word, two shots pixel for pixel (the frame and the top bar).
        const rest = await snapshotWords(s);
        const again = compareWords(rest, await snapshotWords(s));
        t.check(again.ok && again.max === 0 && again.compared > 150, `${label}: two snapshots at rest, 0 px over ${again.compared} words`, saidOf(again));
        const regions = await regionsOf(s);
        const shot = await takeShot(s);
        const still = pixelDiff(shot, await takeShot(s), { region: [regions.frame, regions.tools] });
        t.check(still.sameSize && still.differing === 0 && still.total > 100_000, `${label}: two shots at rest, 0 pixels apart`, JSON.stringify(still));
        // A caret blinking in the page (an element of it focused, editable): hidden, the shots a blink apart are still the same.
        const focused = '[data-case="1"] p';
        await s.inner.evaluate((selector) => {
          const node = document.querySelector(selector);
          node.setAttribute("contenteditable", "true");
          node.style.outline = "none";
          node.focus({ preventScroll: true });
          getSelection().collapse(node.firstChild, 4);
        }, focused);
        const blinkA = await takeShot(s);
        await t.sleep(650);
        const blink = pixelDiff(blinkA, await takeShot(s), { region: regions.frame });
        t.check(blink.differing === 0, `${label}: a caret hidden: a blink apart, 0 pixels`, JSON.stringify(blink));
        await s.inner.evaluate((selector) => {
          const node = document.querySelector(selector);
          node.removeAttribute("contenteditable");
          node.removeAttribute("style");
          node.blur();
          getSelection().removeAllRanges();
        }, focused);

        // One pixel: case 1's paragraph pushed right 1 px said as 1 px, its words alone; its pixels apart there alone; put back, 0.
        const moved = '[data-case="1"] p';
        await styleOf(s, moved, { position: "relative", left: "1px" });
        const one = compareWords(rest, await snapshotWords(s));
        const others = one.worst.filter((word) => word.case !== "1");
        t.check(one.max === 1 && one.maxY === 0 && one.moved > 10 && others.length === 0 && one.missing === 0, `${label}: 1 px to the right said as 1 px, case 1's words alone`, saidOf(one));
        const pushed = pixelDiff(shot, await takeShot(s), { region: [regions.frame, regions.tools] });
        t.check(pushed.differing > 0 && within(pushed.box, await boxIn(s, moved), 2), `${label}: its pixels apart, there alone`, JSON.stringify({ pushed, at: await boxIn(s, moved) }));
        await styleOf(s, moved, null);
        const back = compareWords(rest, await snapshotWords(s));
        t.check(back.ok && back.max === 0, `${label}: put back, 0 px`, saidOf(back));

        // plaintext-only on the paragraph written over indented lines: its white space kept, its words and those after it down.
        const indented = '[data-case="6"] p.indented';
        await scrollToCase(s, indented);
        const before = await snapshotWords(s);
        await s.inner.evaluate((selector) => document.querySelector(selector).setAttribute("contenteditable", "plaintext-only"), indented);
        const plain = compareWords(before, await snapshotWords(s));
        t.check(plain.max >= 100, `${label}: contenteditable="plaintext-only" over indented lines said as ≥ 100 px (${Math.round(plain.max)} px)`, saidOf(plain));
        await s.inner.evaluate((selector) => document.querySelector(selector).removeAttribute("contenteditable"), indented);
        const off = compareWords(before, await snapshotWords(s));
        t.check(off.ok, `${label}: taken off, 0 px`, saidOf(off));

        // A transition: the slow paragraph's padding to 40 px over 0.2 s, every frame sampled; the frames between 0 and 40 seen.
        const slow = '[data-case="11"] p.slow';
        await scrollToCase(s, slow);
        const filmed = scale === 1 && scheme === "light";
        const run = await sampleFrames(s, () => s.inner.evaluate((selector) => {
          const node = document.querySelector(selector);
          node.style.transition = "padding-left 0.2s linear";
          node.style.paddingLeft = "40px";
        }, slow), { target: slow, timeout: 3000, screencast: filmed });
        t.check(run.settled && Math.abs(run.last - 40) < 0.05, `${label}: the transition sampled to its end, 40 px`, JSON.stringify({ settled: run.settled, last: run.last, max: run.maxShift }));
        t.check(run.between.length >= 3, `${label}: its frames on the way seen (${run.between.length} between 0 and 40)`, JSON.stringify(run.between.slice(0, 12)));
        const clock = run.host.length > 3 && run.page.length > 3 && run.frame.length > 3 && Math.abs(run.host[0].t - run.frame[0].t) < 500 && Math.abs(run.page[0].t - run.frame[0].t) < 500;
        t.check(clock, `${label}: Gallery's page and the workbench sampled alongside, on one clock`, JSON.stringify({ frame: run.frame.length, host: run.host.length, page: run.page.length, first: [run.frame[0]?.t, run.host[0]?.t, run.page[0]?.t] }));
        // Once (1× light), the window's frames of it as CDP's screencast sent them, written as an offline strip and an animated PNG.
        if (filmed) {
          const dir = process.env.GALLERY_SHIFT_FRAMES ? path.resolve(process.env.GALLERY_SHIFT_FRAMES, "transition") : path.join(t.root, "frames");
          const saved = await saveFrames(run, dir, { clip: regions.frame, dpr: s.dpr, title: "padding-left 0 → 40 px, 0.2 s" });
          const strip = await fs.readFile(path.join(dir, "frames.png"));
          const first = decodePng(strip);
          const animated = strip.includes(Buffer.from("acTL")) && strip.includes(Buffer.from("fdAT"));
          t.check(saved.count >= 3 && animated && first.width === Math.round(regions.frame.width * s.dpr), `${label}: its screencast, ${saved.count} frames, written as a strip and an animated PNG`, JSON.stringify({ count: saved.count, animated, width: first.width, dir }));
        }
        await styleOf(s, slow, null);
        await t.sleep(400);

        // The words at 1.25× light, the whole page in the frame's own viewport, for the emulated one below.
        if (scale === 1.25 && scheme === "light") {
          await s.inner.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
          await t.sleep(200);
          real = { words: await snapshotWords(s, { all: true, origin: false, by: "order" }), viewport: s.viewport };
        }
      });
    }
  }

  // The same page at 1.25× emulated (a headful window as the real ones, unscaled, its scale CDP's deviceScaleFactor, its CSS size
  // the real one's; each word keyed by its place, the nodes being others): its words stand elsewhere (2.4 px at most when this was
  // written), so that a 0 an emulated scale says is no 0 at 1.25×. How far they stand from the emulated 1× is said beside, not held
  // (1.1 px then: the emulation lays out in CSS pixels, its glyphs placed otherwise than a real screen's).
  if (real) {
    await t.withBrowser({ headless: false, defaultViewport: null, args: [`--window-size=${real.viewport.width + 40},${real.viewport.height + 160}`, "--window-position=0,0", "--disable-features=CalculateNativeWinOcclusion"] }, async (browser) => {
      const chrome = browser.process();
      browsers.push({ chrome, pid: chrome?.pid, dir: (chrome?.spawnargs ?? []).find((arg) => arg.startsWith("--user-data-dir="))?.slice("--user-data-dir=".length) ?? null, emulated: true });
      const page = (await browser.pages())[0] ?? (await browser.newPage());
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
      const words = {};
      for (const dpr of [1.25, 1]) {
        await page.setViewport({ width: real.viewport.width, height: real.viewport.height, deviceScaleFactor: dpr });
        const frames = await openPreview(t, page, { site, doc, name: "inplace.html", fresh: true });
        if (!frames) break;
        await frames.inner.evaluate(() => document.fonts?.ready.then(() => true)).catch(() => {});
        await t.sleep(400);
        words[dpr] = { dpr: await frames.inner.evaluate(() => devicePixelRatio), words: await snapshotWords(frames.inner, { all: true, origin: false, by: "order" }) };
      }
      const emulated = words[1.25];
      const apart = emulated ? compareWords(real.words, emulated.words, { space: "frame" }) : null;
      t.check(Boolean(apart) && Math.abs(emulated.dpr - 1.25) < 0.001 && emulated.words.width === real.words.width && apart.compared > 1000 && apart.missing === 0 && apart.moved > 0, "1.25× emulated: the same page's words stand elsewhere than at 1.25× for real (the measure is the real one's)", apart ? `${saidOf(apart)} ${JSON.stringify({ dpr: emulated.dpr, width: [emulated.words.width, real.words.width], height: [emulated.words.height, real.words.height] })}` : "no emulated page");
      if (emulated && words[1]) {
        const flat = compareWords(words[1].words, emulated.words, { space: "frame" });
        console.log(`  (said) 1.25× emulated against 1×: ${flat.moved}/${flat.compared} words moved, at most ${flat.max} px; against 1.25× for real: ${apart.moved}/${apart.compared}, at most ${apart.max} px`);
      }
    });
  } else t.fail("no words measured at 1.25× light");

  // Every scaled browser gone, its processes with it.
  let left = [];
  let strays = [];
  for (let tries = 0; tries < 20; tries++) {
    left = browsers.filter(running).map(({ pid }) => pid);
    strays = chromesOf(browsers.map(({ dir }) => dir));
    if (!left.length && !strays.length) break;
    await t.sleep(250);
  }
  t.check(browsers.length === SCALES.length * SCHEMES.length + 1 && left.length === 0 && strays.length === 0, `all ${browsers.length} scaled browsers gone, none of their processes left`, JSON.stringify({ left, strays }));
  expectedErrors(t, "folderWebShiftMeter");
}
