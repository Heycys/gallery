// The shift meter (docs/testing.md "The shift meter"): whether the words of a plain page's live preview stay where they were while
// the reader edits it in place, to the last 1/64 px: a word that jumps for a frame when an edit starts or ends is the fault this
// is made to catch. Every measure here is taken in a browser whose screen is scaled for real (withScaledFrame: Chrome's
// --force-device-scale-factor, a window of its own), never in one that emulates a scale (CDP's deviceScaleFactor lays the page
// out in CSS pixels, its glyphs placed otherwise than on a real 125% screen: folderWebShiftMeter measures the same page both ways
// and finds its words apart, so that a 0 said under emulation is no 0 for a reader).
//
//   snapshotWords   every word of the frame (Intl.Segmenter's, white space left out) and its boxes (Range.getClientRects), by
//                   its text node and its offset in it; compareWords two of them, word by word, to Chrome's 1/64 px (0 is equal)
//   takeShot        the window's pixels (the caret hidden in the page: hideCaret); pixelDiff two of them in a region, rects
//                   left out (the words typed)
//   sampleFrames    every frame of a change, in the page and in Gallery's page round it (a requestAnimationFrame sampler in
//                   each, on one clock), and CDP's screencast of it; saveFrames writes the frames, a strip and an animated PNG
//
// Everything that reads the page runs in an isolated world of its frame (puppeteer's utility world): the page's own scripts
// changing String, Array or the DOM's prototypes change nothing measured. tests/browser/scenarios/folder-web-shift.mjs
// (folderWebShiftMeter) proves each of these sees what it must: one pixel, a frame between two, a scale that is real.
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { pageLink } from "../../src/shared/page-links.mjs";
import { KEYS } from "../../src/shared/renamed-storage.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The four screen scales and the two schemes every hard measure is taken at (the plan's 4.2: eight browsers). */
export const SCALES = Object.freeze([1, 1.25, 1.5, 2]);
export const SCHEMES = Object.freeze(["light", "dark"]);

// A function run in the isolated world of a frame (the page's own scripts never in it), or in its main world where puppeteer has
// no such world for it.
const inWorld = (frame, fn, ...args) => {
  const realm = typeof frame.isolatedRealm === "function" ? frame.isolatedRealm() : null;
  return realm ? realm.evaluate(fn, ...args) : frame.evaluate(fn, ...args);
};

// ---------- the scaled window ----------

// The live preview of plain page `doc` (its file id) of the registered folder `site` in a workbench page: { host, inner } (the
// Gallery page holding the frame, and the page's own frame on the content source), once the page says it is ready (`ready`: a
// function run in the frame, by default its body's data-ready, which the samples set last), or null.
async function liveFrames(page, site, doc, { ready = () => document.body?.dataset.ready === "1", timeout = 30000 } = {}) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    for (const host of page.frames()) {
      if (host.isDetached() || !host.url().includes(`/~${site.id}/generated/${doc}.html`)) continue;
      const element = await host.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
      const inner = host.childFrames().find((child) => /^http:\/\/127\.0\.0\.1:\d+\/c\//.test(child.url()) && !child.isDetached());
      if (!inner) continue;
      if (ready && !(await inner.evaluate(ready).catch(() => false))) continue;
      return { host, inner };
    }
    await sleep(100);
  }
  return null;
}

/**
 * Workbench page `page` (of any browser) at the live preview of plain page `doc` (its file id) of registered folder `site`, named
 * `name` (its file's name: the address's words), loaded anew (`fresh`: by way of about:blank, where the page is at that address
 * already); { host, inner } once the frame's page says it is ready (`ready`, liveFrames'), or null.
 */
export async function openPreview(t, page, { site, doc, name = "inplace.html", ready, fresh = false } = {}) {
  if (fresh) await page.goto("about:blank");
  const address = `${t.home()}#~${site.id}/${pageLink({ slug: doc, title: name })}`;
  await page.goto(address, { waitUntil: "load" });
  const options = ready === undefined ? {} : { ready };
  // A window that came up slowly (a new profile's first page, a busy machine) loaded once more before it is given up.
  const frames = await liveFrames(page, site, doc, options);
  if (frames) return frames;
  console.log(`  (openPreview: no live preview yet, loaded again; frames: ${JSON.stringify(page.frames().map((frame) => frame.url().slice(0, 100)))})`);
  await page.goto("about:blank");
  await page.goto(address, { waitUntil: "load" });
  return liveFrames(page, site, doc, options);
}

/**
 * `use` given the live preview of plain page `doc` (its file id: the sidebar row's) of the studio's registered folder `site`
 * ({ id }: addByCommand's), in a browser of its own whose screen is scaled by `scale` for real (--force-device-scale-factor, a
 * window of `width` × `height` CSS px, headful by default: as a reader's Chrome draws, its text antialiased as on the screen),
 * in `scheme` ("light" | "dark": the page's prefers-color-scheme and the workbench's theme). It gets { browser, page (the
 * workbench), host (Gallery's page round the frame), inner (the page's own frame), cdp (the workbench page's CDP session),
 * scale, scheme, dpr, viewport }; the browser is closed after it, whatever it did, its processes ended (t.withBrowser), and
 * `use`'s answer returned. The caret is hidden in the page from the start (hideCaret: every measure compares it hidden).
 * Never an emulated scale (CDP's deviceScaleFactor): see the top of this file.
 */
export async function withScaledFrame(t, { scale = 1, scheme = "light", site, doc, name = "inplace.html", width = 1280, height = 900, headless = false, ready, caret = false } = {}, use) {
  const args = [`--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`, "--window-position=0,0", "--disable-features=CalculateNativeWinOcclusion"];
  return t.withBrowser({ headless, defaultViewport: null, args }, async (browser) => {
    const page = (await browser.pages())[0] ?? (await browser.newPage());
    const origin = new URL(t.home()).origin;
    await page.evaluateOnNewDocument((key, scheme, origin) => {
      if (location.origin !== origin) return;
      try { localStorage.setItem(key, JSON.stringify(scheme)); } catch {}
    }, KEYS.theme, scheme, origin);
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    const frames = await openPreview(t, page, { site, doc, name, ready });
    if (!frames) throw new Error(`withScaledFrame: no live preview of ${name} at ${scale}× ${scheme}`);
    const cdp = await page.createCDPSession();
    const scaled = { browser, page, host: frames.host, inner: frames.inner, cdp, scale, scheme, site, doc, name };
    await frames.inner.evaluate(() => document.fonts?.ready.then(() => true)).catch(() => {});
    if (!caret) await hideCaret(scaled);
    const view = await page.evaluate(() => ({ dpr: devicePixelRatio, width: innerWidth, height: innerHeight }));
    Object.assign(scaled, { dpr: view.dpr, viewport: { width: view.width, height: view.height } });
    await settle(scaled);
    return use(scaled);
  });
}

/** Until two snapshots of the frame in a row are the same (the page's fonts, its first frames, Gallery's fade-in done), at most `timeout` ms. */
export async function settle(scaled, { timeout = 4000, every = 120 } = {}) {
  const until = Date.now() + timeout;
  let last = await snapshotWords(scaled.inner, { origin: scaled });
  while (Date.now() < until) {
    await sleep(every);
    const now = await snapshotWords(scaled.inner, { origin: scaled });
    if (compareWords(last, now).ok) return true;
    last = now;
  }
  return false;
}

/** The caret drawn transparent in the frame's page from now on (an adopted sheet, so the page's DOM is not written: its own observers see nothing), or shown again (`show`). */
export const hideCaret = (scaled, { show = false } = {}) => inWorld(scaled.inner ?? scaled, (show) => {
  const state = (globalThis.__galleryShift ??= { ids: new WeakMap(), next: 0 });
  if (!state.caret) {
    state.caret = new CSSStyleSheet();
    state.caret.replaceSync("*, *::before, *::after { caret-color: transparent !important; }");
  }
  const others = document.adoptedStyleSheets.filter((sheet) => sheet !== state.caret);
  document.adoptedStyleSheets = show ? others : [...others, state.caret];
  return true;
}, show);

// ---------- words ----------

// Run in the frame: every word of the page's text nodes under `root` (a selector; the body), white space left out, with its boxes
// (Range.getClientRects, the frame's viewport) as [left, top, right, bottom]; those of a node not drawn left out, and with `all`
// false those wholly outside the viewport too. A word's key is its text node's id (one per node for the life of the document,
// so that a node whose words change keeps its id), its offset in the node and its words: a word typed before it, which moves its
// offset, makes it another word (compareWords counts it missing, not moved). `mark` (a selector) flags the words in that element
// `in` (compareWords' onlyBefore). Each word says the case it is in (its closest [data-case]).
const SNAPSHOT = ({ root = null, all = false, mark = null, ignore = null, by = "node" } = {}) => {
  const state = (globalThis.__galleryShift ??= { ids: new WeakMap(), next: 0 });
  const idOf = (node) => {
    let id = state.ids.get(node);
    if (id === undefined) {
      state.next += 1;
      id = state.next;
      state.ids.set(node, id);
    }
    return id;
  };
  const top = root ? document.querySelector(root) : document.body;
  const marked = mark ? document.querySelector(mark) : null;
  const width = innerWidth;
  const height = innerHeight;
  const words = [];
  if (top) {
    const segmenter = new Intl.Segmenter(document.documentElement.lang || undefined, { granularity: "word" });
    const range = document.createRange();
    const SKIP = new Set(["script", "style", "noscript", "template", "textarea", "option", "title"]);
    const shown = (rect) => all || (rect.right >= 0 && rect.left <= width && rect.bottom >= 0 && rect.top <= height);
    const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    let order = 0;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!/\S/.test(node.data)) continue;
      const parent = node.parentElement;
      if (!parent || SKIP.has(parent.localName) || (ignore && parent.closest(ignore))) continue;
      order += 1;
      range.selectNodeContents(node);
      const whole = range.getBoundingClientRect();
      if ((!whole.width && !whole.height) || !shown(whole)) continue;
      const id = idOf(node);
      const where = parent.closest("[data-case]")?.getAttribute("data-case") ?? null;
      const inside = Boolean(marked && marked.contains(node));
      for (const { segment, index } of segmenter.segment(node.data)) {
        if (!/\S/.test(segment)) continue;
        range.setStart(node, index);
        range.setEnd(node, index + segment.length);
        const rects = [];
        let seen = false;
        for (const box of range.getClientRects()) {
          rects.push([box.left, box.top, box.right, box.bottom]);
          if (shown(box)) seen = true;
        }
        if (!rects.length || !seen) continue;
        words.push({ key: `${by === "order" ? `o${order}` : id}:${index}:${segment}`, word: segment, node: id, at: index, rects, case: where, in: inside });
      }
    }
  }
  return { time: performance.timeOrigin + performance.now(), scrollX, scrollY, width, height, dpr: devicePixelRatio, words };
};

// Where the frame's viewport stands in the window, CSS px: its element's box (puppeteer's, in the main frame's viewport) inside
// its border and padding; { x: 0, y: 0 } where it is the window's own.
async function originOf(frame) {
  const element = await frame.frameElement().catch(() => null);
  if (!element) return { x: 0, y: 0 };
  const box = await element.boundingBox();
  const edge = await element.evaluate((node) => {
    const style = getComputedStyle(node);
    return { x: parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft), y: parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) };
  });
  return box ? { x: box.x + edge.x, y: box.y + edge.y } : { x: 0, y: 0 };
}

/**
 * A snapshot of every word of `frame` (a frame of the page, scaled.inner; or `scaled` itself): { time (the page's clock,
 * performance.timeOrigin + now), scrollX, scrollY, width, height, dpr, origin (where the frame's viewport is in the window, CSS
 * px), words: [{ key, word, node, at, rects: [[left, top, right, bottom]…] (the frame's viewport), case, in }] }. `root` a
 * selector (the body), `all` words outside the viewport too, `mark` a selector whose words are flagged `in`, `ignore` a selector
 * whose words are left out. `origin: false` leaves the frame's place out (compareWords then compares in the frame's viewport).
 * `by: "order"` keys each word by its text node's place among the page's (the n-th with words, under `root`) in place of the
 * node's own id: what compares the same page in two browsers or two loads, whose nodes are others (never a page edited between).
 */
export async function snapshotWords(frame, { root = null, all = false, mark = null, ignore = null, origin = true, by = "node" } = {}) {
  const target = frame.inner ?? frame;
  const snapshot = await inWorld(target, SNAPSHOT, { root, all, mark, ignore, by });
  snapshot.origin = origin ? await originOf(target) : { x: 0, y: 0 };
  return snapshot;
}

// The box round all of a word's boxes.
const unionOf = (rects) => rects.reduce((box, [left, top, right, bottom]) => [Math.min(box[0], left), Math.min(box[1], top), Math.max(box[2], right), Math.max(box[3], bottom)], [Infinity, Infinity, -Infinity, -Infinity]);

/**
 * Two snapshots compared word by word (each of `a` by its key in `b`): how far each moved, the largest of the four edges of each
 * of its boxes and of the box round them, to Chrome's 1/64 px (no tolerance: 0 is equal). `space`: "window" (each frame's viewport
 * moved by its origin: what the reader sees move, the default), "frame" (the frame's viewport), "document" (plus its scroll).
 * `exclude` a function of a word (true: not compared) or a list of cases; `onlyBefore` ({ top, bottom, x? }: the caret's line in
 * `a`'s frame viewport) compares the words flagged `in` (snapshotWords' mark) only where they stand wholly above that line, or with
 * `x` on it and wholly left of `x` (left-aligned words before the caret), the others of them skipped. A word of `a` that `b` has
 * not is `missing` (a word typed before it moves its key), one of `b` alone `added`. Returns { ok (nothing moved, nothing missing),
 * max, maxX, maxY, compared, moved, missing, added, skipped, split (words whose boxes are not as many), worst: the 12 that moved
 * most, missingKeys, addedKeys, scroll: { dx, dy } }.
 */
export function compareWords(a, b, { space = "window", exclude = null, onlyBefore = null } = {}) {
  const shiftOf = (snapshot) => (space === "window" ? snapshot.origin ?? { x: 0, y: 0 } : space === "document" ? { x: snapshot.scrollX, y: snapshot.scrollY } : { x: 0, y: 0 });
  const [sa, sb] = [shiftOf(a), shiftOf(b)];
  const cases = Array.isArray(exclude) ? new Set(exclude.map(String)) : null;
  const skip = typeof exclude === "function" ? exclude : cases ? (word) => cases.has(String(word.case)) : () => false;
  const before = (word) => {
    if (!onlyBefore || !word.in) return true;
    const last = word.rects[word.rects.length - 1];
    if (last[3] <= onlyBefore.top) return true;
    return onlyBefore.x !== undefined && onlyBefore.x !== null && word.rects.length === 1 && last[1] >= onlyBefore.top - 0.5 && last[3] <= onlyBefore.bottom + 0.5 && last[2] <= onlyBefore.x;
  };
  const byKey = new Map(b.words.map((word) => [word.key, word]));
  const moved = [];
  let compared = 0, skipped = 0, split = 0, max = 0, maxX = 0, maxY = 0;
  const missingKeys = [];
  for (const word of a.words) {
    if (skip(word) || !before(word)) {
      skipped += 1;
      continue;
    }
    const other = byKey.get(word.key);
    if (!other) {
      missingKeys.push(word.key);
      continue;
    }
    compared += 1;
    const pairs = [[unionOf(word.rects), unionOf(other.rects)]];
    if (word.rects.length === other.rects.length) word.rects.forEach((rect, index) => pairs.push([rect, other.rects[index]]));
    else split += 1;
    let dx = 0, dy = 0;
    for (const [one, two] of pairs) {
      dx = Math.max(dx, Math.abs(two[0] + sb.x - (one[0] + sa.x)), Math.abs(two[2] + sb.x - (one[2] + sa.x)));
      dy = Math.max(dy, Math.abs(two[1] + sb.y - (one[1] + sa.y)), Math.abs(two[3] + sb.y - (one[3] + sa.y)));
    }
    const d = Math.max(dx, dy);
    if (d > 0 || word.rects.length !== other.rects.length) moved.push({ key: word.key, word: word.word, case: word.case, dx, dy, d, lines: [word.rects.length, other.rects.length], from: word.rects[0], to: other.rects[0] });
    max = Math.max(max, d);
    maxX = Math.max(maxX, dx);
    maxY = Math.max(maxY, dy);
  }
  const inA = new Set(a.words.map((word) => word.key));
  const addedKeys = b.words.filter((word) => !inA.has(word.key)).map((word) => word.key);
  moved.sort((x, y) => y.d - x.d);
  return {
    ok: moved.length === 0 && missingKeys.length === 0,
    max, maxX, maxY, compared, moved: moved.length, missing: missingKeys.length, added: addedKeys.length, skipped, split,
    worst: moved.slice(0, 12), missingKeys: missingKeys.slice(0, 12), addedKeys: addedKeys.slice(0, 12),
    scroll: { dx: b.scrollX - a.scrollX, dy: b.scrollY - a.scrollY },
  };
}

/** Of a comparison, the line a check says: the largest move, how many words moved of how many, the worst few, what went missing. */
export const saidOf = (result) => JSON.stringify({ max: result.max, moved: `${result.moved}/${result.compared}`, missing: result.missing, added: result.added, scroll: result.scroll, worst: result.worst.slice(0, 4).map(({ word, case: where, dx, dy, lines }) => ({ word, case: where, dx, dy, lines })), missingKeys: result.missingKeys.slice(0, 4) });

// ---------- pixels ----------

// A PNG of 8 bits a channel, not interlaced (what Chrome's screenshots and screencast frames are), as { width, height, data:
// RGBA bytes }; a grey, grey and alpha, RGB or palette one turned into RGBA.
export function decodePng(buffer) {
  const bytes = Buffer.from(buffer);
  if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let at = 8;
  let width = 0, height = 0, depth = 0, color = 0, interlace = 0;
  let palette = null, alpha = null;
  const data = [];
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") [width, height, depth, color, interlace] = [body.readUInt32BE(0), body.readUInt32BE(4), body[8], body[9], body[12]];
    else if (type === "PLTE") palette = body;
    else if (type === "tRNS") alpha = body;
    else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  if (depth !== 8 || interlace !== 0) throw new Error(`decodePng: depth ${depth}, interlace ${interlace} not read`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  const raw = zlib.inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const lines = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = lines.subarray(y * stride, (y + 1) * stride);
    const up = y ? lines.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? out[x - channels] : 0;
      const above = up ? up[x] : 0;
      const corner = up && x >= channels ? up[x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += left;
      else if (filter === 2) value += above;
      else if (filter === 3) value += (left + above) >> 1;
      else if (filter === 4) {
        const p = left + above - corner;
        const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - above), Math.abs(p - corner)];
        value += pa <= pb && pa <= pc ? left : pb <= pc ? above : corner;
      }
      out[x] = value & 0xff;
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    const from = index * channels;
    let r, g, b, a = 255;
    if (color === 0) [r, g, b] = [lines[from], lines[from], lines[from]];
    else if (color === 4) [r, g, b, a] = [lines[from], lines[from], lines[from], lines[from + 1]];
    else if (color === 2) [r, g, b] = [lines[from], lines[from + 1], lines[from + 2]];
    else if (color === 6) [r, g, b, a] = [lines[from], lines[from + 1], lines[from + 2], lines[from + 3]];
    else {
      const entry = lines[from];
      [r, g, b] = [palette[entry * 3], palette[entry * 3 + 1], palette[entry * 3 + 2]];
      a = alpha && entry < alpha.length ? alpha[entry] : 255;
    }
    rgba.set([r, g, b, a], index * 4);
  }
  return { width, height, data: rgba };
}

// A chunk of a PNG: its length, type, body and CRC.
const chunk = (type, body) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
  return Buffer.concat([head, body, sum]);
};
// RGBA bytes of `width` × `height` as the deflated scanlines of a PNG (no filter).
const scanlines = (width, height, data) => {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return zlib.deflateSync(raw, { level: 6 });
};
/** RGBA `images` ([{ width, height, data }…], all of one size) as one PNG, or with more than one an animated PNG, each shown for its `delays` ms (100 each when none). */
export function encodePng(images, delays = []) {
  const [{ width, height }] = images;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header)];
  if (images.length === 1) return Buffer.concat([...parts, chunk("IDAT", scanlines(width, height, images[0].data)), chunk("IEND", Buffer.alloc(0))]);
  const control = Buffer.alloc(8);
  control.writeUInt32BE(images.length, 0);
  control.writeUInt32BE(0, 4);
  parts.push(chunk("acTL", control));
  let sequence = 0;
  images.forEach((image, index) => {
    const frame = Buffer.alloc(26);
    frame.writeUInt32BE(sequence++, 0);
    frame.writeUInt32BE(width, 4);
    frame.writeUInt32BE(height, 8);
    frame.writeUInt32BE(0, 12);
    frame.writeUInt32BE(0, 16);
    frame.writeUInt16BE(Math.max(1, Math.min(65535, Math.round(delays[index] ?? 100))), 20);
    frame.writeUInt16BE(1000, 22);
    frame.set([0, 0], 24);
    parts.push(chunk("fcTL", frame));
    const body = scanlines(width, height, image.data);
    if (index === 0) parts.push(chunk("IDAT", body));
    else {
      const numbered = Buffer.alloc(4);
      numbered.writeUInt32BE(sequence++, 0);
      parts.push(chunk("fdAT", Buffer.concat([numbered, body])));
    }
  });
  parts.push(chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}

// RGBA `image`'s part inside `rect` (device px, { x, y, width, height }, clamped to it).
function cropOf(image, rect) {
  const x = Math.max(0, Math.floor(rect.x));
  const y = Math.max(0, Math.floor(rect.y));
  const width = Math.max(1, Math.min(image.width - x, Math.ceil(rect.width)));
  const height = Math.max(1, Math.min(image.height - y, Math.ceil(rect.height)));
  const data = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) image.data.copy(data, row * width * 4, ((y + row) * image.width + x) * 4, ((y + row) * image.width + x + width) * 4);
  return { width, height, data };
}

/** Where things are in the workbench window, CSS px ({ x, y, width, height }): the page's frame (`frame`) and the top bar (`tools`: its buttons and the title). */
export async function regionsOf(scaled) {
  const origin = await originOf(scaled.inner);
  const size = await scaled.inner.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const tools = await scaled.page.evaluate(() => {
    const bar = document.querySelector(".topbar")?.getBoundingClientRect();
    return bar ? { x: bar.left, y: bar.top, width: bar.width, height: bar.height } : null;
  });
  return { frame: { x: origin.x, y: origin.y, width: size.width, height: size.height }, tools };
}

/** The top bar's buttons, each { tool (its data-tool, else its label), x, width }: what D24 holds the same before and after a save. */
export const toolsOf = (scaled) => scaled.page.evaluate(() => [...document.querySelectorAll(".topbar button, .topbar [role=button]")].filter((node) => node.offsetWidth > 0).map((node) => {
  const box = node.getBoundingClientRect();
  return { tool: node.dataset.tool ?? node.getAttribute("aria-label") ?? node.textContent.trim().slice(0, 20), x: box.left, width: box.width };
}));

/**
 * The window's pixels now (the whole viewport at its device pixels, PNG), the caret hidden in the page first (`hideCaret`, which
 * withScaledFrame did already unless asked not to): { png, dpr, at (Date.now()) }. pixelDiff compares two.
 */
export async function takeShot(scaled, { hideCaret: hidden = true } = {}) {
  if (hidden) await hideCaret(scaled);
  const png = Buffer.from(await scaled.page.screenshot({ type: "png", captureBeyondViewport: false }));
  return { png, dpr: scaled.dpr ?? (await scaled.page.evaluate(() => devicePixelRatio)), at: Date.now() };
}

const decoded = new WeakMap();
const imageOf = (shot) => {
  if (!decoded.has(shot)) decoded.set(shot, decodePng(shot.png));
  return decoded.get(shot);
};

/**
 * How many device pixels differ between two shots (takeShot's) inside `region` (CSS px rects of the window, one or a list: by
 * default the whole window) and outside every rect of `outside` (the words typed, say). A pixel differs where any channel does by
 * more than `threshold` (0: any). Returns { differing, total, sameSize, box (CSS px round the differing ones, or null) }.
 */
export function pixelDiff(a, b, { region = null, outside = [], threshold = 0 } = {}) {
  const [one, two] = [imageOf(a), imageOf(b)];
  if (one.width !== two.width || one.height !== two.height) return { differing: Infinity, total: 0, sameSize: false, box: null };
  const dpr = a.dpr;
  const device = (rect) => ({ x0: Math.max(0, Math.floor(rect.x * dpr)), y0: Math.max(0, Math.floor(rect.y * dpr)), x1: Math.min(one.width, Math.ceil((rect.x + rect.width) * dpr)), y1: Math.min(one.height, Math.ceil((rect.y + rect.height) * dpr)) });
  const regions = (region ? (Array.isArray(region) ? region : [region]) : [{ x: 0, y: 0, width: one.width / dpr, height: one.height / dpr }]).filter(Boolean).map(device);
  const holes = (Array.isArray(outside) ? outside : [outside]).filter(Boolean).map(device);
  const counted = new Uint8Array(one.width * one.height);
  let differing = 0, total = 0;
  let box = null;
  for (const { x0, y0, x1, y1 } of regions) {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const index = y * one.width + x;
        if (counted[index]) continue;
        counted[index] = 1;
        if (holes.some((hole) => x >= hole.x0 && x < hole.x1 && y >= hole.y0 && y < hole.y1)) continue;
        total += 1;
        const at = index * 4;
        if (Math.abs(one.data[at] - two.data[at]) > threshold || Math.abs(one.data[at + 1] - two.data[at + 1]) > threshold || Math.abs(one.data[at + 2] - two.data[at + 2]) > threshold || Math.abs(one.data[at + 3] - two.data[at + 3]) > threshold) {
          differing += 1;
          box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + 1), Math.max(box[3], y + 1)] : [x, y, x + 1, y + 1];
        }
      }
    }
  }
  return { differing, total, sameSize: true, box: box ? { x: box[0] / dpr, y: box[1] / dpr, width: (box[2] - box[0]) / dpr, height: (box[3] - box[1]) / dpr } : null };
}

// ---------- frames ----------

// Run in the page's frame: a requestAnimationFrame sampler of the words of `target` (a selector) and the blocks `around` it (that
// many element siblings before and after, climbing to a parent's where it has none), and of whether the page edits there (the
// focused element editable, the contenteditable closest to the target and its value, the selection's kind and whether it is in
// the target), every frame until stopped, each sample stamped on the window's clock; `calm` how many frames in a row were the
// same as the one before.
const FRAME_SAMPLER = ({ target, around = 1, token }) => {
  const state = (globalThis.__galleryShift ??= { ids: new WeakMap(), next: 0 });
  const element = document.querySelector(target);
  const blocks = [];
  if (element) {
    const sideways = (from, step) => {
      let node = from;
      for (let level = 0; node && level < 6; level++) {
        const next = step < 0 ? node.previousElementSibling : node.nextElementSibling;
        if (next) return next;
        node = node.parentElement;
      }
      return null;
    };
    let before = element;
    let after = element;
    const earlier = [];
    for (let count = 0; count < around; count++) {
      before = before && sideways(before, -1);
      after = after && sideways(after, 1);
      if (before) earlier.unshift(before);
      if (after) blocks.push(after);
    }
    blocks.unshift(...earlier, element);
  }
  const idOf = (node) => {
    let id = state.ids.get(node);
    if (id === undefined) {
      state.next += 1;
      id = state.next;
      state.ids.set(node, id);
    }
    return id;
  };
  const segmenter = new Intl.Segmenter(document.documentElement.lang || undefined, { granularity: "word" });
  const range = document.createRange();
  const sampler = { token, samples: [], calm: 0, last: "", stop: false };
  state.sampler = sampler;
  const tick = () => {
    if (sampler.stop) return;
    const words = [];
    for (const block of blocks) {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!/\S/.test(node.data)) continue;
        const id = idOf(node);
        for (const { segment, index } of segmenter.segment(node.data)) {
          if (!/\S/.test(segment)) continue;
          range.setStart(node, index);
          range.setEnd(node, index + segment.length);
          const rects = [];
          for (const box of range.getClientRects()) rects.push([box.left, box.top, box.right, box.bottom]);
          if (rects.length) words.push({ key: `${id}:${index}:${segment}`, word: segment, rects, in: element.contains(node) });
        }
      }
    }
    const active = document.activeElement;
    const selection = getSelection();
    const owner = element?.closest("[contenteditable]");
    const edit = { focused: Boolean(active?.isContentEditable), tag: active?.localName ?? null, contenteditable: owner ? owner.getAttribute("contenteditable") : null, editable: Boolean(element?.isContentEditable) };
    const chosen = { type: selection?.type ?? "None", collapsed: selection?.isCollapsed ?? true, inTarget: Boolean(selection?.anchorNode && element?.contains(selection.anchorNode)) };
    const sign = JSON.stringify([words.map((word) => word.rects), edit, chosen]);
    sampler.calm = sign === sampler.last ? sampler.calm + 1 : 0;
    sampler.last = sign;
    sampler.samples.push({ t: performance.timeOrigin + performance.now(), words, edit, selection: chosen });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return Boolean(element);
};

// Run in a Gallery page (the host round the frame, or the workbench): the same sampler, of where each of `ui`'s things is drawn
// (each a selector: its first shown match's box, [left, top, right, bottom, opacity], and how many are shown), or null.
const UI_SAMPLER = ({ ui, token }) => {
  const state = (globalThis.__galleryShift ??= { ids: new WeakMap(), next: 0 });
  const sampler = { token, samples: [], calm: 0, last: "", stop: false };
  state.sampler = sampler;
  const shown = (node) => {
    if (!node || node.hidden || !node.isConnected) return null;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return null;
    const box = node.getBoundingClientRect();
    if (!box.width && !box.height) return null;
    return [box.left, box.top, box.right, box.bottom, Number(style.opacity)];
  };
  const tick = () => {
    if (sampler.stop) return;
    const things = {};
    for (const [name, selector] of Object.entries(ui)) {
      let first = null;
      let count = 0;
      for (const node of document.querySelectorAll(selector)) {
        const box = shown(node);
        if (!box) continue;
        count += 1;
        first ??= box;
      }
      things[name] = first ? { box: first, count } : null;
    }
    const sign = JSON.stringify(things);
    sampler.calm = sign === sampler.last ? sampler.calm + 1 : 0;
    sampler.last = sign;
    sampler.samples.push({ t: performance.timeOrigin + performance.now(), things });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
};

const SAMPLER_STATE = () => {
  const sampler = globalThis.__galleryShift?.sampler;
  return sampler ? { calm: sampler.calm, count: sampler.samples.length, token: sampler.token } : null;
};
const SAMPLER_STOP = () => {
  const sampler = globalThis.__galleryShift?.sampler;
  if (!sampler) return [];
  sampler.stop = true;
  globalThis.__galleryShift.sampler = null;
  return sampler.samples;
};

/**
 * What the host page's sampler records by default: a note's card, the save's toast and the line of a link's address under it (the
 * marks, the bubbles and 批注's boxes are the frame's own since hi-pick: in a closed shadow root of the page, no sampler's to read).
 */
export const HOST_UI = Object.freeze({
  noteCard: ".web-note-float .ge-note-card",
  toast: ".web-live-toast[data-show]",
  linkBar: ".web-live-linkbar",
});
/** And the workbench's: its toasts and the top bar's tools group. */
export const PAGE_UI = Object.freeze({ toast: ".toast.show", tools: ".topbar .tb-data", topbar: ".topbar" });

// The words of sample `sample` against `base` (each a FRAME_SAMPLER sample): the largest move of a word both have (the caret is no
// word: what moves of the page's words alone).
const sampleShift = (base, sample) => {
  const byKey = new Map(base.words.map((word) => [word.key, word]));
  let max = 0;
  let both = 0;
  for (const word of sample.words) {
    const other = byKey.get(word.key);
    if (!other) continue;
    both += 1;
    const [one, two] = [unionOf(other.rects), unionOf(word.rects)];
    for (let edge = 0; edge < 4; edge++) max = Math.max(max, Math.abs(one[edge] - two[edge]));
    if (other.rects.length !== word.rects.length) max = Math.max(max, 1 / 64);
  }
  return { max, both, missing: base.words.length - both };
};

/**
 * Every frame of what `act` (an async function) does: a requestAnimationFrame sampler in the page's frame (the words of `target`,
 * a selector, and of the `around` blocks before and after it; whether the page edits there; the selection) and one in Gallery's
 * host page (where each of `ui` is drawn: HOST_UI by default) and the workbench's (`pageUi`: PAGE_UI), all stamped on one clock
 * (performance.timeOrigin + now, the epoch's ms in every frame); started a few frames before `act`, stopped once `until` (an async
 * function, optional) is true and every sampler has seen `stable` frames in a row unchanged, or after `timeout` ms. With
 * `screencast` the window's frames as CDP's screencast sends them (PNG, each stamped on the same clock), for saveFrames.
 * Returns { start (the clock when act began), end, frame: [samples of the page's frame, each with `shift`: its words' largest
 * move from the last sample before act, px], host: [samples], page: [samples], timeline (all three by time, each tagged with its
 * `from`), shots: [{ t, png }], settled (whether it came to rest before the timeout), maxShift, between (the moves strictly
 * between none and the last one: a transition's frames) }.
 */
export async function sampleFrames(scaled, act, { target, around = 1, ui = HOST_UI, pageUi = PAGE_UI, until = null, stable = 10, timeout = 4000, lead = 4, screencast = false } = {}) {
  const token = Math.random().toString(36).slice(2);
  const shots = [];
  const onFrame = (event) => {
    shots.push({ t: event.metadata.timestamp * 1000, data: event.data });
    scaled.cdp.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {});
  };
  if (screencast) {
    scaled.cdp.on("Page.screencastFrame", onFrame);
    await scaled.cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  }
  const found = await inWorld(scaled.inner, FRAME_SAMPLER, { target, around, token });
  if (!found) throw new Error(`sampleFrames: no ${target} in the page`);
  await inWorld(scaled.host, UI_SAMPLER, { ui, token });
  await inWorld(scaled.page.mainFrame(), UI_SAMPLER, { ui: pageUi, token });
  // A few frames sampled before the act: the one before it is what every later frame is held to.
  for (let waited = 0; waited < 2000; waited += 16) {
    const state = await inWorld(scaled.inner, SAMPLER_STATE);
    if ((state?.count ?? 0) >= lead) break;
    await sleep(16);
  }
  const start = await scaled.inner.evaluate(() => performance.timeOrigin + performance.now());
  await act();
  const deadline = Date.now() + timeout;
  let settled = false;
  // A slow double-click can include ten stable frames between presses. Only count frames
  // sampled after the action itself has finished and the requested state has been reached.
  let atReady = null;
  while (Date.now() < deadline) {
    if (!until || (await until())) {
      const states = await Promise.all([scaled.inner, scaled.host, scaled.page.mainFrame()].map((frame) => inWorld(frame, SAMPLER_STATE).catch(() => null)));
      atReady ??= states.map((state) => state?.count ?? 0);
      if (states.every((state, i) => state && state.count >= atReady[i] + stable && state.calm >= stable)) {
        settled = true;
        break;
      }
    }
    await sleep(30);
  }
  const [frame, host, page] = await Promise.all([scaled.inner, scaled.host, scaled.page.mainFrame()].map((each) => inWorld(each, SAMPLER_STOP).catch(() => [])));
  if (screencast) {
    await scaled.cdp.send("Page.stopScreencast").catch(() => {});
    scaled.cdp.off("Page.screencastFrame", onFrame);
  }
  const end = await scaled.inner.evaluate(() => performance.timeOrigin + performance.now()).catch(() => start);
  const base = [...frame].reverse().find((sample) => sample.t < start) ?? frame[0];
  for (const sample of frame) {
    const { max, missing } = base ? sampleShift(base, sample) : { max: 0, missing: 0 };
    Object.assign(sample, { shift: max, missing });
  }
  const after = frame.filter((sample) => sample.t >= start);
  const last = after.at(-1)?.shift ?? 0;
  const maxShift = Math.max(0, ...after.map((sample) => sample.shift));
  const between = after.map((sample) => sample.shift).filter((shift) => shift > 0 && shift < last);
  const timeline = [...frame.map((sample) => ({ from: "frame", ...sample })), ...host.map((sample) => ({ from: "host", ...sample })), ...page.map((sample) => ({ from: "page", ...sample }))].sort((x, y) => x.t - y.t);
  return { start, end, frame, host, page, timeline, settled, maxShift, last, between, shots: shots.map(({ t, data }) => ({ t, png: Buffer.from(data, "base64") })) };
}

/**
 * The frames sampleFrames recorded, written into `dir`: each screencast frame as frame-<n>.png (cut to `clip`, CSS px, where
 * given), frames.json (each frame's time from the act, ms, and what the samplers saw nearest it: the page's words' largest move,
 * whether the page edits there, the selection, which of Gallery's things are shown), index.html (the strip of them, for the
 * offline package: double-clicked, no network) and frames.png (an animated PNG of them, each shown as long as it was).
 * Returns { dir, count, files }.
 */
export async function saveFrames(result, dir, { clip = null, dpr = 1, title = "frames" } = {}) {
  await fs.mkdir(dir, { recursive: true });
  // The frames of an earlier take in the same folder gone first (fewer this time: none of them left to be taken for this one's).
  for (const name of await fs.readdir(dir)) if (/^frame-\d+\.png$/.test(name)) await fs.rm(path.join(dir, name), { force: true });
  const nearest = (list, t) => list.reduce((best, sample) => (sample.t <= t + 1 && (!best || sample.t > best.t) ? sample : best), null);
  const images = [];
  const rows = [];
  for (const [index, shot] of result.shots.entries()) {
    let image = decodePng(shot.png);
    if (clip) image = cropOf(image, { x: clip.x * dpr, y: clip.y * dpr, width: clip.width * dpr, height: clip.height * dpr });
    images.push(image);
    const file = `frame-${String(index).padStart(3, "0")}.png`;
    await fs.writeFile(path.join(dir, file), encodePng([image]));
    const frame = nearest(result.frame, shot.t);
    const host = nearest(result.host, shot.t);
    const page = nearest(result.page, shot.t);
    const shown = (sample) => (sample ? Object.entries(sample.things).filter(([, thing]) => thing).map(([name]) => name) : []);
    rows.push({ file, ms: Math.round(shot.t - result.start), shift: frame?.shift ?? null, edit: frame?.edit ?? null, selection: frame?.selection ?? null, host: shown(host), page: shown(page) });
  }
  await fs.writeFile(path.join(dir, "frames.json"), `${JSON.stringify({ start: result.start, settled: result.settled, maxShift: result.maxShift, between: result.between, frames: rows }, null, 2)}\n`);
  const escape = (words) => String(words).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const cells = rows.map((row) => `<figure><img src="${row.file}" alt=""><figcaption>${row.ms} ms · 位移 ${row.shift ?? "—"} px · ${escape(row.selection?.type ?? "")}${row.edit?.focused ? " · 编辑中" : ""}${row.host.length ? ` · ${escape(row.host.join("、"))}` : ""}</figcaption></figure>`).join("\n");
  await fs.writeFile(path.join(dir, "index.html"), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escape(title)}</title><style>body{font:13px/1.5 system-ui,sans-serif;margin:16px;background:#fff;color:#222}figure{margin:0 0 16px}img{max-width:100%;border:1px solid #ddd}figcaption{color:#555;margin-top:4px}</style></head><body><h1>${escape(title)}</h1><p><img src="frames.png" alt=""></p>\n${cells}\n</body></html>\n`);
  if (images.length) {
    const delays = rows.map((row, index) => (index + 1 < rows.length ? Math.max(16, rows[index + 1].ms - row.ms) : 1000));
    await fs.writeFile(path.join(dir, "frames.png"), encodePng(images, delays));
  }
  return { dir, count: images.length, files: rows.map((row) => row.file) };
}
