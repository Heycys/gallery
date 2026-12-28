import { parseFragment } from "parse5";
import { escapeMarkup } from "../../shared/escape.mjs";
import { codeSpan, delimiterCan, destination, escapeWords, openedAt, opensFormula } from "./escape.mjs";
import { linkOf, noItemEdges, spacedTokens, spells, styleParts, tokensOf } from "./inline.mjs";
import { WORD } from "../../shared/inline-spacing.mjs";
import { FORMULA_MARKS } from "../../shared/components/markdown.mjs";
import { formulaMarks, formulaSource } from "./math-text.mjs";
import { HIGHLIGHT_EMOJI, colourAt } from "./obsidian-marks.mjs";
import { strictSidesIn } from "../../shared/highlight-sides.mjs";
import { inkTag, partInk } from "./ink.mjs";
import { wholeTag } from "../../shared/obsidian-tags.mjs";
import { hashText, parseTree } from "./parse.mjs";
import { mentionTakes, noteOf } from "./cards.mjs";
import { wikiSource } from "../../shared/wikilinks.mjs";

// A text block's words written back into Markdown ("块内三层"). The
// view's words and the engine's are read as flat runs of tokens (inline.mjs: a character with its formats, an atom, a
// line break) and lined up (the longest run they share); what differs falls into hunks. Each hunk is written at the
// narrowest place of the Markdown that can hold it: within the one text node it changes (layer 1: only those words),
// else within the inline element around it or in its place (layer 2: an element whose range stays keeps its marks,
// what did not change is copied from the source), else the whole block's words anew (layer 3), always copying the
// source of what did not change (an escape, a reference, a soft line break, an atom stay as written). New words are
// escaped by tier (escape.mjs); a format's marks follow the ones the document uses nearest, and where CommonMark would
// not read them as a format (beside Chinese punctuation) its HTML tags are written instead.

const SEP = String.fromCharCode(1);
/** A line break in written words: the line ending and the prefix of the block's next line go there. */
export const LB = String.fromCharCode(2);
const shortHash = (text) => hashText(text).slice(0, 8);

/**
 * The sources a wikilink or an embed of the view's markup (`span`, parse5's: render.mjs `atom`) may be written from, as the view
 * reads one (src/shared/wikilinks.mjs; 052-wiki-write): of words, `[[href]]` where they are what the view shows of its address
 * (data-md-href) alone and `[[href|words]]` (an alias); of a picture's embed (`embed`, its <img>), `![[src]]` with its alt and its
 * size after it or not (`|说明`, `|60`, `|60x40`, `|说明|60`); `!` before an embed. In a table's cell (`cell`) each `|` written `\|`
 * (as the view reads one there, and hashes); elsewhere both (a cell's pasted out of it reads back the same). The writer takes the
 * one whose hash is the atom's data-md (newAtom): what the page made, nothing else.
 */
function wikiSources(span, embed, cell) {
  const value = (node, name) => node.attrs?.find((entry) => entry.name === name)?.value;
  const textOf = (node) => (node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(textOf).join(""));
  const kids = (span.childNodes ?? []).filter((child) => child.nodeName !== "#text" || child.value !== "");
  const insides = [];
  if (embed && kids.length === 1 && kids[0].tagName === "img") {
    const picture = kids[0];
    const [src, alt, width, height] = ["src", "alt", "width", "height"].map((name) => value(picture, name));
    if (wikiSource({ href: src ?? "", embed: true }) === null) return [];
    const sizes = width === undefined ? [null] : [height === undefined ? width : `${width}x${height}`];
    for (const size of sizes) for (const words of [null, alt ?? ""]) {
      insides.push([src, words, size].filter((part) => part !== null).join("|"));
      if (size !== null && words !== null) insides.push([src, size, words].join("|"));
    }
  } else {
    if (kids.some((child) => child.nodeName !== "#text")) return [];
    const href = value(span, "data-md-href");
    const words = textOf(span);
    for (const aliased of [false, true]) {
      const source = wikiSource({ href, words, embed, aliased });
      if (source !== null) insides.push(source.slice(embed ? 3 : 2, -2));
    }
  }
  const sources = new Set();
  for (const inside of insides) {
    if (/[[\]\r\n]/.test(inside)) continue;
    const plain = `${embed ? "!" : ""}[[${inside}]]`;
    if (!cell) sources.add(plain);
    sources.add(plain.replaceAll("|", "\\|"));
  }
  return [...sources];
}

/**
 * The address words of a bare address (GFM's autolink literal) or one in <…> say, as GFM reads them written where
 * the first attempt writes them, alone (bare: as they are; in <…>: <words>): the address of the one link they make
 * whole, of a scheme the view lets through (render.mjs safeAddress: http, https, mailto), which GFM makes of them as
 * a link of the view's is made (verify.mjs derived: the words, or them under http:// or mailto:); else null. So an end
 * GFM leaves out of a bare address (a period, a ], an e-mail address's - or _), a domain it does not take
 * (www.a_b.c_d), words that are no address or no address of those schemes make none. Read alone, at a paragraph's
 * start and unescaped: in the block, what stands before the words (`：`, `，`, a quote, `-`, `[`, `\_`) or the escapes
 * of the first attempt's tiers 1 and 2 (`mailto\:c\@d.example`) may have GFM read them otherwise (mdast's autolink
 * transform, not micromark's tokenizer: an end ~ * _ kept, www. before an e-mail address), so a change written alone
 * (the first attempt) and the same change beside an address run on (the angle attempt) may give two addresses, each
 * read back right (docs/folders.md "Not yet").
 */
export function addressRead(text, form) {
  const url = linkRead(form === "angle" ? `<${text}>` : text, text);
  return url !== null && /^(?:https?|mailto):/i.test(url) ? url : null;
}

// The address of Markdown that GFM reads, alone, as one link over `text` and nothing else; else null.
function linkRead(source, text) {
  const tree = parseTree(source);
  const block = tree.children.length === 1 ? tree.children[0] : null;
  const link = block?.type === "paragraph" && block.children.length === 1 ? block.children[0] : null;
  if (link?.type !== "link" || link.children.length !== 1 || link.children[0].type !== "text" || link.children[0].value !== text) return null;
  return link.url;
}

// An address written <words>: one of a scheme, its words, none of white space, < and > in them.
const angled = (url, text) => /^[a-z][a-z0-9+.-]*:/i.test(url) && url === text && !/[\s<>]/.test(text);

// A link to `url` over `text` as the angle attempt writes it: <words>, else [words](address) (`references`, a disclosure's title:
// the latter alone, <words> being a tag to every browser there, which shows nothing of it).
const linkTo = (url, text, cell, references = false) => (angled(url, text) && !references ? `<${text}>` : `[${escapeWords(text, { tier: 1, cell, references })}](${destination(url)})`);

const noHref = (style) => style.replace(/a\[href=[^\]]*\]/g, "a");
// A style as tokens line up by: a link's address and a color's name left out (a link whose address alone changed, words whose
// color alone changed, 052-md-marks: ink.mjs, compare).
const INK_PART = /(^|\/)(ink|mark)-[a-z]+(?=\/|$)/g;
const looseStyle = (style) => {
  const plain = style.includes("a[href=") ? noHref(style) : style;
  return plain.includes("-") ? plain.replace(INK_PART, "$1$2") : plain;
};
const HTML_ONLY = new Set(["sup", "sub", "mark"]); // and an underline (u[…]): formats only HTML writes (a vault writes a highlight ==…==)
// A highlight's style name (inline.mjs: "mark", a vault's colour's "mark-<colour>"), and its colour (yellow the plain one).
const HIGHLIGHT = /^mark(?:-(red|orange|green|blue|purple))?$/;
const keyOf = (token) => {
  if (token.t === "c") return `c${token.ch}${SEP}${looseStyle(token.style)}`;
  if (token.t === "a") return `a${token.html}${SEP}${looseStyle(token.style)}`;
  if (token.t === "br") return `b${SEP}${looseStyle(token.style)}`;
  if (token.t === "s" || token.t === "i") return `${token.t}${token.html}${SEP}${looseStyle(token.style)}`;
  return `x${token.html}`;
};
// A cell's list's tag and a cell's picture (inline.mjs; render.mjs cellWords, cellPictureOf: 052-md-table-cells): items of the
// view's own, as an atom and a line break are.
const isItemToken = (token) => token.t === "a" || token.t === "br" || token.t === "s" || token.t === "i";

/**
 * A cell's picture the page put in (or changed: its src, alt or width), as GitHub and Obsidian both draw one in a table's cell:
 * `![alt](src)`, one of a width `<img src alt width>` (no Markdown of a width that GitHub reads: 6.5 of the 0.5.1 notes, the
 * plan's 2.4). Its alt's and src's `|` a cell's (escaped `\|`, `&#124;` in an attribute); in a vault an alt that would read
 * as a size (`![200](a.png)`, `![a|200](a.png)`: shared/markdown-picture.mjs markdownAlt) the <img>'s too, and a src the
 * Markdown destination writes in angle brackets (a space in it) too, so that the view reads back the very picture.
 */
export function cellPictureSource({ src, alt = "", width = null }, { obsidian = false } = {}) {
  const sizeLike = obsidian && (alt.includes("|") || /^\s*\d+(?:\s*x\s*\d+)?\s*$/i.test(alt));
  const markdown = width === null && !sizeLike && !/[\s<>|]/.test(src);
  if (markdown) return `![${escapeWords(alt, { tier: 1, cell: true, obsidian })}](${destination(src)})`;
  // (`<` and `>` as references too: the view reads an <img> of neither in its tag alone, sanitize.mjs voidTag.)
  const value = (text) => escapeMarkup(text).replaceAll("|", "&#124;");
  return `<img src="${value(src)}" alt="${value(alt)}"${width !== null ? ` width="${value(width)}"` : ""}>`;
}
const fits = (style, base) => base === "" || style === base || style.startsWith(`${base}/`);
const isSpace = (token) => token?.t === "c" && token.ch === " ";

/**
 * The view's tokens of a text block (`inner`, its inner HTML) with their sources (render.mjs's map `mapped`): each
 * character's [from, to), node and innermost element (within), each atom's and line break's source; the page's pads
 * (inline.mjs) marked. Null when the map does not line up with them.
 */
export function oldTokens(inner, mapped) {
  const raw = tokensOf(inner, { pad: true });
  let chars = 0;
  let items = 0;
  for (const token of raw) {
    if (token.t === "c" && !token.pad) {
      if (chars >= mapped.from.length) return null;
      Object.assign(token, { from: mapped.from[chars], to: mapped.to[chars], node: mapped.node[chars], within: mapped.within?.[chars] ?? -1, index: chars, last: chars });
      chars++;
    } else if (isItemToken(token)) {
      const at = mapped.atomAt?.[items++];
      if (!at) return null;
      Object.assign(token, { from: at.start, to: at.end, within: at.within, kind: at.kind, node: -1 });
    } else Object.assign(token, { from: -1, to: -1, node: -1, within: -1 });
  }
  if (chars !== mapped.from.length || items !== (mapped.atomAt?.length ?? 0)) return null;
  const tokens = spacedTokens(raw);
  const elements = mapped.elements ?? [];
  // A pad stands in the deepest element of a neighbour's whose style it has.
  tokens.forEach((token, index) => {
    if (!token.pad) return;
    for (const near of [tokens[index - 1], tokens[index + 1]]) {
      if (!near || near.pad) continue;
      for (let at = near.within; at >= 0; at = elements[at].parent) {
        if (elements[at].style === token.style) {
          token.within = at;
          return;
        }
      }
    }
  });
  // Each element's span of tokens.
  const spans = elements.map(() => [Infinity, -Infinity]);
  tokens.forEach((token, index) => {
    for (let at = token.within; at >= 0; at = elements[at].parent) {
      spans[at][0] = Math.min(spans[at][0], index);
      spans[at][1] = Math.max(spans[at][1], index + 1);
    }
  });
  return { tokens, elements, spans };
}

/**
 * The engine's tokens of a text block: for words, its spaces the page's (a non-breaking space with the spaces beside it one
 * space), none at its edges, a line ending a space; for code (a code block's, a formula block's, an HTML block's words:
 * `code`) its spaces the page's too, its edges and line endings as they are; for a code block's alone (`exact`) its
 * characters as they are, a non-breaking space, a run of spaces and U+E000 among them. The page writes a code block's text
 * as it shows it (its own inner), a formula block's TeX and an HTML block's words as any text block's (a non-breaking space
 * with the spaces beside it one space): compared exactly, the file's own non-breaking spaces there, which no reader
 * touched, would be written as spaces.
 */
export function newTokens(inner, { code = false, exact = false } = {}) {
  if (exact) return tokensOf(inner);
  const spaced = spacedTokens(tokensOf(inner));
  if (code) return spaced;
  // (A cell's list's item's words as the view reads them: no space at their edges, which HTML shows none of: render.mjs cellListOut.)
  const tokens = noItemEdges(spaced.map((token) => (token.t === "c" && (token.ch === "\n" || token.ch === "\r") ? { ...token, ch: " " } : token)));
  let start = 0;
  let end = tokens.length;
  while (start < end && isSpace(tokens[start])) start++;
  while (end > start && isSpace(tokens[end - 1])) end--;
  return tokens.slice(start, end);
}

// The longest common subsequence of two token runs, by key: { matchOld, matchNew } (-1 for a token of neither).
function lineUp(was, now) {
  const matchOld = new Array(was.length).fill(-1);
  const matchNew = new Array(now.length).fill(-1);
  const a = was.map(keyOf);
  const b = now.map(keyOf);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    matchOld[head] = head;
    matchNew[head] = head;
    head++;
  }
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
    matchOld[a.length - 1 - tail] = b.length - 1 - tail;
    matchNew[b.length - 1 - tail] = a.length - 1 - tail;
    tail++;
  }
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (n > 0 && m > 0 && n * m <= 4_000_000 && n < 65535 && m < 65535) {
    const width = m + 1;
    const table = new Uint16Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = a[head + i] === b[head + j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[head + i] === b[head + j]) {
        matchOld[head + i] = head + j;
        matchNew[head + j] = head + i;
        i++;
        j++;
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
      else j++;
    }
  }
  return { matchOld, matchNew };
}

/**
 * Lines the view's words of a block up with the engine's: { matchOld, matchNew, hunks: [{ oa, ob, na, nb }], links:
 * [{ element, url }] (a link whose address alone changed, its words the same), looks: [{ element, part }] (an element of a
 * color whose color alone changed, its words the same and nothing put in or taken out within it or at its edges: its new style
 * part, ink.mjs; 052-md-marks, "写回只动标记") }.
 */
export function compare(old, now) {
  const { matchOld, matchNew } = lineUp(old.tokens, now);
  // A pair matched by its words whose styles differ in a link's address or a color's name (the parts of one depth of the
  // same kind, keyOf): the link's address changed, or the element's color, when every token of it says the same new one; any
  // other such pair is no match.
  const changes = new Map(); // element -> { kind: "link" | "look", value } (value null: its tokens say two)
  const unmatch = (i) => {
    if (matchOld[i] >= 0) matchNew[matchOld[i]] = -1;
    matchOld[i] = -1;
  };
  for (let i = 0; i < old.tokens.length; i++) {
    const j = matchOld[i];
    if (j < 0 || old.tokens[i].style === now[j].style) continue;
    const was = styleParts(old.tokens[i].style);
    const is = styleParts(now[j].style);
    let element = null;
    for (let depth = 0; depth < was.length; depth++) {
      if (was[depth] === is[depth]) continue;
      const from = linkOf(was[depth]);
      const to = linkOf(is[depth] ?? "");
      const look = from === null && partInk(was[depth]) !== null && partInk(is[depth]) !== null;
      // The element of that depth around the token.
      let at = old.tokens[i].within;
      while (at >= 0 && styleParts(old.elements[at].style).length > depth + 1) at = old.elements[at].parent;
      if (((from === null || to === null) && !look) || at < 0 || element !== null) {
        element = -1;
        break;
      }
      element = look ? { at, kind: "look", value: is[depth] } : { at, kind: "link", value: to };
    }
    if (!element || element === -1) {
      unmatch(i);
      continue;
    }
    const seen = changes.get(element.at);
    if (seen === undefined) changes.set(element.at, { kind: element.kind, value: element.value });
    else if (seen.kind !== element.kind || seen.value !== element.value) seen.value = null;
  }
  const changed = [];
  const looks = [];
  const loose = (at) => {
    const [t0, t1] = old.spans[at];
    for (let i = t0; i < t1; i++) if (matchOld[i] >= 0 && old.tokens[i].style !== now[matchOld[i]].style) unmatch(i);
  };
  for (const [at, { kind, value }] of changes) {
    const [t0, t1] = old.spans[at];
    const depth = styleParts(old.elements[at].style).length - 1;
    const partOf = (i) => styleParts(now[matchOld[i]].style)[depth] ?? "";
    let whole = value !== null;
    for (let i = t0; i < t1 && whole; i++) if (matchOld[i] < 0 || (kind === "link" ? linkOf(partOf(i)) : partOf(i)) !== value) whole = false;
    if (!whole) loose(at);
    else if (kind === "link") changed.push({ element: at, url: value });
    else looks.push({ element: at, part: value });
  }
  let hunks = hunksOf(old, now, matchOld, matchNew);
  // A color changed where words were also put in or taken out within its element or at its edges: the element written again.
  const touched = looks.filter(({ element }) => {
    const [t0, t1] = old.spans[element];
    return hunks.some((hunk) => hunk.oa <= t1 && hunk.ob >= t0);
  });
  if (touched.length) {
    for (const { element } of touched) loose(element);
    hunks = hunksOf(old, now, matchOld, matchNew);
  }
  return { matchOld, matchNew, hunks, links: changed, looks: looks.filter((look) => !touched.includes(look)) };
}

/** The runs of tokens of the view's (`old`) and the engine's (`now`) that line up with none of the other's (compare's hunks). */
export function hunksOf(old, now, matchOld, matchNew) {
  const hunks = [];
  let i = 0;
  let j = 0;
  while (i < old.tokens.length || j < now.length) {
    if (i < old.tokens.length && j < now.length && matchOld[i] === j) {
      i++;
      j++;
      continue;
    }
    const hunk = { oa: i, ob: i, na: j, nb: j };
    while (i < old.tokens.length && matchOld[i] < 0) i++;
    while (j < now.length && matchNew[j] < 0) j++;
    hunk.ob = i;
    hunk.nb = j;
    // A run that only drops the page's pads changes nothing.
    if (hunk.nb === hunk.na && old.tokens.slice(hunk.oa, hunk.ob).every((token) => token.pad)) continue;
    if (hunk.ob > hunk.oa || hunk.nb > hunk.na) hunks.push(hunk);
  }
  return hunks;
}

/**
 * Words of another block's that came into this one (a block joined to the one before it, the part of a block split
 * off): the engine's tokens that none of the block's own lines up with, lined up with the tokens of `donor`
 * (oldTokens' result for that block); each one that lines up is written as that block's source (`compared.donor`).
 */
export function borrow(now, compared, donor) {
  const free = [];
  now.forEach((token, j) => {
    if ((compared.matchNew[j] ?? -1) < 0 && !compared.donor?.has(j)) free.push(j);
  });
  if (!free.length || !donor) return;
  const { matchNew } = lineUp(donor.tokens, free.map((j) => now[j]));
  compared.donor ??= new Map();
  matchNew.forEach((i, k) => {
    if (i < 0 || donor.tokens[i].from < 0 || donor.tokens[i].pad) return;
    compared.donor.set(free[k], donor.tokens[i]);
    if (inEquals(donor.elements, donor.tokens[i].within)) (compared.equals ??= new Set()).add(free[k]);
  });
}

// Whether the element `at` of `elements`, or one around it, is a highlight written ==…==.
const inEquals = (elements, at) => {
  for (; at >= 0; at = elements[at].parent) if (elements[at].type === "mark" && !elements[at].html) return true;
  return false;
};
// The chain of elements around an old token, innermost first.
const chainOf = (old, token) => {
  const chain = [];
  for (let at = token.within; at >= 0; at = old.elements[at].parent) chain.push(at);
  return chain;
};
const parentStyle = (old, at) => (old.elements[at].parent >= 0 ? old.elements[old.elements[at].parent].style : "");

/**
 * Where each hunk of a block is written (`layer` 2: as narrow as it can be; 3: the whole block's words): regions
 * [{ from, to, style, ns, ne, pads }] (the source range replaced, the style around it, the span of the engine's
 * tokens written there, spaces for the page's pads passed on the way), none overlapping. `edges`: the block's words'
 * source range [start, end) (for a block of no words, where they would go).
 */
export function regionsOf(old, now, compared, { layer = 2, edges }) {
  const { matchOld, matchNew, hunks } = compared;
  const spanOf = (t0, t1) => {
    // The engine's tokens of the old span [t0, t1) and of the hunks touching it.
    let ns = null;
    let ne = null;
    for (let i = t0; i < t1; i++) if (matchOld[i] >= 0) {
      ns ??= matchOld[i];
      ne = matchOld[i] + 1;
    }
    for (const hunk of hunks) {
      if (hunk.oa < t1 && hunk.ob > t0 || (hunk.oa === hunk.ob && hunk.oa > t0 && hunk.oa < t1) || (hunk.oa >= t0 && hunk.ob <= t1 && hunk.ob > hunk.oa)) {
        ns = ns === null ? hunk.na : Math.min(ns, hunk.na);
        ne = ne === null ? hunk.nb : Math.max(ne, hunk.nb);
      }
    }
    return [ns ?? 0, ne ?? 0];
  };
  const runFits = (ns, ne, style) => now.slice(ns, ne).every((token) => fits(token.style, style));
  const whole = () => ({ from: edges[0], to: edges[1], style: "", ns: 0, ne: now.length, os: 0, oe: old.tokens.length, element: -1 });
  if (layer >= 3) return [whole()];
  const regions = [];
  for (const hunk of hunks) {
    const gone = old.tokens.slice(hunk.oa, hunk.ob).filter((token) => !token.pad);
    const added = now.slice(hunk.na, hunk.nb);
    let region = null;
    if (gone.length > 0) {
      const [first] = gone;
      const style = first.style;
      if (gone.every((token) => token.t === "c" && token.node >= 0 && token.node === first.node && token.from >= 0) && added.every((token) => token.t === "c" && token.style === style)) {
        region = { from: first.from, to: gone.at(-1).to, style, ns: hunk.na, ne: hunk.nb, os: hunk.oa, oe: hunk.ob, element: first.within, text: true };
      }
      // A formula made another: its own source alone.
      else if (gone.length === 1 && first.kind === "math" && first.from >= 0 && added.length === 1 && added[0].t === "a" && /doc-math-inline/.test(added[0].html) && added[0].style === style) {
        region = { from: first.from, to: first.to, style, ns: hunk.na, ne: hunk.nb, os: hunk.oa, oe: hunk.ob, element: first.within };
      }
    } else {
      // Words put in where nothing was: beside a neighbour of the same style, else at an element's edge.
      let left = hunk.oa - 1;
      let padsLeft = 0;
      while (left >= 0 && old.tokens[left].pad) {
        left--;
        padsLeft++;
      }
      let right = hunk.ob;
      let padsRight = 0;
      while (right < old.tokens.length && old.tokens[right].pad) {
        right++;
        padsRight++;
      }
      const candidates = [];
      const L = old.tokens[left];
      const R = old.tokens[right];
      if (L && L.from >= 0) candidates.push({ at: L.to, style: L.style, pads: padsLeft, side: -1, plain: L.t === "c" });
      if (R && R.from >= 0) candidates.push({ at: R.from, style: R.style, pads: padsRight, side: 1, plain: R.t === "c" });
      if (L) for (const at of chainOf(old, L)) {
        if (old.spans[at][1] - 1 !== left) break;
        candidates.push({ at: old.elements[at].end, style: parentStyle(old, at), pads: padsLeft, side: -1 });
      }
      if (R) for (const at of chainOf(old, R)) {
        if (old.spans[at][0] !== right) break;
        candidates.push({ at: old.elements[at].start, style: parentStyle(old, at), pads: padsRight, side: 1 });
      }
      if (!L) candidates.push({ at: edges[0], style: "", pads: padsLeft, side: -1 });
      if (!R) candidates.push({ at: edges[1], style: "", pads: padsRight, side: 1 });
      const plainIn = (style) => added.every((token) => token.t === "c" && token.style === style);
      const exact = candidates.find((candidate) => candidate.plain && plainIn(candidate.style)) ?? candidates.find((candidate) => plainIn(candidate.style));
      const deepest = [...candidates].filter((candidate) => runFits(hunk.na, hunk.nb, candidate.style)).sort((a, b) => styleParts(b.style).length - styleParts(a.style).length)[0];
      const chosen = exact ?? deepest;
      if (chosen) region = { from: chosen.at, to: chosen.at, style: chosen.style, ns: hunk.na, ne: hunk.nb, os: hunk.oa, oe: hunk.ob, element: null, pads: { left: chosen.side < 0 ? chosen.pads : 0, right: chosen.side > 0 ? chosen.pads : 0 }, text: plainIn(chosen.style) };
    }
    if (!region) {
      // Wider: the lowest element holding all the hunk's tokens (both neighbours of words put in), its inside, else its whole.
      const near = gone.length > 0 ? gone : [old.tokens[hunk.oa - 1], old.tokens[hunk.ob]].filter(Boolean);
      const chains = near.map((token) => chainOf(old, token));
      let common = chains.length ? chains[0].find((at) => chains.every((chain) => chain.includes(at))) ?? -1 : -1;
      for (; common >= 0 && !region; common = old.elements[common].parent) {
        const element = old.elements[common];
        const [t0, t1] = old.spans[common];
        const [ns, ne] = spanOf(t0, t1);
        if (element.open[1] <= element.close[0] && runFits(ns, ne, element.style)) region = { from: element.open[1], to: element.close[0], style: element.style, ns, ne, os: t0, oe: t1, element: common };
        else if (runFits(ns, ne, parentStyle(old, common))) region = { from: element.start, to: element.end, style: parentStyle(old, common), ns, ne, os: t0, oe: t1, element: common, outer: true };
      }
      if (!region) return [whole()];
    }
    regions.push(region);
  }
  // Regions that overlap (or touch inside one source range) become the whole block's: rare, and safe.
  regions.sort((a, b) => a.from - b.from || a.to - b.to);
  for (let index = 1; index < regions.length; index++) {
    const [a, b] = [regions[index - 1], regions[index]];
    if (b.from < a.to || (b.from === a.to && (a.to > a.from || b.to > b.from) && a.ne > b.ns)) return [whole()];
    if (b.ns < a.ne) return [whole()];
  }
  return regions;
}

/**
 * The Markdown written for the engine's tokens now[ns, ne) in a place whose style is `style` (`region`), copying the
 * source of what lines up with the view's (old: oldTokens' result, compared: compare's; either may be null for words
 * that are all new). Options: `md` (the source), `tier` (escapes), `html` (formats as their HTML tags), `mode`
 * ("splice": soft line breaks kept as written, a new line break the eol and `prefix`; "lines": every line break LB;
 * "single": on one line, a soft break a space), `cell`, `breaks` (the dialect writes a line break as a plain one), `obsidian`
 * (the dialect is Obsidian's: escapeWords; `tagsAsWords`, a #tag typed escaped at tier 2 as any words),
 * `references` (a disclosure's title's words: escapeWords'; its new formats their HTML tags, which GitHub reads in a `<summary>` where it
 * shows Markdown's marks as words; a link stays Markdown's, an `<a>` being an atom of the view's), `markers` (what each format is written with: { strong, em, s }), `atoms` (data-md hash -> source of an atom of the
 * file's), `before`/`after` (the source around the place), `lineStart` (`marked`: after an item's marker or a footnote's label, where no formula block starts),
 * `lead` (what its line has before it) and `own` (the words stay in the containers they were in: headDollars). Returns the text, or { reason }.
 */
export function writeWords(now, region, old, compared, options) {
  const { md = "", tier = 0, fresh: anew = false, angle = false, mode = "splice", cell = false, breaks = false, eol = "\n", prefix = "", markers = {}, atoms = new Map(), obsidian = false, references = false } = options;
  const matchNew = compared?.matchNew ?? [];
  const pieces = [];
  let failure = null;
  const fail = (reason) => {
    failure ??= reason;
  };
  const raw = (text) => pieces.push({ k: "raw", s: text });
  const fresh = (text) => pieces.push({ k: "new", s: text });
  const lineBreak = () => pieces.push({ k: "lb" });
  // A source written in this mode: its line endings (and the prefixes after them) the mode's.
  const sourceText = (text, soft) => {
    if (mode === "splice" || !/[\r\n]/.test(text)) return raw(text);
    if (mode === "single") return raw(soft ? " " : text.replace(/[ \t]*(?:\\)?(?:\r\n|\n|\r)[\s\S]*$/, "<br>"));
    const head = text.replace(/(?:\r\n|\n|\r)[\s\S]*$/, "");
    if (head) raw(head);
    lineBreak();
  };
  const oldOf = (j) => (matchNew[j] >= 0 && old ? old.tokens[matchNew[j]] : null);
  // Whether any of the engine's tokens now[j, k) stood in a highlight the file writes ==…== (of this block, or of the one it came from).
  const fromEquals = (j, k) => {
    for (let index = j; index < k; index++) {
      if (compared?.equals?.has(index)) return true;
      const was = oldOf(index);
      if (was && inEquals(old.elements, was.within)) return true;
    }
    return false;
  };

  const emitToken = (token, j) => {
    const was = oldOf(j) ?? compared?.donor?.get(j) ?? null;
    if (token.t === "c") {
      // A pad the page put in: none in the file, while the page would put it there again (a word beside the inline
      // code or formula); else the space the reader now has there (at an edge of the words none: Markdown keeps none).
      if (was?.pad) {
        const isItem = (near) => near && (near.t === "a" || (near.t === "c" && /\/code$/.test(near.style)));
        const [left, right] = [now[j - 1], now[j + 1]];
        const other = isItem(left) ? right : isItem(right) ? left : null;
        if (other && other.t === "c" && WORD.test(other.ch)) return;
        if (!other && !(left && right)) return;
        return raw(" ");
      }
      if (was && was.from >= 0 && !anew && was.to - was.from === 1 && md[was.from] === "$") return pieces.push({ k: "raw", s: "$", at: was.from }); // (`at`: headDollars)
      // (A line ending's source goes to the next line's words; to what starts it where that is none: its container's marks before that too.)
      if (was && was.from >= 0 && !anew) return sourceText(md.slice(was.from, was.to) + (/[\r\n]$/.test(md.slice(was.from, was.to)) && was.from >= region.from && was.to < region.to ? /^[ \t>]*/.exec(md.slice(was.to, region.to))[0] : ""), was.ch === " ");
      if (was && was.from >= 0 && /[\r\n]/.test(md.slice(was.from, was.to))) return sourceText(md.slice(was.from, was.to), true);
      return fresh(token.ch);
    }
    if (token.t === "a") {
      if (was && was.from >= 0) {
        // A formula of the file's: as written, unless what now stands beside it would leave it words, or a block (assemble).
        const source = md.slice(was.from, was.to);
        if (/doc-math-inline/.test(token.html)) {
          const { marks, tex } = formulaMarks(source);
          return pieces.push({ k: "raw", s: source, formula: tex, marks, at: was.from });
        }
        return raw(source);
      }
      return newAtom(token);
    }
    if (token.t === "br") {
      if (was && was.from >= 0) return sourceText(md.slice(was.from, was.to), false);
      if (cell || mode === "single") return raw("<br>");
      if (!breaks) raw("\\");
      return lineBreak();
    }
    // A cell's list's tag, a cell's picture (052-md-table-cells): the file's as written where it stays (its blanks beside a tag
    // with it), else as the page writes a tag (<ul><li>…</li></ul>) and cellPictureSource a picture; in a cell alone, a tag in no
    // format (a picture in one, `**粗![图](a.png)**`, its marks the run's as an atom's are).
    if ((token.t === "s" || token.t === "i") && cell && (token.t === "i" || !token.style)) {
      if (was && was.from >= 0) return raw(md.slice(was.from, was.to));
      return raw(token.t === "s" ? token.html : cellPictureSource(token, { obsidian }));
    }
    fail("unsupported");
  };
  const newAtom = (token) => {
    const fragment = parseFragment(token.html);
    const span = fragment.childNodes[0];
    const classes = (span?.attrs?.find((entry) => entry.name === "class")?.value ?? "").split(/\s+/);
    const text = (node) => (node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(text).join(""));
    if (classes.includes("doc-math-inline")) {
      const tex = text(span).replace(/^\\\(/, "").replace(/\\\)$/, "");
      if (!tex.trim()) return fail("unsupported");
      return pieces.push({ k: "raw", s: formulaSource(tex), formula: tex, marks: span.attrs.find((entry) => entry.name === FORMULA_MARKS)?.value ?? null });
    }
    // A page block the page made or changed ("@", the "/" menu's 页面, a link's 图标视图, one pasted: 052-md-links, cards.mjs): its link
    // and `<!-- gallery:mention -->` right after it, its words its title (no icon: a Markdown file keeps none), its address one a page
    // block of a Markdown page takes; any other refused.
    if (span?.tagName === "a" && classes.includes("doc-link-mention")) {
      const href = span.attrs.find((entry) => entry.name === "href")?.value;
      const title = (span.childNodes ?? []).filter((child) => child.nodeName === "#text").map((child) => child.value).join("").replace(/\s+/g, " ").trim();
      if (!mentionTakes(href) || !title || title.length > 300) return fail("unsupported");
      return raw(`[${escapeWords(title, { tier: 1, obsidian, cell, before: "[", after: "]" })}](${destination(href)})${noteOf("mention")}`);
    }
    const hash = span?.attrs?.find((entry) => entry.name === "data-md")?.value;
    // A vault's #tag the file holds no more where the engine has it (one the page still shows where the file now reads the words
    // next to it otherwise: `#abc` with an x typed after it, `#abcx` in the file), or one of another note's (pasted, into a vault's
    // page or a plain folder's): its words, which are its source (render.mjs), when they are one tag whole and data-md is their
    // hash (as the view writes one: editor/components/markdown/index.mjs lets the commit through so); read back as a tag in a
    // vault, as words elsewhere (verify.mjs compares the two alike). Any other is refused.
    if (classes.includes("doc-md-atom") && span?.attrs?.find((entry) => entry.name === "data-md-kind")?.value === "tag") {
      const tag = text(span);
      return wholeTag(tag) && hash === shortHash(tag) ? raw(tag) : fail("unsupported");
    }
    if (classes.includes("doc-md-atom") && hash && atoms.has(hash)) return raw(atoms.get(hash));
    // A footnote's reference the page made ("/" 脚注): [^label], its label the identifier it names.
    const label = span?.attrs?.find((entry) => entry.name === "data-md-fn")?.value;
    if (classes.includes("doc-md-atom") && span?.attrs?.find((entry) => entry.name === "data-md-kind")?.value === "footnote" && label && !/[\s\]\\^[]/.test(label)) return raw(`[^${label}]`);
    // A wikilink or an embed the page made (the "@" and "[[" menu, "/" 子页面 in a vault: src/server/subpage-link.mjs wikiAtom), or
    // one of another note's pasted: the source the view reads it from (wikiSources), the one whose hash is its data-md (a chip
    // changed, none of them). The view of what is written draws it again as this very chip, or the write is refused (verify.mjs): a
    // dialect of no wikilinks (a plain folder's page), a "!" written right before a wikilink (an embed), a picture's embed alone in
    // its paragraph (a picture block).
    const kind = span?.attrs?.find((entry) => entry.name === "data-md-kind")?.value;
    if (classes.includes("doc-md-atom") && (kind === "wikilink" || kind === "embed") && hash) {
      const found = wikiSources(span, kind === "embed", cell).find((source) => shortHash(source) === hash);
      return found ? raw(found) : fail("unsupported");
    }
    // The file's own HTML or picture put back where it holds it no more (an undo): its source where what the view shows of it is that
    // source (`<a href="b.md">乙</a>`, a tag alone, a picture), again the one whose hash is its data-md; else refused.
    if (classes.includes("doc-md-atom") && (kind === "html" || kind === "image") && hash) {
      const picture = span.childNodes.length === 1 && span.childNodes[0].tagName === "img" ? span.childNodes[0] : null;
      const value = (name) => picture?.attrs.find((entry) => entry.name === name)?.value ?? "";
      const found = [text(span), token.html.replace(/^<span\b[^>]*>|<\/span>$/g, ""), `![${value("alt")}](${value("src")})`].find((source) => shortHash(source) === hash);
      return found ? raw(found) : fail("unsupported");
    }
    fail("unsupported");
  };
  // The view's element the engine's tokens now[j, k) in `inner` (a style) stand for, when they keep its range.
  const counterpart = (j, k, inner) => {
    if (!old) return null;
    let at = null;
    for (let index = j; index < k && at === null; index++) {
      const was = oldOf(index);
      if (!was || was.pad) continue;
      for (let e = was.within; e >= 0; e = old.elements[e].parent) {
        if (old.elements[e].style === inner) {
          at = e;
          break;
        }
      }
      if (at === null) return null;
    }
    if (at === null) return null;
    const [t0, t1] = old.spans[at];
    for (let i = t0; i < t1; i++) {
      const match = compared.matchOld[i];
      if (match >= 0 && (match < j || match >= k)) return null;
    }
    for (let index = j; index < k; index++) {
      const match = matchNew[index];
      if (match >= 0 && !old.tokens[match].pad && (match < t0 || match >= t1)) return null;
    }
    let intact = k - j === t1 - t0;
    for (let index = j; index < k && intact; index++) if (matchNew[index] !== t0 + index - j || now[index].style !== old.tokens[matchNew[index]].style) intact = false;
    return { at, intact };
  };
  // Whether the engine's tokens around now[j, k), the words of the view's element `at`, are the view's around it as
  // they were: the one before it, and what follows it up to a space, a line break or what is no character (or the
  // block's end; an e-mail address's up to the first character no address of one holds), the page's pads passed on
  // either side (the view's pad; the engine's space the page put there, lined up with it). A bare address so is read
  // no further than it was.
  const bounded = (at, j, k) => {
    const [t0, t1] = old.spans[at];
    const padded = (n) => matchNew[n] >= 0 && old.tokens[matchNew[n]].pad;
    const mail = /^mailto:/i.test(old.elements[at].url ?? "");
    let before = t0 - 1;
    while (before >= 0 && old.tokens[before].pad) before--;
    let previous = j - 1;
    while (previous >= 0 && padded(previous)) previous--;
    if (previous < 0 ? before >= 0 : before < 0 || matchNew[previous] !== before) return false;
    for (let n = k, o = t1; ; n++, o++) {
      while (n < now.length && padded(n)) n++;
      while (o < old.tokens.length && old.tokens[o].pad) o++;
      if (n >= now.length) return o >= old.tokens.length;
      if (o >= old.tokens.length || matchNew[n] !== o) return false;
      if (now[n].t !== "c" || /\s/.test(now[n].ch) || (mail && !/[\w.+-]/.test(now[n].ch))) return true;
    }
  };
  const emitRange = (j0, j1, base) => {
    const depth = styleParts(base).length;
    let j = j0;
    while (j < j1 && !failure) {
      const parts = styleParts(now[j].style);
      if (parts.length <= depth) {
        emitToken(now[j], j);
        j++;
        continue;
      }
      const part = parts[depth];
      let k = j + 1;
      while (k < j1 && styleParts(now[k].style)[depth] === part && styleParts(now[k].style).length > depth) k++;
      emitElement(part, j, k, `${base}/${part}`);
      j = k;
    }
  };
  // The engine's tokens now[j, k), one style `inner`, cut where they pass from one of the view's elements of that style to the next
  // (each token of the file's in the element it was in, a new one in that of the token before it, or after it when only that one
  // has its style: a word typed in the second's italic), each part its element's counterpart: two or more highlights of a vault
  // side by side (`==甲====丙==`, the words between them taken away), each written with its own marks. Else null (one element,
  // or a part that keeps none). Not on the attempt written afresh, which writes them as one, as before.
  const sideBySide = (j, k, inner) => {
    if (!old || anew) return null;
    const own = [];
    for (let index = j; index < k; index++) {
      const was = oldOf(index);
      let at = null;
      if (was && !was.pad) for (let e = was.within; e >= 0 && at === null; e = old.elements[e].parent) if (old.elements[e].style === inner) at = e;
      own.push(at);
    }
    const near = (index, step) => {
      for (let at = index + step; at >= 0 && at < own.length; at += step) if (own[at] !== null) return at;
      return -1;
    };
    const style = (at) => now[j + at].style;
    const parts = [];
    for (let index = 0; index < own.length; index++) {
      let at = own[index];
      if (at === null) {
        const [before, after] = [near(index, -1), near(index, 1)];
        const pick = after >= 0 && (before < 0 || (style(after) === style(index) && style(before) !== style(index))) ? after : before;
        if (pick < 0) return null;
        at = own[pick];
      }
      if (at !== parts.at(-1)?.at) parts.push({ at, j: j + index, k: j + index + 1 });
      else parts.at(-1).k = j + index + 1;
    }
    if (parts.length < 2 || parts.some((each) => !counterpart(each.j, each.k, inner))) return null;
    return parts;
  };
  const emitElement = (part, j, k, inner) => {
    const found = counterpart(j, k, inner);
    if (!found && (obsidian ? HIGHLIGHT.test(part) : part === "mark")) {
      const parts = sideBySide(j, k, inner);
      if (parts) {
        for (const each of parts) emitElement(part, each.j, each.k, inner);
        return;
      }
    }
    if (found) {
      const element = old.elements[found.at];
      // A format written with marks (** _ ~~): its marks kept, checked again where what stands beside them changed
      // (words typed against them may stop them opening or closing: then its HTML tags).
      // (A vault's ==highlight== too: its marks, an emoji of its colour and all, kept; checked by Obsidian's rule, assemble.)
      if (["strong", "em", "s", "mark"].includes(element.type) && !element.html && element.open[1] > element.open[0]) {
        const pair = { colour: element.type === "mark" && Boolean(element.color) };
        const side = (at) => md[at] ?? "";
        // (`held`: it opened, or closed, where it stood by CommonMark's rule too, as GitHub reads it: assemble.)
        const held = (from, to, opening) => {
          const ch = md[from];
          while (from > 0 && md[from - 1] === ch) from--;
          while (to < md.length && md[to] === ch) to++;
          const can = delimiterCan(ch, md[from - 1], md[to]);
          return opening ? can.open : can.close;
        };
        pieces.push({ k: "mark", type: element.type, s: md.slice(element.open[0], element.open[1]), open: true, pair, was: [side(element.open[0] - 1), side(element.open[1])], held: held(element.open[0], element.open[1], true) });
        if (found.intact && !anew) raw(md.slice(element.open[1], element.close[0]));
        else emitRange(j, k, inner);
        pieces.push({ k: "mark", type: element.type, s: md.slice(element.close[0], element.close[1]), open: false, pair, was: [side(element.close[0] - 1), side(element.close[1])], held: held(element.close[0], element.close[1], false) });
        return;
      }
      // A bare address (GFM's autolink literal) runs on into the words after it where nothing stops it: written <…>
      // (an address of a scheme) or as a link (www., an e-mail address) when the attempt asks; one whose words and
      // what stands around it are as they were (another address of the block) stays as written. An address (bare or
      // in <…>) whose words the reader changed, one text node of the engine's, goes where GFM reads its words, as the
      // first attempt writes them (addressRead): <words> (a scheme's), [words](http://words) (www.),
      // [words](mailto:words); words GFM reads as no one address keep the address, [words](address), as words of two
      // links run into one (a link to the address pasted against it) do.
      if (angle && element.type === "a" && (element.form === "literal" || element.form === "angle")) {
        if (found.intact && !anew && (element.form === "angle" || bounded(found.at, j, k))) return raw(md.slice(element.start, element.end));
        const words = now.slice(j, k).map((token) => (token.t === "c" ? token.ch : null));
        if (words.includes(null)) return fail("verify");
        const text = words.join("");
        // (Where GFM reads them so: addressRead. Not in a cell when they hold a |, which <…> and (…) would leave bare,
        // ending the cell; nor where that link, written, does not read back alone as itself: a control character no <…>
        // or (…) holds (DEL; an & that would start an entity, &amp; or &#38;, is written \& by destination, so it reads
        // back as itself); nor where the address is one the words spell, the reader having changed
        // no more than its scheme (https:// taken off www.a.example/x or c@d.example.com; HTTPS:// as https://): its
        // address stays, as the check asks (inline.mjs spells, verify.mjs sameLinks). Other words keep the view's
        // address, the engine's.)
        let url = element.url;
        if (!found.intact && !spells(url, text) && new Set(now.slice(j, k).map((token) => token.text)).size === 1 && !(cell && text.includes("|"))) {
          const read = addressRead(text, element.form);
          if (read !== null && linkRead(linkTo(read, text, false), text) === read) url = read;
        }
        return raw(linkTo(url, text, cell, references));
      }
      if (found.intact && !anew) return raw(md.slice(element.start, element.end));
      const shortcut = element.type === "a" && (element.form === "collapsed" || element.form === "shortcut");
      raw(md.slice(element.open[0], element.open[1]));
      // (Inline code written as HTML, <kbd> or <code>: its words are Markdown's, escaped as any.)
      if (element.type === "code" && !element.html) {
        const words = now.slice(j, k).map((token) => (token.t === "c" ? token.ch : null));
        if (words.includes(null)) return fail("unsupported");
        const text = words.join("");
        const fence = md.slice(element.open[0], element.open[1]).replace(/ $/, "");
        if (text.includes(fence) || /^`|`$/.test(text)) return fail("verify");
        raw(cell ? text.replaceAll("|", "\\|") : text);
      } else emitRange(j, k, inner);
      if (shortcut) return raw(`][${md.slice(element.open[1], element.close[0])}]`);
      return raw(md.slice(element.close[0], element.close[1]));
    }
    const url = linkOf(part);
    if (url !== null) {
      // A link whose words are its address (of a scheme): <address>, as one writes it.
      const words = now.slice(j, k).map((token) => (token.t === "c" && token.style === inner ? token.ch : null));
      if (!words.includes(null) && words.join("") === url && /^[a-z][a-z0-9+.-]*:/i.test(url) && !/[\s<>\\]/.test(url) && !(references && angle)) return raw(references ? url : `<${url}>`);
      raw("[");
      emitRange(j, k, inner);
      return raw(`](${destination(url)})`);
    }
    if (part === "code") {
      if (references) {
        raw("<code>");
        emitRange(j, k, inner);
        return raw("</code>");
      }
      const words = now.slice(j, k).map((token) => (token.t === "c" ? token.ch : null));
      if (words.includes(null)) return fail("unsupported");
      return raw(codeSpan(words.join(""), { cell }));
    }
    if (part === "strong" || part === "em" || part === "s") {
      const pair = {};
      const marker = markers[part] ?? { strong: "**", em: "*", s: "~~" }[part];
      pieces.push({ k: "mark", type: part, s: marker, open: true, pair });
      emitRange(j, k, inner);
      pieces.push({ k: "mark", type: part, s: marker, open: false, pair });
      return;
    }
    // A highlight in a vault: ==…== (a colour's emoji after the opening ==, as Obsidian writes it), else <mark> where == would
    // not read back (assemble). Outside one a new highlight is a <mark>, which GitHub reads too; words that were in one of the file's
    // ==…== (one split in two, two joined) keep its marks.
    const highlight = obsidian || (part === "mark" && fromEquals(j, k)) ? HIGHLIGHT.exec(part) : null;
    if (highlight) {
      const pair = { colour: Boolean(highlight[1]) };
      pieces.push({ k: "mark", type: "mark", s: `==${highlight[1] ? HIGHLIGHT_EMOJI[highlight[1]] : ""}`, open: true, pair });
      emitRange(j, k, inner);
      pieces.push({ k: "mark", type: "mark", s: "==", open: false, pair });
      return;
    }
    // A color of words (052-md-marks: ink.mjs), but a yellow background (<mark>, below): <span style="color: #…">, <span
    // style="background-color: #…">, the light value of one of Gallery's nine (in a vault one of no colour of Obsidian's too).
    const ink = part === "mark" ? null : partInk(part);
    if (ink) {
      raw(inkTag(ink));
      emitRange(j, k, inner);
      return raw("</span>");
    }
    // A format Markdown writes as HTML alone (the file's own, or one the page made: Ctrl+U on a Markdown page since 052-md-marks;
    // a split or a join carries one into words of no element of the view's): its tags (an underline <u>, a highlight <mark>).
    const tags = /^u(?:\[|$)/.test(part) ? "u" : HTML_ONLY.has(part) ? part : null;
    if (tags) {
      raw(`<${tags}>`);
      emitRange(j, k, inner);
      return raw(`</${tags}>`);
    }
    fail("unsupported");
  };

  const { ns, ne, style } = region;
  if (region.pads?.left) raw(" ".repeat(region.pads.left));
  emitRange(ns, ne, style);
  if (region.pads?.right) raw(" ".repeat(region.pads.right));
  if (failure) return { reason: failure };
  return assemble(pieces, options);
}

const TAGS = { strong: ["<strong>", "</strong>"], em: ["<em>", "</em>"], s: ["<del>", "</del>"], mark: ["<mark>", "</mark>"] };
// Whether a vault's == mark (`s`, at [start, end) of `text`, the pieces `previous` and `next` beside it) reads as one where it
// stands (obsidian-marks.mjs's rule): an opening one after no `=` and before what is no white space nor `=` nor one of the
// colours' emoji (a plain `==` before 🔴 would open a red one; a colour's emoji, if it has one, is its next character), a closing
// one before no `=` and after what is no white space nor `=`. An escaped `\=` beside it is a character, and a pair's close
// right before the next pair's opening one run of `=` that closes with its first two and opens with its last two, as
// `==甲====乙==` reads.
const escapedAt = (text, at) => {
  let slashes = 0;
  while (text[at - 1 - slashes] === "\\") slashes++;
  return slashes % 2 === 1;
};
const highlightHolds = (text, start, end, opening, previous, next, obsidian) => {
  if (!obsidian) return strictHolds(text, start, end, opening, previous, next);
  const [before, after] = [text[start - 1], text[end]];
  const beside = (piece) => piece?.k === "mark" && piece.type === "mark" && !piece.pair.html && piece.open !== opening;
  if (opening) {
    if (before === "=" && !escapedAt(text, start - 1) && !beside(previous)) return false;
    return text.slice(start, end) !== "==" || (after !== undefined && after !== "=" && !/\s/.test(after) && !colourAt(text, end));
  }
  if (after === "=" && !beside(next)) return false;
  return before !== undefined && (before !== "=" || escapedAt(text, start - 1)) && !/\s/.test(before);
};
// The same outside a vault (highlight-sides.mjs strictSides): the close of one highlight right before the opening of the next the one run
// of four = there is.
const strictHolds = (text, start, end, opening, previous, next) => {
  const beside = (piece) => piece?.k === "mark" && piece.type === "mark" && !piece.pair.html && piece.open !== opening;
  const sides = strictSidesIn(text, start, end);
  if (opening) return sides.open || (beside(previous) && text[start - 1] === "=" && strictSidesIn(` ${text.slice(start)}`, 1, 1 + end - start).open);
  return sides.close || (beside(next) && text[end] === "=" && strictSidesIn(text.slice(0, end), start, end).close);
};
// The piece nearest `index` of `pieces` going `step` (-1, 1) that writes something (the escaped words' run leaves empty ones).
const nearby = (pieces, index, step) => {
  let at = index + step;
  while (pieces[at]?.k === "raw" && pieces[at].s === "") at += step;
  return pieces[at];
};
// A pair of a colour's (its emoji a mark of its own: a <mark> has no colour) that would not stand where it is: what stops it
// written so that it reads the same and the pair stands, where that is a character of the words beside it (`piece` the
// mark at [start, end) of `text`, `index` its place in `pieces`): white space just inside its close as a character reference
// (`&#32;`), an `=` beside it escaped (`\=`). Whether it was.
function keepColour(pieces, index, text, start, end) {
  const piece = pieces[index];
  const [previous, next] = [nearby(pieces, index, -1), nearby(pieces, index, 1)];
  const rewrite = (other, from, to) => {
    if (other?.k !== "raw") return false;
    other.s = other.s.slice(0, from) + to + other.s.slice(from + 1);
    return true;
  };
  const [before, after] = [text[start - 1], text[end]];
  if (!piece.open && before !== undefined && /\s/.test(before) && !/[\r\n]/.test(before) && previous?.k === "raw" && previous.s.endsWith(before)) return rewrite(previous, previous.s.length - 1, `&#${before.codePointAt(0)};`);
  if (!piece.open && after === "=" && next?.k === "raw" && next.s.startsWith("=")) return rewrite(next, 0, "\\=");
  if (piece.open && before === "=" && !escapedAt(text, start - 1) && previous?.k === "raw" && previous.s.endsWith("=")) return rewrite(previous, previous.s.length - 1, "\\=");
  return false;
}
// The character (a whole code point: a plane-2 ideograph is two units) before `at` and at `at` of `text`; undefined at an edge.
const pointBefore = (text, at) => {
  if (at <= 0) return undefined;
  const unit = text.charCodeAt(at - 1);
  const high = at >= 2 ? text.charCodeAt(at - 2) : 0;
  return unit >= 0xdc00 && unit <= 0xdfff && high >= 0xd800 && high <= 0xdbff ? text.slice(at - 2, at) : text[at - 1];
};
const pointAt = (text, at) => (at < text.length ? String.fromCodePoint(text.codePointAt(at)) : undefined);

// A `$$` of the file's words (pieces with `at`) that now opens a formula to other readers (escape.mjs opensFormula), and did not where the file had it: the words
// before it deleted, a line begun there, the `$` after it on its line gone, its block another. Each `$` of it escaped, as one typed there is (escapeWords). One that
// opened there before is the file's, written as it was (`own`), but where its block left the item or the quote it ended with.
function headDollars(pieces, textOf, { md, lead, following, own }) {
  const said = (piece) => (piece.k === "lb" ? "\n" : textOf(piece));
  let line = lead; // what its line has before the piece; null once that is more than `lead` and blanks
  for (let index = 0; index < pieces.length; index++) {
    const text = said(pieces[index]);
    if (line !== null && text === "$" && pieces[index].at !== undefined) {
      let rest = "";
      for (let at = index; at < pieces.length && !/[\r\n]/.test(rest); at++) rest += said(pieces[at]);
      if (opensFormula(line + /^[^\r\n]*/.exec(rest + following)[0]) & ~(own ? openedAt(md, pieces[index].at) : 0)) {
        for (let at = index; at < pieces.length && (textOf(pieces[at]) === "" || (pieces[at].at !== undefined && textOf(pieces[at]) === "$")); at++) if (pieces[at].at !== undefined) pieces[at].s = "\\$";
      }
    }
    if (/[\r\n]/.test(text)) line = "";
    const tail = /[^\r\n]*$/.exec(text)[0];
    if (line !== null) line = /[^ \t>]/.test(tail) ? null : line + tail;
  }
}

// The pieces as text: new words escaped where they stand, each format's marks checked against CommonMark's rules for
// where they open and close (else its HTML tags), line breaks as the mode writes them.
function assemble(pieces, { tier = 0, mode = "splice", cell = false, eol = "\n", prefix = "", before = "", after = "", following = after, lineStart = false, dollar = false, marked = false, html = false, obsidian = false, tagsAsWords = false, references = false, md = "", lead = "", own = false }) {
  const lineText = mode === "splice" ? eol + prefix : LB;
  // Formats as their HTML tags, when the attempt asks, and in a disclosure's title (writeWords): the new ones (the file's own marks are
  // checked where they stand); a colour of a vault's highlight has none.
  if (html || references) for (const piece of pieces) if (piece.k === "mark" && !piece.was && (html || !piece.pair.colour)) piece.pair.html = true;
  const textOf = (piece) => (piece.k === "lb" ? lineText : piece.k === "mark" ? (piece.pair.html ? TAGS[piece.type][piece.open ? 0 : 1] : piece.s) : piece.s);
  // Escape the new words, run by run.
  const out = [];
  for (let index = 0; index < pieces.length; index++) {
    const piece = pieces[index];
    if (piece.k !== "new") continue;
    let end = index;
    let text = "";
    while (end < pieces.length && pieces[end].k === "new") text += pieces[end++].s;
    const left = pieces.slice(0, index).map(textOf).join("");
    const startsLine = (left === "" && lineStart) || pieces[index - 1]?.k === "lb";
    const broken = pieces.findLastIndex((each, at) => at < index && each.k === "lb");
    const afterDollar = (left === "" && dollar) || ((broken >= 0 || lineStart) && pieces.slice(broken + 1, index).map(textOf).join("") === "$");
    const next = pieces.slice(end).map(textOf).join("");
    pieces[index] = { k: "raw", s: escapeWords(text, { tier, before: (before + left).slice(-2), after: (next + after).slice(0, 2), following: next + following, lineStart: startsLine, dollar: afterDollar, cell, obsidian, tagsAsWords, references }) };
    for (let drop = index + 1; drop < end; drop++) pieces[drop] = { k: "raw", s: "" };
  }
  // The formulas: with the marks they have in the file, else `$…$`, or `$$…$$` where what follows would leave `$…$` words (a digit: math-text.mjs
  // formulaSource). (`$$…$$` with nothing else on its line would be a block: never in a cell or a heading, whose words start no line.)
  pieces.forEach((piece, index) => {
    if (piece.formula === undefined) return;
    // What stands beside it: { text (the character right there, "" for none), ends (nothing but blanks to the line's end that way), edge (so too after a marker) }.
    const beside = (step, edge) => {
      let text = "";
      for (let at = index + step; at >= 0 && at < pieces.length; at += step) {
        text = step < 0 ? textOf(pieces[at]) + text : text + textOf(pieces[at]);
        if (step < 0 ? /[^ \t>]/.test(text) : /[^ \t]/.test(text)) break;
      }
      const whole = step < 0 ? edge + text : text + edge;
      const found = step < 0 ? /([^ \t>])[ \t>]*$/.exec(whole)?.[1] : /^[ \t]*([^ \t])/.exec(whole)?.[1];
      const bare = found === undefined || found === "\n" || found === "\r" || found === LB;
      return { text: whole, ends: bare && (found !== undefined || step > 0 || !marked), edge: bare };
    };
    const [left, right] = [beside(-1, lineStart ? "" : `x${before}`), beside(1, following)];
    // (One over two lines or more that comes to a line's head: `$$` opens a block there to other readers, as alone on its line.)
    const heads = left.edge && mode !== "single" && /[\r\n]/.test(piece.formula) && !(own && piece.at !== undefined && openedAt(md, piece.at));
    piece.s = formulaSource(piece.formula, right.text ? String.fromCodePoint(right.text.codePointAt(0)) : "", { marks: piece.marks ?? null, before: left.text.slice(-1), alone: !cell && ((left.ends && right.ends) || heads) });
  });
  if (mode !== "single" && !cell && !references) headDollars(pieces, textOf, { md, lead, following, own });
  // The marks: each run of them read as CommonMark reads a run of delimiters, from the characters around it; a vault's
  // highlights by Obsidian's rule, one after another, the text laid out again after each one changed (a pair now its tags is no
  // `=` beside the next).
  // (A line break of the lines mode reads as one: a line's end is whitespace to a delimiter run.)
  const layout = () => {
    let text = before;
    const at = [];
    for (const piece of pieces) {
      at.push(text.length);
      text += piece.k === "lb" ? "\n".padEnd(lineText.length, " ").slice(0, lineText.length) : textOf(piece);
    }
    return { text: text + after, at };
  };
  // Whether the highlight whose mark is pieces[index] stands on one line (outside a vault one over two is words).
  const oneLine = (index) => {
    const ends = pieces.flatMap((piece, place) => (piece.k === "mark" && piece.pair === pieces[index].pair ? [place] : []));
    return pieces.slice(ends[0], ends.at(-1)).every((piece) => piece.k !== "lb" && !/[\r\n]/.test(piece.s));
  };
  for (let round = 0; round < 8; round++) {
    let { text, at } = layout();
    let changed = false;
    pieces.forEach((piece, index) => {
      if (piece.k !== "mark" || piece.pair.html) return;
      if (piece.type === "mark" && !obsidian && !oneLine(index)) {
        piece.pair.html = changed = true;
        ({ text, at } = layout());
        return;
      }
      const ch = piece.s[0];
      let start = at[index];
      let end = start + piece.s.length;
      // A mark of the file's whose neighbours are the ones it had: it stood, and stands (a plain opening == now before a colour's
      // emoji aside, which the same character before it, the emoji's first half, does not tell).
      if (piece.was && text[start - 1] === (piece.was[0] || undefined) && text[end] === (piece.was[1] || undefined) && !(piece.type === "mark" && piece.open && piece.s === "==" && colourAt(text, end))) return;
      if (piece.type === "mark") {
        if (!highlightHolds(text, start, end, piece.open, nearby(pieces, index, -1), nearby(pieces, index, 1), obsidian)) {
          if (!(piece.pair.colour && keepColour(pieces, index, text, start, end))) piece.pair.html = true;
          changed = true;
          ({ text, at } = layout());
        }
        return;
      }
      while (start > 0 && text[start - 1] === ch) start--;
      while (end < text.length && text[end] === ch) end++;
      // A mark of the file's that held only by the rule the file is read with (CJK-friendly: `**粗体。**` before 接着 stays as
      // written) by that rule, a run of two or more; one that held by CommonMark's too (GitHub's bold: `**注意**` with ： typed at
      // its end, the review of md-syntax) and a new one by CommonMark's alone, so that GitHub reads it as the page does (else its
      // HTML tags). (micromark's own reads UTF-16 units, the amended rule whole code points.)
      const amended = piece.was && !piece.held && end - start >= 2;
      const can = amended ? delimiterCan(ch, pointBefore(text, start), pointAt(text, end), { cjk: true }) : delimiterCan(ch, text[start - 1], text[end]);
      if (piece.open ? !can.open : !can.close) {
        piece.pair.html = true;
        changed = true;
      }
    });
    if (!changed) break;
  }
  void out;
  return pieces.map(textOf).join("");
}

/** The source of each atom of the file's, by the hash its view gives it (data-md), from every text block of `view`. */
export function atomSources(view) {
  const found = new Map();
  for (const block of view.blocks) {
    for (const at of block.atomAt ?? []) {
      if (at.start < 0 || at.kind === "break" || at.kind === "soft" || at.kind === "html-break" || at.kind === "math" || at.kind === "cell-list" || at.kind === "cell-picture") continue;
      const text = view.md.slice(at.start, at.end);
      found.set(shortHash(text), text);
    }
  }
  return found;
}

/** The marks the document writes each format with, nearest `at` first: { strong, em, s } (** * ~~ where it writes none). */
export function markersNear(view, at) {
  const best = {};
  for (const block of view.blocks) {
    for (const element of block.elements ?? []) {
      if (element.html || !["strong", "em", "s"].includes(element.type)) continue;
      const distance = Math.abs(element.start - at);
      const mark = view.md.slice(element.open[0], element.open[1]);
      if (!best[element.type] || distance < best[element.type].distance) best[element.type] = { distance, mark };
    }
  }
  return { strong: best.strong?.mark ?? "**", em: best.em?.mark ?? "*", s: best.s?.mark ?? "~~" };
}
