// Pages for the probes of a plain web page's write-back kernel (MF-5a; tests/probes/web-html-put-fuzz.mjs, parse5's reading,
// and tests/probes/web-html-chrome.mjs, Chrome's): pages made at random, the same of the same seed, and the corpus's mutated.
//   - makePage: a page grown from parts a parser has to mend or read with care: nesting and misnesting, tables with words where
//     none may stand (foster parenting), unclosed paragraphs and items, character references of every kind (named with and
//     without a semicolon, numeric, hex, invalid, unknown, a bare &), comments, CDATA (in SVG, and outside it a bogus
//     comment), processing instructions, stray end tags, attributes written twice and in capitals, <pre> and <textarea> with
//     their first newline, <template>, <noscript>, <select>, SVG and MathML (a <title> in them), scripts, handlers and script
//     addresses, a doctype of every mode or none, a byte-order mark, CRLF, LF, CR or all three, a last newline or none, NUL
//     characters, characters beyond the BMP, Chinese, a <plaintext> now and then, a nesting past 500 now and then; and, of the
//     review of 2026-12-10: namespace confusion (a MathML <mglyph> or an SVG breaking out, nested forms: an <img onerror> a
//     browser reads back out of a projection), a declarative shadow root between two texts, a <select> holding tags the
//     older rules drop or with no end tag, tens of thousands of siblings, a tag of hundreds of attributes, fonts left open;
//   - reviewPage: the review's own grammar (tags, attributes and words at random, no structure of its own: it found the
//     <select> pages);
//   - mutate: a page cut, doubled and spliced at random places (in the middle of a tag, an attribute, a reference, a pair of a
//     character beyond the BMP...).
import { rngOf } from "../fixtures/formats/generate.mjs";
import { readSample, samplesOf } from "../fixtures/formats/index.mjs";

// A page's own seed: the run's and its number mixed (rngOf's generator started from two seeds next to each other gives
// numbers next to each other for a long while: every page made alike), the same in every run.
export const seedOf = (...parts) => {
  let hash = 0x9e3779b9;
  for (const part of parts) {
    hash = Math.imul(hash ^ (part >>> 0), 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
    hash ^= hash >>> 16;
  }
  return hash >>> 0 || 1;
};

// Characters written by their codes (a tool between this file and the disk may read \u escapes of them).
const ch = (...codes) => String.fromCharCode(...codes);
const BOM = ch(0xfeff);
const NBSP = ch(0xa0);
const NUL = ch(0);

// ---------- a page made ----------
const CONFUSIONS = [
  "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
  '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;/mglyph&gt;&lt;img src=1 onerror=alert(1)&gt;">',
  "<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>",
  '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
  "<math><mtext><h1><a><mglyph><style><img src=x onerror=alert(1)></style></mglyph></a></h1></mtext></math>",
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
  "<svg><foreignObject><math><mi><style><img src=x onerror=alert(1)></style></mi></math></foreignObject></svg>",
  "<math><annotation-xml encoding=text/html><style><img src=x onerror=alert(1)></style></annotation-xml></math>",
  "<table><math><mtext><style><img src=x onerror=alert(1)></style></mtext></math></table>",
];
const SELECT_INSIDE = ["xmp", "style", "b", "div", "p", "img", "button", "span", "input", "textarea", "keygen", "select", "svg", "table", "i", "a"];

export function makePage(random) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const chance = (p) => random() < p;
  const WORDS = ["alpha", "beta", "文档", "本地", "the", "of", "😀", "𝒜𝒷", "中文字", "x", "words", "1 < 2", "3 > 2", "a  b", " ", "\t", "Tom", "AT", "ä", "e" + ch(0x301), NBSP];
  const REFERENCES = ["&amp;", "&lt;", "&gt;", "&nbsp;", "&copy;", "&not", "&notin;", "&notit;", "&amp", "&#38;", "&#x26;", "&#169;", "&#x1F600;", "&#0;", "&#xD800;", "&#128;", "&#99999999;", "&noent;", "&", "& ", "&#", "&#x;", "&AMP;", "&NotEqualTilde;", "&lt", "&ampx"];
  const word = () => (chance(0.15) ? pick(REFERENCES) : pick(WORDS)) + (chance(0.4) ? " " : "");
  const words = (most = 6) => Array.from({ length: 1 + Math.floor(random() * most) }, word).join("");
  const attr = () => pick([` class="c${Math.floor(random() * 9)}"`, " class=x", ` id='i${Math.floor(random() * 99)}'`, ' title="a &amp; b"', " data-x=1", ' style="color:red"', ' href="https://example.com/a?b=1&c=2"', ' href="javascript:alert(1)"', ' href=" JaVa&#x0A;script:x"', " onclick=x()", ' ONMOUSEOVER="y"', " hidden", ' lang="zh"', ' title="x\r\ny"', ""]) + (chance(0.03) ? ' class="a" class="b"' : "");
  const EOLS = { lf: ["\n"], crlf: ["\r\n"], cr: ["\r"], mixed: ["\n", "\r\n", "\r"] }[pick(["lf", "lf", "crlf", "crlf", "cr", "mixed"])];
  const eol = () => pick(EOLS);
  let depth = 0;
  const inline = () => {
    if (depth > 6 || chance(0.45)) return words();
    depth++;
    const tag = pick(["b", "i", "em", "strong", "a", "span", "code", "small", "u", "s", "sub", "font", "nobr"]);
    const inner = Array.from({ length: 1 + Math.floor(random() * 3) }, inline).join("");
    depth--;
    const upper = chance(0.1);
    const open = upper ? tag.toUpperCase() : tag;
    return chance(0.12) ? `<${open}${attr()}>${inner}` : `<${open}${attr()}>${inner}</${chance(0.1) ? "span" : open}>`;
  };
  const block = () => {
    if (depth > 8) return `<p>${words()}</p>`;
    depth++;
    const kind = Math.floor(random() * 37);
    let made;
    switch (kind) {
      case 0: case 1: case 2: case 3: made = `<p${attr()}>${inline()}${chance(0.2) ? "" : "</p>"}`; break;
      case 4: made = `<div${attr()}>${eol()}${block()}${eol()}${block()}</div>`; break;
      case 5: made = `<h${1 + Math.floor(random() * 6)}>${inline()}</h${1 + Math.floor(random() * 6)}>`; break;
      case 6: made = `<ul>${eol()}<li>${inline()}${eol()}<li>${inline()}</li>${chance(0.5) ? "</ul>" : ""}`; break;
      case 7: made = `<table${attr()}>${chance(0.5) ? words() : ""}<tr><td>${inline()}</td>${chance(0.3) ? words() : ""}<td>${words()}</tr>${eol()}<tr><th>${words()}</table>`; break;
      case 8: made = `<pre>${pick(["", "\n", "\r\n", "\n\n", "\r\n  "])}${words()}${eol()}${words()}</pre>`; break;
      case 9: made = `<textarea>${pick(["", "\n"])}${words()}</textarea>`; break;
      case 10: made = `<noscript>${inline()}</noscript>`; break;
      case 11: made = `<template><p>${words()}</p><script>x</script></template>`; break;
      case 12: made = `<select><option>${words()}<option><b>${words()}</b></select>`; break;
      case 13: made = `<svg${attr()}><text>${words()}</text><title>${words()}</title><![CDATA[${words()}]]><foreignObject><p>${words()}</p></foreignObject><script>a()</script><animate attributeName=href values="javascript:x"/></svg>`; break;
      case 14: made = `<math><mi>${words()}</mi><mtext>${words()}</mtext></math>`; break;
      case 15: made = `<!--${words()}-->${pick(["", "<!---->", "<!-- -- -->", "<!-->"])}`; break;
      case 16: made = `<?pi ${words()}?>`; break;
      case 17: made = `<![CDATA[${words()}]]>`; break;
      case 18: made = `</${pick(["span", "p", "div", "br", "table", "x"])}>${words()}`; break;
      case 19: made = `<script>${pick(["x()", "if (a < b) {}", "document.write('<p>')", "</scr" + "ipt "])}</script>`; break;
      case 20: made = `<img src=a.png onerror=x() alt="${words()}"><br>${words()}`; break;
      case 21: made = `<${pick(["iframe", "iframe", "svg><iframe", "math><iframe"])} srcdoc="<p>x</p>" src="https://example.com/">${words()}</iframe>`; break;
      case 22: made = `<object data=x><p>${words()}</p></object><embed src=y>`; break;
      case 23: made = `<form action="https://example.com/"><input name=q value="${words()}"><button formaction=x>${words()}</button></form>`; break;
      case 24: made = `<p>${words()}<p>${words()}`; break;
      case 25: made = `<b>${words()}<p>${words()}</b>${words()}</p>`; break;
      case 26: made = `<a href=x>${words()}<a href=y>${words()}</a></a>`; break;
      case 27: made = `${words()}${NUL}${words()}`; break;
      case 28: made = `<dl><dt>${words()}<dd>${inline()}</dl>`; break;
      case 29: made = `<blockquote>${eol()}${block()}</blockquote>`; break;
      case 30: made = `<details><summary>${words()}</summary>${block()}</details>`; break;
      case 31: made = `<style>p{content:"${words()}"}</style>`; break;
      case 32: made = `<listing>\n${words()}</listing><xmp>${words()}</xmp>`; break;
      // namespace confusion: what the cleaning sees and what a browser builds of the projection differ
      case 33: made = `<p>${words()}</p>${pick(CONFUSIONS)}${chance(0.5) ? `<p>${words()}</p>` : ""}`; break;
      // a declarative shadow root between two texts (Chrome joins them), of each mode, a bad one too
      case 34: made = `<div>${words()}<template shadowrootmode=${pick(["open", "closed", "OPEN", "x"])}>${inline()}</template>${chance(0.8) ? words() : ""}${chance(0.3) ? `<template shadowrootmode=open>${words()}</template>${words()}` : ""}</div>`; break;
      // a <select> holding a tag the older rules drop, or with no end tag
      case 35: made = `<select><option>${words()}${chance(0.7) ? `<${pick(SELECT_INSIDE)}>${words()}` : ""}${chance(0.6) ? "</select>" : ""}${words()}<p>${words()}</p>`; break;
      default: made = `<image src=x>${words()}<isindex>${words()}`;
    }
    depth--;
    return made;
  };
  const doctype = pick(["<!DOCTYPE html>", "<!doctype html>", "", '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN">', '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">', "<!DOCTYPE html SYSTEM 'about:legacy-compat'>"]);
  const head = [
    chance(0.85) ? pick(['<meta charset="utf-8">', "<meta charset=UTF-8>", '<meta http-equiv="Content-Type" content="text/html; charset=utf-8">', ""]) : chance(0.3) ? pick(['<meta charset="gbk">', "<script>var s = '<meta charset=gbk>';</script>", '<noscript><meta charset="windows-1252"></noscript>']) : "",
    chance(0.8) ? `<title>${chance(0.15) ? "" : words()}</title>` : "",
    chance(0.4) ? `<style>body { margin: 0 }</style>` : "",
    chance(0.3) ? `<script src="a.js"></script>` : "",
    chance(0.2) ? `<link rel="stylesheet" href="a.css"><link rel="preload" as="script" href="b.js">` : "",
    chance(0.15) ? `<base href="https://example.com/"><meta http-equiv="refresh" content="5">` : "",
    chance(0.2) ? `<!-- ${words()} -->` : "",
  ].filter(Boolean).join(eol());
  let body = Array.from({ length: 2 + Math.floor(random() * 10) }, block).join(eol());
  // Now and then, the bounds of the parser's work: tens of thousands of siblings (elements with no words: a text each would
  // make as many operations), a tag of hundreds of attributes, fonts left open over thousands of paragraphs.
  if (chance(0.005)) body += pick(["<br>", "<span></span>", "<!---->", "<i></i>", "<p></p>"]).repeat(20000 + Math.floor(random() * 40000)) + `<p>${words()}</p>`;
  if (chance(0.005)) body += `<p ${Array.from({ length: 480 + Math.floor(random() * 40) }, (_, index) => `a${index}=1`).join(" ")}>${words()}</p>`;
  if (chance(0.003)) body += Array.from({ length: 1000 + Math.floor(random() * 3000) }, (_, index) => `<p><font size=${index % (5 + Math.floor(random() * 100))}>${chance(0.01) ? words() : ""}`).join("");
  let text = `${chance(0.15) ? BOM : ""}${chance(0.05) ? words() : ""}${doctype}${eol()}<html${chance(0.3) ? ' lang="zh-CN"' : ""}>${eol()}${chance(0.85) ? `<head>${eol()}${head}${eol()}</head>` : head}${eol()}${chance(0.85) ? `<body${attr()}>` : ""}${eol()}${body}${eol()}${chance(0.7) ? "</body>" : ""}${eol()}${chance(0.7) ? "</html>" : ""}${chance(0.7) ? eol() : ""}`;
  if (chance(0.02)) text += `<plaintext>${words()}`;
  if (chance(0.01)) text = text.replace("<body", `${"<div>".repeat(520)}x${"</div>".repeat(520)}<body`);
  return text;
}

// ---------- the review's grammar ----------
const REVIEW_WORDS = ["alpha", "beta", "中文", "😀", "𝒜", "x", "1 < 2", "a>b", "  ", "\t", "Tom", "AT&T", "AT& T", "é", NBSP, ch(0x3000), ch(0xfffd), "&", "#", ";", "]]>", "--", "=", "'", '"'];
const REVIEW_REFERENCES = ["&amp;", "&lt;", "&gt;", "&nbsp;", "&copy;", "&not", "&notin;", "&notit;", "&amp", "&#38;", "&#x26;", "&#169;", "&#x1F600;", "&#0;", "&#xD800;", "&#128;", "&#99999999;", "&noent;", "&#", "&#x;", "&AMP;", "&lt", "&ampx", "&#10;", "&#13;", "&#9;", "&Tab;", "&NewLine;", "&#xFEFF;"];
const REVIEW_TAGS = ["p", "div", "span", "b", "i", "a", "em", "code", "pre", "table", "tr", "td", "th", "tbody", "caption", "ul", "li", "ol", "dl", "dt", "dd", "select", "option", "optgroup", "textarea", "title", "style", "script", "xmp", "iframe", "noscript", "noembed", "noframes", "template", "svg", "math", "foreignObject", "desc", "mi", "mtext", "annotation-xml", "font", "nobr", "form", "button", "h1", "h2", "blockquote", "listing", "plaintext", "frameset", "frame", "body", "head", "html", "meta", "link", "base", "br", "hr", "img", "image", "input", "search", "details", "summary", "ruby", "rt", "rp", "col", "colgroup", "object", "embed", "applet", "marquee", "keygen", "menu", "section", "sub", "sup", "s", "u", "strike", "big", "small", "center", "tt"];
const REVIEW_ATTRS = ["", ' class="c"', " class=x", " id='i'", ' title="a &amp; b"', ' title="a>b"', " data-x=1", ' style="color:red"', ' href="javascript:x"', " onclick=x()", " hidden", ' title="x\r\ny"', ' class="a" class="b"', " shadowrootmode=open", ' encoding="text/html"', " color=red", ' type="hidden"', " a=1 A=2"];
export function reviewPage(random) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const chance = (p) => random() < p;
  const eols = pick([["\n"], ["\r\n"], ["\r"], ["\n", "\r\n", "\r"]]);
  const eol = () => pick(eols);
  const text = () => {
    let made = "";
    for (let index = 0, count = 1 + Math.floor(random() * 5); index < count; index++) made += (chance(0.2) ? pick(REVIEW_REFERENCES) : pick(REVIEW_WORDS)) + (chance(0.5) ? " " : "") + (chance(0.08) ? eol() : "");
    return made;
  };
  const parts = [];
  for (let index = 0, count = 5 + Math.floor(random() * 40); index < count; index++) {
    const roll = random();
    if (roll < 0.4) parts.push(text());
    else if (roll < 0.7) {
      const tag = pick(REVIEW_TAGS);
      parts.push(`<${chance(0.1) ? tag.toUpperCase() : tag}${pick(REVIEW_ATTRS)}${chance(0.05) ? "/" : ""}>`);
    } else if (roll < 0.88) parts.push(`</${pick(REVIEW_TAGS)}${chance(0.05) ? " x=1" : ""}>`);
    else if (roll < 0.92) parts.push(pick(["<!-- c -->", "<!---->", "<!-->", "<!-- a --!> b", "<![CDATA[x]]>", "<?pi?>", "</ x>", "</>", "<!x>"]));
    else if (roll < 0.95) parts.push(eol());
    else if (roll < 0.97) parts.push(pick(["<p>", "<td>", "<li>", "<option>"]) + text());
    else parts.push(pick(["<select><option>o<b>", "<select><option>o</option><i></select>", "<select><a href=x></select>", "<select><marquee></select>", "<div>a<template shadowrootmode=open>s</template>b</div>", "<select><option>x</option></select>"]));
  }
  const head = chance(0.7) ? `<title>${chance(0.2) ? "" : text()}</title>` : "";
  const doctype = pick(["<!DOCTYPE html>", "", '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN">', "<!doctype html>"]);
  let page = `${chance(0.1) ? BOM : ""}${doctype}${eol()}${chance(0.6) ? `<html><head>${chance(0.7) ? '<meta charset="utf-8">' : ""}${head}</head><body>` : head}${eol()}${parts.join("")}${chance(0.5) ? eol() : ""}`;
  if (chance(0.03)) page = page.replace("<body>", `<body>${NUL}`);
  return page;
}

// ---------- a page mutated ----------
export const CORPUS = samplesOf("html").map((sample) => ({ id: sample.id, bytes: readSample(sample) }));
const PIECES = ["<", ">", "&", "&amp;", "</p>", "<p>", "<b>", "</b>", "<!--", "-->", '"', "'", "=", "\r", "\n", "\r\n", BOM, "<table>", "</td>", "<pre>\n", "]]>", "<![CDATA[", "<svg>", "</svg>", "<title>", "</title>", "<script>", "😀", "中", NBSP, "<select>", "<math><mtext>", "<template shadowrootmode=open>"];
export function mutate(bytes, random) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  let buffer = Buffer.from(bytes);
  for (let step = 0, steps = 1 + Math.floor(random() * 4); step < steps; step++) {
    const at = Math.floor(random() * (buffer.length + 1));
    const span = Math.floor(random() * 24);
    const kind = random();
    if (kind < 0.3) buffer = Buffer.concat([buffer.subarray(0, at), buffer.subarray(Math.min(buffer.length, at + span))]);
    else if (kind < 0.5) buffer = Buffer.concat([buffer.subarray(0, at), buffer.subarray(at, at + span), buffer.subarray(at)]);
    else buffer = Buffer.concat([buffer.subarray(0, at), Buffer.from(pick(PIECES)), buffer.subarray(at)]);
  }
  return buffer;
}

/** Page `page` of a run of seed `seed`: { bytes, kind: "made" | "review" | "mutated" }, the same every time. */
export function pageOf(seed, page, { review = 0.15 } = {}) {
  const random = rngOf(seedOf(seed, page, 1));
  const mutated = random() < 0.35;
  const fromReview = !mutated && random() < review;
  const base = mutated && random() < 0.4 ? Buffer.from(CORPUS[Math.floor(random() * CORPUS.length)].bytes) : Buffer.from(fromReview ? reviewPage(random) : makePage(random));
  return { bytes: mutated ? mutate(base, random) : base, kind: mutated ? "mutated" : fromReview ? "review" : "made" };
}