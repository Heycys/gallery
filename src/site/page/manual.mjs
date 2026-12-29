// The user's manual as a page of the site, in each language: docs/manual.md at <base>manual/ and docs/manual.zh-CN.md at <base>zh/manual/, which GitHub shows too, set with
// ./manual.css. The two have the same sections in the same order, and each leads to the other at the section one is in.
// The unprefixed entry follows the site's language choice. Section links keep their language.
// The Markdown's own contents (the first list) are the page's: at the side on a wide screen, under the title on a narrow one.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { GROUND } from "./html.mjs";
import { safe } from "./set.mjs";
import { LANGUAGES, MANUAL, REPOSITORY } from "./words.mjs";

const docs = path.resolve(import.meta.dirname, "..", "..", "..", "docs");
/** The manuals by language: the Markdown, where its page stands on the site, and the page's own words. */
export const MANUALS = {
  en: { source: path.join(docs, "manual.md"), place: `${LANGUAGES.en.place}${MANUAL}`, skip: "Skip to the text", list: "Contents", get: "Download", about: (title, sections) => `Gallery’s user manual: ${sections.join(", ").toLowerCase()}.` },
  zh: { source: path.join(docs, "manual.zh-CN.md"), place: `${LANGUAGES.zh.place}${MANUAL}`, skip: "跳到正文", list: "目录", get: "下载", about: (title, sections) => `Gallery 的${title}：${sections.join("、")}。` },
};

/** A heading's address as GitHub makes it, so that the Markdown's own links lead to it in both places. */
export const anchor = (words) => words.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");

/** Width and height a WebP says it has (the page keeps their place before they come). */
export function sizeOf(bytes) {
  const kind = bytes.toString("latin1", 12, 16);
  if (kind === "VP8X") return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
  if (kind === "VP8 ") return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  if (kind === "VP8L") { const four = bytes.readUInt32LE(21); return [(four & 0x3fff) + 1, ((four >> 14) & 0x3fff) + 1]; }
  throw new Error("not a WebP picture");
}

/** The Markdown as { title, intro, contents, body, pictures }: `picture(name, bytes)` says where a picture stands. */
export function read(markdown, picture) {
  const bare = (html) => html.replace(/<[^>]*>/g, "");
  let html = micromark(markdown, { extensions: [gfm()], htmlExtensions: [gfmHtml()], allowDangerousHtml: true })
    .replace(/<h([1-3])>(.*?)<\/h\1>/g, (_, level, words) => `<h${level} id="${anchor(bare(words))}">${words}</h${level}>`)
    .replaceAll("</kbd> + <kbd>", '</kbd><span class="and">+</span><kbd>')
    .replace(/<table>[\s\S]*?<\/table>/g, (table) => `<div class="table">${table}</div>`)
    .replace(/<img src="([^"]+)" width="(\d+)" alt="([^"]*)">/g, (_, src, shown, alt) => {
      const bytes = fs.readFileSync(path.join(docs, src));
      const [width, height] = sizeOf(bytes);
      return `<figure${Number(shown) < 700 ? ' class="small"' : ""}><img src="${picture(path.basename(src), bytes)}" width="${shown}" height="${Math.round((height * shown) / width)}" alt="${alt}" loading="lazy" decoding="async"></figure>`;
    })
    .replace(/<a href="(?!#)([^"]+)">/g, (_, to) => `<a href="${/^https:/.test(to) ? to : `${REPOSITORY}/blob/main/docs/${to}`}" target="_blank" rel="noopener">`);
  const [, title, intro, list, body] = /^\s*<h1[^>]*>(.*?)<\/h1>([\s\S]*?)<ul>([\s\S]*?)<\/ul>([\s\S]*)$/.exec(html);
  // An entry is its section's link and, after a colon, what is in it.
  const contents = [...list.matchAll(/<li><a href="(#[^"]+)">(.*?)<\/a>(?:(?:：|: )(.*?))?<\/li>/g)].map(([, to, words, more]) => ({ to: decodeURIComponent(to), words, more }));
  return { title, intro, contents, body };
}

// Runs in the page: marked is the section whose heading has last gone past the upper third of the window; above them all the first one, at the very end the last.
function mark() {
  const links = [...document.querySelectorAll(".contents a")];
  const heads = links.map((link) => document.getElementById(decodeURIComponent(link.hash.slice(1))));
  const other = document.querySelector(".language");
  const there = other.dataset.there.split(" ");
  let now = null, asked = false;
  const look = () => {
    asked = false;
    const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    const at = end ? heads.length - 1 : Math.max(0, heads.findLastIndex((head) => head.getBoundingClientRect().top < innerHeight / 3));
    if (at === now) return;
    links[now]?.removeAttribute("aria-current");
    links[now = at]?.setAttribute("aria-current", "true");
    other.hash = at ? there[at] : ""; // (the other language, at the same section)
  };
  const ask = () => { if (!asked) { asked = true; requestAnimationFrame(look); } };
  addEventListener("scroll", ask, { passive: true });
  addEventListener("resize", ask);
  look();
}

/** Writes the page of a language and its pictures into `out`. `latin`: the site's Latin face as a rule; `small(text, loader)`: esbuild's. */
export async function manual({ language, out, origin, base, at, latin, small, choose = "" }) {
  const { source, place, skip, list, get, about } = MANUALS[language];
  const { html: lang, place: home, other } = LANGUAGES[language];
  const [foreign, theirs] = Object.entries(MANUALS).find(([name]) => name !== language);
  const folder = path.join(out, place);
  fs.mkdirSync(folder, { recursive: true });
  const { title, intro, contents, body } = read(fs.readFileSync(source, "utf8"), (name, bytes) => {
    const named = name.replace(/(?=\.\w+$)/, `.${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}`);
    fs.writeFileSync(path.join(folder, named), bytes);
    return named;
  });
  const style = await small(fs.readFileSync(path.join(import.meta.dirname, "manual.css"), "utf8"), "css");
  const there = read(fs.readFileSync(theirs.source, "utf8"), (name) => name).contents.map(({ to }) => encodeURIComponent(to.slice(1)));
  fs.writeFileSync(path.join(folder, "index.html"), `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script data-manual="true" data-zh="${language === "en" ? base + theirs.place : ""}">${choose}</script>
<title>${language === "en" ? `Gallery: ${title.toLowerCase()}` : `Gallery ${title}`}</title>
<meta name="description" content="${safe(about(title, contents.map(({ words }) => words.replace(/<[^>]*>/g, ""))))}">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="${GROUND}">
<link rel="canonical" href="${origin}${base}${place}">
${Object.entries(MANUALS).map(([name, each]) => `<link rel="alternate" hreflang="${LANGUAGES[name].html}" href="${origin}${base}${each.place}">`).join("\n")}
<link rel="icon" href="${at}icon.svg" type="image/svg+xml">
<style>${latin}
${style}</style>
</head>
<body>
<a class="skip" href="#${contents[0].to.slice(1)}">${skip}</a>
<header class="bar"><div>
  <a class="name" href="${base}${home}" translate="no">Gallery</a>
  <a class="back" href="#contents">${list}</a>
  <a class="language" href="${base}${theirs.place}" lang="${LANGUAGES[foreign].html}" hreflang="${LANGUAGES[foreign].html}" data-there="${there.join(" ")}">${other}</a>
  <a class="button" href="${base}${home}#download">${get}</a>
</div></header>
<main>
<div class="open"><h1>${title}</h1>${intro.trim()}</div>
<nav class="contents" id="contents" aria-label="${list}"><ul>${contents.map(({ to, words, more }) => `<li><a href="${to}">${words}${more ? `<small>${more}</small>` : ""}</a></li>`).join("")}</ul></nav>
<article>${body.trim()}</article>
</main>
<script>${await small(`(${mark})()`, "js")}</script>
</body>
</html>
`);
}
