// The first frame of the site's window: what the live one shows once it is up, as plain HTML in Gallery's own styles, made by the build of
// the real window (src/site/build.mjs asks for it, with a Chrome of this computer). It is there with the page, before a script runs, and it is
// what stays where scripts or service workers are blocked.
//
// The document stands in a frame of its own (two side by side: each in its own), as in the workbench, so that each is laid out as it will be. None of them runs anything, nor asks for
// anything more: of Gallery's style sheets (half a megabyte) each holds the rules that say something of it (`spoken`, below). Colours are the styles' own (light-dark(), prefers-color-scheme), so that one file is
// light and dark; `data-theme` on its root (data-doc-theme on the document's) picks one, as the workbench's does (`theme`: the one in the file, for a page that has only that one).
import { STYLE } from "./browser/hold.mjs";
import { drive, wait } from "./drive.mjs";
import { momentStills, REST } from "./moments.mjs";

/** The windows a first frame is made at, by the names site.json gives them. The page picks one by its own media queries; a wide one may be drawn at any width from 640 on. */
export const SIZES = { wide: [1240, 700], laptop: [760, 520], phone: [390, 560] };

// Gallery's own script shares out a table's columns, and a still runs none: what it makes them at the widths a window may have, asked of the live one.
const WIDTHS = { wide: [640, 1250], laptop: [640, 1250], phone: [320, 600] };

// Run in the site's page: each table of each document that shows, at each width of the window: [document: [table: [[its frame's width, its own, each column's], …], …], …].
export async function tablesAt([from, to]) {
  const box = document.getElementById("gallery");
  const was = box.style.width;
  const pages = () => [...document.querySelector(".gallery-live").contentDocument.querySelectorAll(".report-view > iframe.report-frame:not([data-pending]):not([data-warm])")].map((frame) => frame.contentWindow);
  const calm = () => new Promise((resolve) => setTimeout(() => { const { requestAnimationFrame: next } = pages()[0]; next(() => next(resolve)); }, 60));
  const wide = (node) => Math.round(node.getBoundingClientRect().width * 100) / 100;
  const seen = pages().map(() => []);
  if (!pages().some((page) => page.document.querySelector("main .doc-table-wrap > table"))) return seen;
  for (let width = from; width <= to; width += 10) {
    box.style.width = `${width}px`;
    await calm();
    for (const [at, page] of pages().entries()) [...page.document.querySelectorAll("main .doc-table-wrap > table")].forEach((table, index) => (seen[at][index] ??= []).push([wide(table.parentElement), wide(table), ...[...table.querySelectorAll(":scope > colgroup > col")].map(wide)]));
  }
  box.style.width = was;
  await calm();
  return seen;
}

/** Those as rules over the frame's own width (as wide as there is room, up to where it stopped growing): a line from each width to the next, neighbours that go on the same as one. */
export const tableRules = (seen) => seen.map((rows, index) => {
  const mine = `[data-first-table="${index}"]`;
  const steps = [...new Map(rows.map((row) => [row[0], row])).values()].sort((a, b) => a[0] - b[0]);
  const widest = steps.at(-1)[0];
  const grows = rows.filter(([width]) => width === widest).length === 1;
  const runs = [];
  for (const [at, next] of steps.entries()) {
    if (!at) continue;
    const before = steps[at - 1];
    const slopes = next.map((value, v) => Math.round((value - before[v]) / (next[0] - before[0]) * 1000) / 1000);
    if (runs.length && JSON.stringify(runs.at(-1).slopes) === JSON.stringify(slopes)) runs.at(-1).to = next[0];
    else runs.push({ from: before[0], to: next[0], slopes, row: before });
  }
  if (!runs.length) runs.push({ from: widest, to: widest, slopes: steps[0].map(() => 0), row: steps[0] });
  return [`:has(> ${mine}) { width: ${grows ? "100%" : `min(100%, ${widest}px)`} !important; container-type: inline-size }`, ...runs.map(({ from, to, slopes, row }, at) => {
    const range = [at && `(min-width: ${from}px)`, at < runs.length - 1 && `(max-width: ${to - 0.02}px)`].filter(Boolean).join(" and ") || "(min-width: 0)";
    return `@container ${range} {\n${row.map((value, v) => v && `${v === 1 ? mine : `${mine} > colgroup > col:nth-child(${v - 1})`} { width: ${slopes[v] ? `calc(${Math.round((value - slopes[v] * from) * 100) / 100}px + ${Math.round(slopes[v] * 100000) / 1000}cqi)` : `${value}px`} !important }`).filter(Boolean).join("\n")}\n}`;
  })].join("\n");
}).join("\n");

// Run in the site's page: the live window's documents, the workbench's and those in it, as HTML that stands alone. (`tables`: their rules, for each document; `more`: a style of all of them.)
export function still({ root, held, looks, file, tables, theme = "", more = "" }) {
  const at = (address) => {
    const url = new URL(address, "http://gallery.test/");
    const path = url.pathname;
    return path.startsWith("/assets/") ? `app/web${path}` : /^\/(kit|vendor)\//.test(path) ? `app${path}` : null;
  };
  const live = document.querySelector(".gallery-live");
  const work = live.contentDocument;
  const pages = [...work.querySelectorAll(".report-view > iframe.report-frame:not([data-pending]):not([data-warm])")];
  const data = async (view, address) => {
    const answer = await view.fetch(address);
    const blob = await answer.blob();
    if (!answer.ok) throw new Error(`${address}: ${answer.status}`);
    if (blob.type.startsWith("image/svg")) return `data:image/svg+xml,${encodeURIComponent((await blob.text()).trim())}`;
    return new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob); });
  };
  // The rules of a style sheet, as they are written: [{ head, body (null: a statement), text }].
  const rulesOf = (css) => {
    const rules = [];
    let from = 0, open = -1, depth = 0;
    for (let at = 0; at < css.length; at++) {
      const char = css[at];
      if (char === "/" && css[at + 1] === "*") { const end = css.indexOf("*/", at + 2); css = css.slice(0, at) + css.slice(end === -1 ? css.length : end + 2); at -= 1; continue; }
      if (char === "\\") { at += 1; continue; }
      if (char === '"' || char === "'") { for (at += 1; at < css.length && css[at] !== char; at++) if (css[at] === "\\") at += 1; continue; }
      if (char === "(") { const url = /^url\(\s*[^"'\s)][^)]*\)/.exec(css.slice(at - 3, at + 4000)); if (url) { at += url[0].length - 4; continue; } }
      if (char === "{") { if (depth === 0) open = at; depth += 1; }
      if (char === ";" && depth === 0) { rules.push({ head: css.slice(from, at).trim(), body: null, text: css.slice(from, at + 1).trim() }); from = at + 1; }
      if (char === "}") { depth -= 1; if (depth === 0) { rules.push({ head: css.slice(from, open).trim(), body: css.slice(open + 1, at), text: css.slice(from, at + 1).trim() }); from = at + 1; } }
    }
    return rules;
  };
  // What of a selector is so at one time and not at another: a hand's doing, the theme, the site's hold.
  const PASSING = /::?(?:before|after|placeholder|marker|selection|backdrop|file-selector-button|first-letter|first-line|highlight\([^)]*\)|-(?:webkit|moz)-[\w-]+)|:(?:hover|focus-visible|focus-within|focus|active|visited|link|any-link|checked|indeterminate|disabled|enabled|empty|placeholder-shown|target|autofill)(?![\w-])|\[(?:data-(?:doc-)?(?:effective-)?theme|data-site-[\w-]+|contenteditable)[^\]]*\]/g;
  /** Of style sheet `css` the rules that say something of `doc`, whatever the theme and the window's width; one whose selector cannot be asked so is kept. */
  const spoken = (css, doc) => rulesOf(css).map(({ head, body, text }) => {
    if (body === null) return text;
    if (/^@(media|supports|layer|container)\b/.test(head)) { if (/^@media print$/.test(head)) return ""; const inner = spoken(body, doc); return inner && `${head}{${inner}}`; }
    if (head.startsWith("@")) return text;
    try { return doc.querySelector(head.replace(PASSING, "")) ? text : ""; } catch { return text; }
  }).filter(Boolean).join("\n");
  /** A document as it stands: its styles, what only a script or the server gave put in. */
  const copy = async (doc) => {
    const view = doc.defaultView;
    const html = doc.documentElement.cloneNode(true);
    // Words coloured by a highlight (an Agent's, a comment's) are coloured by no element: in the copy each gets one, and the style that colours it.
    const texts = (root) => { const all = []; for (const walk = doc.createTreeWalker(root, 4); walk.nextNode();) all.push(walk.currentNode); return all; };
    const [mine, theirs] = [texts(doc.documentElement), texts(html)];
    const parts = []; // [text node's place, from, to, highlight]
    for (const [name, ranges] of view.CSS?.highlights ?? []) for (const range of ranges) mine.forEach((node, index) => {
      if (!node.length || !range.intersectsNode(node)) return;
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : node.length;
      if (to > from) parts.push([index, from, to, name]);
    });
    for (const [index, from, to, name] of parts.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
      const node = theirs[index];
      if (to > node.length) continue; // (two over each other: the later one stands)
      const words = node.splitText(from);
      words.splitText(to - from);
      const mark = doc.createElement("span");
      mark.setAttribute("data-first-mark", name);
      words.replaceWith(mark);
      mark.append(words);
    }
    // What a field holds stands in no markup: a comment's words, a box ticked since.
    const fields = [...doc.querySelectorAll("textarea, input")];
    [...html.querySelectorAll("textarea, input")].forEach((node, index) => {
      const { value, checked, type } = fields[index];
      if (node.localName === "textarea") node.textContent = value;
      else if (type === "checkbox" || type === "radio") node.toggleAttribute("checked", checked);
      else if (value) node.setAttribute("value", value);
    });
    // A card in the browser's top layer (the options of a cell) is opened by a script; in the copy it is there by its own style, over the rest.
    const cards = [...doc.querySelectorAll("[popover]")];
    [...html.querySelectorAll("[popover]")].forEach((node, index) => { if (cards[index].matches(":popover-open")) { node.style.display = view.getComputedStyle(cards[index]).display; node.style.zIndex = 1000; } else node.remove(); });
    for (const node of html.querySelectorAll("script, noscript, link:not([rel=stylesheet]), meta[http-equiv], meta[name^='gallery:'], template")) node.remove();
    const walker = doc.createTreeWalker(html, 128);
    const words = [];
    while (walker.nextNode()) words.push(walker.currentNode);
    for (const node of words) node.remove();
    // What a script put in a sheet by rules shows in no text.
    const styles = [...doc.querySelectorAll("style")];
    [...html.querySelectorAll("style")].forEach((node, index) => { const rules = [...(styles[index]?.sheet?.cssRules ?? [])]; if (rules.length && !styles[index].textContent.trim()) node.textContent = rules.map((rule) => rule.cssText).join("\n"); });
    for (const sheet of doc.adoptedStyleSheets) {
      const text = [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
      if (text.includes("data-site-held")) continue; // the site's own (hold.mjs)
      html.querySelector("head").append(Object.assign(doc.createElement("style"), { textContent: text }));
    }
    for (const link of html.querySelectorAll("link[rel=stylesheet]")) {
      const file = at(link.getAttribute("href"));
      const text = await (await view.fetch(link.getAttribute("href"))).text();
      // (An address in it is from the file's own place.)
      link.replaceWith(Object.assign(doc.createElement("style"), { textContent: file ? text.replace(/url\((["']?)(?!data:|#|\/|https?:)([^"')]+)\1\)/g, (_, quote, to) => `url("${new URL(to, `http://gallery.test/${file}`).pathname.slice(1)}")`) : text }));
    }
    for (const node of html.querySelectorAll("style")) node.textContent = spoken(node.textContent, doc).replace(/(^|[\s,{}(])?::highlight\(([^)]+)\)/g, (_, before, name) => `${before ?? " "}[data-first-mark="${name.trim()}"]`);
    for (const node of [html, ...html.querySelectorAll("*")]) {
      for (const name of ["nonce", "contenteditable", "data-site-idle", "data-site-held", "spellcheck", "autofocus", "aria-busy"]) {
        if (name === "contenteditable" && node.getAttribute(name) === "true" && node.hasAttribute("data-ge-block")) node.setAttribute("data-first-block", "");
        node.removeAttribute(name);
      }
      for (const { name } of [...node.attributes]) if (/^on/i.test(name)) node.removeAttribute(name);
      const style = node.getAttribute("style");
      if (style?.includes("url(")) {
        let next = style;
        for (const [whole, , address] of style.matchAll(/url\((["']?)(\/[^"')]+)\1\)/g)) next = next.replace(whole, `url("${await data(view, address)}")`);
        node.setAttribute("style", next);
      }
      if (node.localName === "img" && node.getAttribute("src")?.startsWith("/")) node.setAttribute("src", at(node.getAttribute("src")) ?? (await data(view, node.getAttribute("src"))));
      if (node.localName === "a") { node.removeAttribute("href"); node.removeAttribute("target"); }
    }
    // The marks no style looks for are the live page's own business (their ids are another's each time).
    const styled = [...doc.styleSheets, ...doc.adoptedStyleSheets].map((sheet) => [...sheet.cssRules].map((rule) => rule.cssText).join("\n")).join("\n");
    const known = new Map();
    for (const node of [html, ...html.querySelectorAll("*")]) for (const { name } of [...node.attributes]) {
      if (!/^(data-|aria-keyshortcuts|aria-description)/.test(name) || name.startsWith("data-first-") || name === "data-block-id") continue;
      if (!known.has(name)) known.set(name, styled.includes(`[${name}`) || styled.includes(`attr(${name}`));
      if (!known.get(name)) node.removeAttribute(name);
    }
    html.removeAttribute("data-theme");
    html.removeAttribute("data-doc-theme");
    html.removeAttribute("data-doc-effective-theme");
    return html;
  };
  return (async () => {
    const outer = await copy(work);
    const inner = [];
    for (const page of pages) inner.push(await copy(page.contentDocument));
    // The documents' frames where the workbench has them; those kept beside them (a chart's, a page kept warm) are no part of the picture.
    const shown = pages.map((page) => [...work.querySelectorAll("iframe")].indexOf(page));
    const frames = [];
    [...outer.querySelectorAll("iframe")].forEach((node, index) => {
      if (!shown.includes(index)) return node.remove();
      for (const { name } of [...node.attributes]) if (!["class", "style", "title"].includes(name)) node.removeAttribute(name);
      node.setAttribute("data-first-page", "");
      frames.push(node);
    });
    for (const html of inner) for (const node of html.querySelectorAll("iframe")) node.remove();
    // The one thing a theme changes that is no colour: the button for it. Both of its pictures, each in its own.
    for (const [look, picture] of Object.entries(looks)) outer.querySelector(".sb-foot > .icon-btn .ic")?.insertAdjacentHTML("beforebegin", `<span class="ic" data-first-look="${look}">${picture}</span>`);
    outer.querySelector(".sb-foot > .icon-btn .ic:not([data-first-look])")?.remove();
    outer.querySelector("head").append(Object.assign(document.createElement("style"), { textContent: ":root[data-theme=light] [data-first-look=dark], :root[data-theme=dark] [data-first-look=light] { display: none } @media (prefers-color-scheme: light) { :root:not([data-theme=dark]) [data-first-look=dark] { display: none } } @media (prefers-color-scheme: dark) { :root:not([data-theme=light]) [data-first-look=light] { display: none } }" }));
    if (theme) { outer.setAttribute("data-theme", theme); for (const html of inner) html.setAttribute("data-doc-theme", theme); }
    if (more) for (const html of [outer, ...inner]) html.querySelector("head").append(Object.assign(document.createElement("style"), { textContent: more }));
    const written = (html) => `<!doctype html>\n${html.outerHTML}`.replaceAll(root, "");
    for (const [at, html] of inner.entries()) {
      // The file it shows.
      if (!at) html.setAttribute("data-first-file", file);
      // Its page is held from the start (./browser/hold.mjs): the wheel over it moves the site's.
      html.setAttribute("data-site-idle", "");
      html.setAttribute("data-site-held", pages[at].contentDocument.documentElement.getAttribute("data-site-held") ?? "");
      [...html.querySelectorAll("main .doc-table-wrap > table")].forEach((table, index) => table.setAttribute("data-first-table", index));
      html.querySelector("head").append(Object.assign(document.createElement("style"), { textContent: `${held}\n${tables[at] ?? ""}` }));
      frames[at].setAttribute("srcdoc", written(html));
    }
    return written(outer);
  })();
}

// The charts' frame's page: it has an origin, and so a cache, of its own.
const OF_FRAME = /\/chart-frame\.html$/;

/** The two pictures of the button for the theme, the window's live one asked: { dark, light }. */
export async function looksOf(page) {
  const looks = {};
  for (const look of ["dark", "light"]) {
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: look }]);
    await wait(300);
    looks[look] = await page.evaluate(() => document.querySelector(".gallery-live").contentDocument.querySelector(".sb-foot > .icon-btn .ic").innerHTML);
  }
  if (looks.dark === looks.light) throw new Error("the button for the theme looks the same in light and dark: src/site/first.mjs looks for it at .sb-foot > .icon-btn");
  return looks;
}

/** Of the site in `out` (built, not yet named): { frames: { en: { wide: { html, facts: { width, height, file } }, … }, … }, acts: { en: { wide: { <act>: html }, phone }, … } (./moments.mjs),
 * early: { en: [files a first open asks for, the workbench's first], … }, ahead: { en: [what the acts ask for besides], … } }. */
export async function firstFrames({ out, base, languages, sizes = Object.keys(SIZES), theme = "" }) {
  const frames = {};
  const acts = {};
  const early = {};
  const ahead = {};
  for (const language of languages) for (const [size, [width, height]] of Object.entries(SIZES).filter(([name]) => sizes.includes(name))) {
    await drive(out, async ({ page, url, asked, said }) => {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
      await page.goto(`${url}?lang=${language}&size=${width}x${height}&start=load`);
      await page.evaluate(() => gallery.ready);
      if (size === "wide") early[language] = [...new Set(asked.filter(({ status }) => status === 200).map((each) => each.name).filter((file) => file.startsWith(`${base}g/new/app/`) && !OF_FRAME.test(file)).map((file) => file.slice(`${base}g/new/`.length)))].sort().sort((a, b) => b.startsWith("app/web/") - a.startsWith("app/web/")); // (in one order in every build)
      await wait(1200);
      const looks = await looksOf(page);
      const make = async ({ widths, more = "" }) => {
        const tables = (await page.evaluate(tablesAt, widths)).map(tableRules);
        await wait(500);
        const { file } = await page.evaluate(() => gallery.shown);
        return page.evaluate(still, { root: `${base}g/new/`, held: STYLE, looks, file, tables, theme, more });
      };
      const { file } = await page.evaluate(() => gallery.shown);
      (frames[language] ??= {})[size] = { html: await make({ widths: WIDTHS[size] }), facts: { width, height, file } };
      const before = asked.length;
      if (REST[size]) (acts[language] ??= {})[size] = await momentStills(page, { size, make });
      // What the acts (./browser/acts.mjs) ask for besides: each file of theirs shown once.
      if (size === "wide") {
        for (const name of await page.evaluate(() => gallery.acts.names)) for (const file of await page.evaluate((name) => gallery.acts.files(name), name)) { await page.evaluate((file) => gallery.open(file), file); await wait(900); }
        ahead[language] = [...new Set(asked.slice(before).filter(({ status }) => status === 200).map((each) => each.name).filter((file) => file.startsWith(`${base}g/new/`) && !OF_FRAME.test(file)).map((file) => file.slice(`${base}g/new/`.length)))].filter((file) => !early[language].includes(file));
      }
      const wrong = said.filter((line) => !/favicon|first\.|Content Security Policy|status of 404/.test(line));
      if (wrong.length) throw new Error(`the window complained as its first frame was made (${language}, ${size}):\n  ${wrong.join("\n  ")}`);
    }, { base, width: Math.max(width + 60, 900), height: height + 200, mobile: false, most: 240 });
  }
  return { frames, acts, early, ahead };
}
