import { parseDocument } from "yaml";
import { frontLines } from "./front-matter.mjs";
import { frontMatterOf } from "./properties.mjs";
import { MARKDOWN_DEEPEST } from "./deep.mjs";
import { delimiterCan } from "./escape.mjs";
import { foldSource } from "./render.mjs";
import { colonBoxes, hashText } from "./parse.mjs";
import { CARD_LANGUAGE, languageId, visualLanguage } from "../../shared/code-languages.mjs";
import { unescapeText } from "../../shared/escape.mjs";
import { texLike } from "../../shared/inline-formula.mjs";
import { cardRegions, convertCard } from "../../shared/visual/cards.mjs";
import { visualReport } from "../../shared/visual/report.mjs";
import { isVisualSource, VISUAL_LIMITS } from "../../shared/visual/safe.mjs";

// gallery check of a Markdown file (docs/folders.md "The commands"): what a file holds that Gallery or GitHub reads otherwise than it was
// written to be read, found in the file and in its view (render.mjs), never by rules of its own: a block the view
// leaves read-only (div.doc-md-raw with no words the page edits: since stage P2e an HTML block that shows nothing or
// stands in a quote or a list; whatever the view of the day cannot
// make editable) and an atom it shows as its source or as a preview the reader cannot type in (an inline element of no
// format the view knows: <span title>, an unknown tag);
// a front matter the reading does not understand (front-matter.mjs, the yaml package's own message) or a --- at the
// file's start that opens none; a run of * or _ beside Chinese punctuation that the reading leaves as it is, and a format
// the CJK-friendly reading makes that CommonMark's rule alone does not (GitHub shows the stars, where put.mjs writes
// <strong>); a file of two kinds of line ending; a visual block (0.5.2: a ```gallery fence whose text is empty or starts with
// "<", drawn by the page: docs/render.md "A visual block's sanitizer") that holds what the page does not show or is past the
// page's bounds, by the same function the page draws with (src/shared/visual/report.mjs visualReport, never a rule of its
// own here), a ```gallery-card fence (an AI answer's card kept as it was written: a visual block too where the converter reads
// it, src/shared/visual/cards.mjs convertCard, as the page draws it) drawn without some of it or that the converter cannot read,
// and a card's tags written bare in the text (cardRegions: neither Gallery nor GitHub draws them); a formula block that closes nowhere. The
// links and pictures it names are listed (references) for the caller to look for on the disk (the CLI:
// src/cli/markdown-check.mjs): this module reads no other file. Pure.
// A finding: { level ("fail": the file is wrong; "fix": almost surely a mistake; "note": worth knowing), start, end
// (offsets of the text without its BOM, as the view's), message (Chinese: the CLI says these to the Agent) }.

/** The kinds of block of a class of their own (div.doc-md-raw: the view's data-md-kind) as a reader calls them. */
const RAW_NAMES = { html: "HTML 块", comment: "HTML 注释", footnoteDefinition: "脚注的定义", containerDirective: "指令块", leafDirective: "指令块", deep: "嵌套太深的块" };
const NAMES = { p: "文本", figure: "图片", ul: "列表", ol: "编号列表", li: "列表项", blockquote: "引用", hr: "分割线", details: "折叠块", section: "脚注区" };
const OWN_CLASSES = { "doc-code": "代码块", "doc-math-block": "公式块", "doc-table-wrap": "表格", "doc-panel": "高亮块", "doc-icon": "高亮块的图标", "doc-callout": "提示块" };
// The items of a text block that are no atom (render.mjs item()): line breaks and formulas.
// (A cell's list's tag and a cell's picture, render.mjs cellWords and cellPictureOf, are the cell's words: no atom.)
const NOT_ATOMS = new Set(["soft", "break", "html-break", "math", "cell-list", "cell-picture"]);

const UNIT = /<([a-z][a-z0-9]*)((?:\s[^<>]*?)?)\sdata-block-id="([a-z][a-z0-9]{7})"([^<>]*)>/g;
const ATOM = /<span class="doc-md-atom" data-md-kind="([^"]+)" data-md="([0-9a-f]{8})"( data-md-raw="")?/g;
const attribute = (attributes, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(attributes)?.[1] ?? null;

// A code block's text in the view held after its unit's tag (render.mjs code(): <pre><code> then the text, escaped, so that no
// </code> stands in it), or null.
function codeOf(held) {
  const open = held.indexOf("<pre><code>");
  if (open < 0) return null;
  const from = open + "<pre><code>".length;
  const close = held.indexOf("</code></pre>", from);
  return close < 0 ? null : unescapeText(held.slice(from, close));
}

/**
 * Each unit of a view (render.mjs's text) by its block id: { tag, classes, kind (the data-md-kind of a block of a class
 * of its own, div.doc-md-raw), raw (such a block), readOnly (such a block whose words the page cannot change: since stage
 * P2e an HTML block's words are edited where they show, span.doc-md-words, so only one with none of them: a closing tag
 * alone, one in a quote or a list, one past the sanitizer's bounds), shown ("source": its source as
 * it is, "preview": a safe preview, "limit": the grey line of a block past the bounds; such a block's), todo (a to-do list, or an item of one), language (a
 * code block's, as the kit names it: `languageId` of its data-language, "gallery" for a ```GALLERY too), visual (a ```gallery fence whose text is
 * empty or starts with "<", or a ```gallery-card one the converter reads, which the page draws: a 可视化块), drawn (what the page draws
 * of it, null for none), lost (what of a ```gallery-card one's card is not in that: phrases), unread (why the converter cannot read
 * one's text, or null), name (as a reader calls it:
 * 文本, 标题 2, 列表项, 引用, 提示块, 提示块（note）, in a vault Obsidian 标注（tip）, 脚注的定义, HTML 块, HTML 块（只读）, 可视化块…) }.
 */
export function unitTags(text) {
  const units = new Map();
  const matches = [...text.matchAll(UNIT)];
  const vault = /<main [^>]*data-md-page="obsidian"/.test(text);
  let todo = false;
  matches.forEach((match, index) => {
    const [whole, tag, before, id, after] = match;
    const attributes = `${before} ${after}`;
    const classes = (attribute(attributes, "class") ?? "").split(/\s+/).filter(Boolean);
    const raw = classes.includes("doc-md-raw");
    const kind = raw ? attribute(attributes, "data-md-kind") : null;
    // What the unit holds up to the next unit (a block of a class of its own holds none).
    const held = text.slice(match.index + whole.length, matches[index + 1]?.index ?? text.length);
    const readOnly = raw && !held.includes('class="doc-md-words"');
    if (tag === "ul" || tag === "ol") todo = tag === "ul" && classes.includes("doc-todo");
    const own = classes.map((name) => OWN_CLASSES[name]).find(Boolean);
    const alert = classes.includes("doc-callout") ? attribute(attributes, "data-callout") : null;
    const callout = attribute(attributes, "data-md-callout");
    // A code block of language gallery: a visual block when its text is empty or starts with "<" (what the kit draws,
    // src/shared/visual/safe.mjs isVisualSource), else the plain code block it stays (another tool's use of the word); one of
    // gallery-card, when the converter reads it.
    const language = classes.includes("doc-code") ? languageId(attribute(attributes, "data-language") ?? "") : null;
    const source = visualLanguage(language) ? codeOf(held) : null;
    const card = source !== null && language === CARD_LANGUAGE ? convertCard(source) : null;
    const drawn = card ? card.html ?? null : source !== null && isVisualSource(source) ? source : null;
    const visual = drawn !== null;
    const name = raw ? `${RAW_NAMES[kind] ?? kind}${readOnly ? "（只读）" : ""}`
      : /^h[1-6]$/.test(tag) ? `标题 ${tag[1]}`
        : visual ? "可视化块"
          : alert ? `提示块（${alert}）`
            : callout !== null ? `${vault ? "Obsidian 标注" : "提示块"}（${callout}）`
              : attribute(attributes, "data-md-footnote") !== null ? "脚注的定义"
                : own ?? (tag === "ul" && todo ? "待办列表" : tag === "li" && todo ? "待办项" : NAMES[tag] ?? tag);
    units.set(id, { tag, classes, kind, raw, readOnly, shown: raw ? (held.startsWith("<pre") ? "source" : held.startsWith('<div class="doc-md-limit"') ? "limit" : "preview") : null, todo: todo && (tag === "ul" || tag === "li"), language, visual, drawn, lost: card?.dropped ?? [], unread: card?.failed ?? null, name });
  });
  return units;
}

const isChinesePunctuation = (ch) => Boolean(ch) && ch.charCodeAt(0) > 0x7f && /\p{P}/u.test(ch);
const shortly = (text, most = 30) => {
  const plain = String(text).replace(/\s+/g, " ").trim();
  return [...plain].length > most ? `${[...plain].slice(0, most).join("")}…` : plain;
};
const FORMAT_OF = { "*": ["斜体", "<em>…</em>"], "**": ["粗体", "<strong>…</strong>"], "***": ["粗斜体", "<strong><em>…</em></strong>"], "__": ["粗体", "<strong>…</strong>"], "___": ["粗斜体", "<strong><em>…</em></strong>"] };

// The runs of * and _ a text node's source holds that CommonMark left as words (they made no format), beside Chinese
// punctuation: each { marker, start, end } (md offsets). A run escaped (\*) is no run; a lone _ (snake_case) is none.
function strandedRuns(md, node) {
  const start = node.position.start.offset;
  const source = md.slice(start, node.position.end.offset);
  const runs = [];
  for (let at = 0; at < source.length; at++) {
    const ch = source[at];
    if (ch === "\\") {
      at++;
      continue;
    }
    if (ch !== "*" && ch !== "_") continue;
    let end = at;
    while (source[end] === ch) end++;
    const marker = source.slice(at, end);
    const [before, after] = [md[start + at - 1], md[start + end]];
    if (FORMAT_OF[marker] && (isChinesePunctuation(before) || isChinesePunctuation(after))) runs.push({ marker, start: start + at, end: start + end });
    at = end - 1;
  }
  return runs;
}

// Every node of the tree the walk reaches, a text node's code and HTML left out (no Markdown in them).
function walk(node, visit) {
  visit(node);
  if (["code", "inlineCode", "html", "math", "inlineMath", "yaml", "toml"].includes(node.type)) return;
  for (const child of node.children ?? []) walk(child, visit);
}

// A line of a paragraph that opens a formula block and has no other `$`, closing nowhere (a formula else): [, what is before it, its mark, what is beside it].
const OPENED = /(?<=^|[\r\n])([ \t>]*)(\$\$|\\\[)[ \t]*([^$\r\n]*?)[ \t]*(?=[\r\n]|$)/g;

// A wikilink or an embed among a text node's words (render.mjs's WIKILINK), on one line.
const WIKILINK = /(!?)\[\[([^[\]\n]+?)\]\]/g;

// `](` to `)` among a text node's words, on one line: an address with a space in it that stands neither in <…> nor written %20 makes no link.
const SPACED = /\]\(([^()<>\r\n]*(?:\([^()<>\r\n]*\)[^()<>\r\n]*)*)\)/g;

/**
 * The links and pictures Markdown file `parsed` (parse.mjs parseMarkdown) names, for the caller to look for: [{ kind
 * ("link", "image", "definition" (a reference's address: a picture's too), "wikilink", "embed"), target (the address
 * as written, or what stands between [[ and ]]), start, end }]. `dialect.wikilinks`: Obsidian's [[…]] read too. `html`: each
 * piece of HTML too, a block's or one among a paragraph's words (`kind: "html"`, `target` ""): its attributes are the caller's to
 * read (a move writes the addresses an <img> or an <a> of it holds again: src/server/folder-relink.mjs referencesTo). `spaced`: what
 * was meant for a link and is none too, `[周会](会议/12-18 周会.md)`, the characters it is (`kind: "spaced"`, `start` to `end` its
 * address, a title left out): never written again, a move names the file that holds it.
 */
export function referencesOf(parsed, { dialect = {}, html = false, spaced = false } = {}) {
  const { md, tree } = parsed;
  const found = [];
  walk(tree, (node) => {
    if (!node.position) return;
    const [start, end] = [node.position.start.offset, node.position.end.offset];
    if (node.type === "link" || node.type === "image" || node.type === "definition") found.push({ kind: node.type, target: node.url ?? "", start, end });
    if (node.type === "html" && html) found.push({ kind: "html", target: "", start, end });
    if (node.type === "text" && spaced) {
      for (const match of md.slice(start, end).matchAll(SPACED)) {
        if (match[1].length > 2000) continue;
        const address = match[1].replace(/[ \t]+(?:"[^"]*"|'[^']*')[ \t]*$/, "");
        const words = address.trim();
        if (!/[ \t]/.test(words)) continue;
        const at = start + match.index + 2 + address.indexOf(words);
        found.push({ kind: "spaced", target: words, start: at, end: at + words.length });
      }
    }
    if (node.type === "text" && dialect.wikilinks) {
      const source = md.slice(start, end);
      for (const match of source.matchAll(WIKILINK)) {
        if (source[match.index - 1] === "\\" || !match[2].split("|")[0].trim()) continue; // ([[ ]]: words, render.mjs noTarget)
        found.push({ kind: match[1] ? "embed" : "wikilink", target: match[2], start: start + match.index, end: start + match.index + match[0].length });
      }
    }
  });
  return found;
}

// What a visual block's page leaves out, said to the Agent that wrote it (the phrases are visualReport's dropped, the page's own
// words for them), and why a block past the bounds is only its source.
const LIMITED_WHY = {
  big: `源码超过 ${VISUAL_LIMITS.bytes / 1024} KB，或者样式超过 ${VISUAL_LIMITS.styleBytes / 1024} KB、一个 style 属性超过 ${VISUAL_LIMITS.styleAttribute / 1024} KB`,
  deep: `嵌套超过 ${VISUAL_LIMITS.depth} 层`,
  costly: `元素超过 ${VISUAL_LIMITS.elements} 个，或者一个标签上的属性超过 ${VISUAL_LIMITS.attributes} 个、同时开着的 <b>、<i> 这类标签太多`,
};

/**
 * What Markdown file `parsed` holds that reads otherwise than it was written to (above): [{ level, start, end, message }],
 * in the order of the file. `view`: its view (render.mjs renderView(parsed, …)), which says what is read-only.
 */
export function markdownFindings(parsed, view) {
  const { md, tree } = parsed;
  const findings = [];
  const add = (level, start, end, message) => findings.push({ level, start, end, message });

  // The front matter: understood, or one that opens and never closes.
  const front = tree.children[0]?.type === "yaml" || tree.children[0]?.type === "toml" ? tree.children[0] : null;
  if (front) {
    const model = frontMatterOf(parsed.bom ? `﻿${md}` : md);
    if (model?.locked) {
      const source = md.slice(front.position.start.offset, front.position.end.offset);
      const fence = /^[^\r\n]*(?:\r\n|\n|\r)/.exec(source)?.[0] ?? "";
      const inner = frontLines(source).innerText();
      const error = front.type === "yaml" ? parseDocument(inner, { prettyErrors: false }).errors[0] ?? null : null;
      if (error) {
        const at = front.position.start.offset + fence.length + Math.max(0, Math.min(inner.length, error.pos?.[0] ?? 0));
        add("fail", at, at + 1, `front matter 的 YAML 读不懂（${shortly(String(error.message).split("\n")[0], 80)}）：GitHub 上会报错，Gallery 只能整块显示它，属性表不能改`);
      } else add("note", front.position.start.offset, front.position.end.offset, `front matter 不是一组「键: 值」${front.type === "toml" ? "（TOML 只认简单的 键 = 值）" : ""}：Gallery 只能整块显示它，属性表不能改`);
    }
  } else if (/^(?:---|\+\+\+)[ \t]*(?:\r\n|\n|\r)/.test(md) && !/^(?:---|\+\+\+)[ \t]*(?:\r\n|\n|\r)[ \t]*(?:\r\n|\n|\r|$)/.test(md)) {
    add("fail", 0, 3, "文件开头的 --- 没有配对的结束行（单独一行 ---），不算 front matter：它会显示成分割线和正文");
  }

  // What the view makes read-only: a block whose words the page cannot change (unitTags' readOnly: an HTML block that
  // shows nothing or stands in a quote or a list), and an atom shown
  // as its source or as a preview.
  const tags = unitTags(view.text);
  for (const unit of view.units ?? []) {
    const tag = tags.get(unit.id);
    if (!tag?.readOnly || tag.kind === "comment") continue; // (a vault's comment shown as its source: nothing to say, as of one amid words)
    // (A fold with one of its two tags: which is missing, so that whoever wrote it can put it in.)
    const half = tag.kind === "html" && unit.node && !unit.node.whole ? (foldSource(unit.node) ? "open" : /^[ \t]*<\/details\s*>[ \t]*$/i.test(unit.node.value) ? "close" : null) : null;
    if (half) {
      add("note", unit.start, unit.end, half === "open" ? "这个 <details> 没有配对的 </details>，Gallery 不当成折叠列表，显示成原文：在它的内容后面补一行 </details>" : "这个 </details> 前面没有配对的 <details>，Gallery 把它显示成原文：删掉它，或者补上 <details>");
      continue;
    }
    const name = tag.name.replace(/（只读）$/, "");
    const why = tag.kind === "deep" ? `超过 ${MARKDOWN_DEEPEST} 层，页面上只显示一行灰色的提示，原文不动`
      : tag.shown === "source" ? "画不出来，显示成原文" : tag.shown === "limit" ? "嵌套太深或太复杂，页面上只显示一行灰色的提示，原文不动" : tag.kind === "html" ? "在引用或列表里，只显示预览" : "只显示预览";
    add("note", unit.start, unit.end, `${name}在 Gallery 里改不了（${why}）：读者只能整块移动或删除`);
  }
  const atoms = [...view.text.matchAll(ATOM)].map(([, kind, hash, raw]) => ({ kind, hash, raw: Boolean(raw) }));
  let next = 0;
  for (const block of view.blocks ?? []) {
    for (const item of block.atomAt ?? []) {
      if (NOT_ATOMS.has(item.kind)) continue;
      const atom = atoms[next++];
      if (!atom || atom.kind !== item.kind || item.start < 0) continue;
      const source = md.slice(item.start, item.end);
      if (hashText(source).slice(0, 8) !== atom.hash) continue;
      if (atom.raw && atom.kind !== "comment") add("note", item.start, item.end, `「${shortly(source)}」在 Gallery 里画不出来，显示成原文：读者只能整个删除`);
      else if (!atom.raw && atom.kind === "html") add("note", item.start, item.end, `行内 HTML「${shortly(source)}」在 Gallery 里显示成预览：读者只能整个删除，改不了里面的字`);
    }
  }

  // The visual blocks (a ```gallery fence the kit draws), by the page's own sanitizer: what it leaves out (the Agent wrote it and
  // sees none of it gone), a block it draws not at all (past its bounds: the page shows the source and a grey line); and an AI
  // answer's card: a ```gallery-card fence whose card is drawn without some of it (a button's action, a field, an expression's
  // result), one the converter cannot read (the page shows its code), and the card's tags in the text itself (neither Gallery nor
  // GitHub draws them). A card is the reader's own paste more often than the Agent's writing: a note, never a fix.
  for (const unit of view.units ?? []) {
    const tag = tags.get(unit.id);
    if (tag?.visual) {
      const { dropped: cleaned, limited } = visualReport(tag.drawn);
      const dropped = [...new Set([...tag.lost, ...cleaned])];
      if (limited) add("fix", unit.start, unit.end, `可视化块太大（${LIMITED_WHY[limited]}），Gallery 只显示它的源码，不画出来：拆成几块，或者删掉多余的部分`);
      else if (dropped.length && tag.language === CARD_LANGUAGE) add("note", unit.start, unit.end, `这张卡片里有 Gallery 画不出来的东西：${dropped.join("、")}。其余的照样画成卡片：要画全，把围栏改成 \`\`\`gallery，里面写 HTML；是用户粘进来的就不用改`);
      else if (dropped.length) add("fix", unit.start, unit.end, `可视化块里有 Gallery 不显示的东西：${dropped.join("、")}。页面上画的时候会去掉它们：删掉，或者换成能显示的写法（HTML、CSS、SVG，不写脚本、事件属性、CSS 的 url()、position: fixed）`);
    } else if (tag?.unread) {
      add("note", unit.start, unit.end, `这一块里有 Gallery 认不出的写法（${tag.unread}），页面上显示成代码：要画成卡片，改成 \`\`\`gallery 围栏，里面写 HTML；是用户粘进来的就不用改`);
    }
  }
  if (md.includes("<card")) {
    for (const region of cardRegions(md)) {
      if (region.kind === "card") add("note", region.start, region.end, "这几行是 AI 回答里卡片的写法（<card>…</card>），Gallery 和 GitHub 都画不出来：要画出来，写成 ```gallery 围栏里的 HTML（一次写完整个围栏）；是用户粘进来的就不用改");
    }
  }

  // The containers between two lines of colons (`::: tip` … `:::`): one of no closing, a closing of none (once: colons alone at both
  // ends is a way of some), a name Gallery does not know (each name once), each of which shows as the words it is; one written by its
  // indentation (`!!! note`) of no body in under it; and, once in a file, that GitHub shows every one of them so.
  const { boxes, loose } = colonBoxes(md, { obsidian: Boolean(parsed.obsidian) });
  const unknown = new Map();
  const lone = [];
  for (const { at, kind, word } of loose) {
    const end = at + md.slice(at).search(/\r|\n|$/);
    const line = shortly(md.slice(at, end));
    const colons = /^:*/.exec(md.slice(at, end))[0];
    if (kind === "flat") add("fix", at, end, `「${line}」的正文要缩进 4 个空格，现在按字显示：把属于它的每一行往里缩进 4 个空格`);
    else if (kind === "unclosed") add("fix", at, end, `「${line}」没有配对的收尾，这一块按普通文字显示：在它结束的地方加单独一行 ${colons}，冒号和开头一样多`);
    else if (kind === "lone") lone.push({ at, end, colons });
    else if (kind === "deep") add("note", at, end, `「${line}」套得太深，按字显示`);
    else unknown.set(word, [...(unknown.get(word) ?? []), { at, end, colons }]);
  }
  if (lone.length) add("note", lone[0].at, lone[0].end, `这一行 ${lone[0].colons} 没有配对的开头，按字显示${lone.length > 1 ? `（这一篇有 ${lone.length} 处）` : ""}：删掉它，或者补上开头，要提示块写 > [!NOTE]`);
  for (const [word, places] of unknown) add("note", places[0].at, places[0].end, `Gallery 不认识 ${places[0].colons} ${shortly(word)}，按字显示${places.length > 1 ? `（这一篇有 ${places.length} 处）` : ""}：要提示块写 > [!NOTE]，要折叠写 <details>`);
  const marks = [":::", "!!!", "???"].filter((mark) => boxes.some(({ at }) => md.startsWith(mark, at)));
  if (boxes.length && !parsed.obsidian) add("note", boxes[0].at, boxes[0].end, `这一篇有 ${boxes.length} 处 ${marks.join("、")} 的写法（「${shortly(md.slice(boxes[0].at, boxes[0].end))}」），Gallery 画成提示块和折叠列表，GitHub 上是原字：要 GitHub 上也画出来，提示块写 > [!NOTE]，折叠写 <details>`);

  // A formula block opened and closed nowhere (`$$` alone on a line, or with TeX beside it; `\[` alone): the words it is. And, once in a file, that GitHub
  // shows `\(…\)` and `\[…\]` as words (Obsidian too).
  const formulas = [];
  walk(tree, (node) => {
    if ((node.type === "inlineMath" || node.type === "math") && node.position && /^\\[([]/.test(md.slice(node.position.start.offset, node.position.start.offset + 2))) formulas.push(node.position);
    if (node.type !== "paragraph" || !node.position) return;
    const { start, end } = { start: node.position.start.offset, end: node.position.end.offset };
    for (const found of /\$\$|\\\[/.test(md.slice(start, end)) ? md.slice(start, end).matchAll(OPENED) : []) {
      const [, lead, mark, rest] = found;
      if (rest && (mark !== "$$" || !texLike(rest))) continue;
      const at = start + found.index + lead.length;
      const close = mark === "$$" ? "$$" : "\\]";
      add("fix", at, at + mark.length + (rest ? md.slice(at + mark.length, end).indexOf(rest) + rest.length : 0), `这个 ${mark} 没有收尾，按字显示：在公式结束的地方补上单独一行 ${close}`);
      break; // (what comes after it may close none either: once a paragraph)
    }
  });
  if (formulas.length) add("note", formulas[0].start.offset, formulas[0].end.offset, `这一篇有 ${formulas.length} 处 \\(…\\) 或 \\[…\\] 的公式（「${shortly(md.slice(formulas[0].start.offset, formulas[0].end.offset), 30)}」），Gallery 画成公式，${parsed.obsidian ? "Obsidian 和 " : ""}GitHub 上是原字：要那边也画出来，行内写 $…$，整块写单独成行的 $$`);

  // * and _ beside Chinese punctuation that made no format: a pair of them in one text node almost surely meant one.
  walk(tree, (node) => {
    if (node.type !== "text" || !node.position) return;
    const runs = strandedRuns(md, node);
    const done = new Set();
    for (const run of runs) {
      if (done.has(run)) continue;
      const [format, tag] = FORMAT_OF[run.marker];
      // The next run of the same marker closes what this one opened: the two said once, with the words between them.
      const close = runs.find((other) => other !== run && !done.has(other) && other.start > run.start && other.marker === run.marker);
      if (close) {
        done.add(run).add(close);
        add("fix", run.start, close.end, `「${shortly(md.slice(run.start, close.end), 30)}」的 ${run.marker} 挨着中文标点，成不了${format}（GitHub 上也不是${format}，显示成 ${run.marker}）：要${format}就写成 ${tag}`);
        continue;
      }
      const lineStart = md.lastIndexOf("\n", run.start - 1) + 1;
      const around = md.slice(Math.max(lineStart, run.start - 12), Math.min(md.length, run.end + 12)).split(/\r|\n/)[0];
      add("note", run.start, run.end, `「${shortly(around, 30)}」里的 ${run.marker} 挨着中文标点，成不了${format}（GitHub 上也不是）：要${format}就写 ${tag}`);
    }
  });
  // A format the CJK-friendly reading makes (cjk-emphasis.mjs: `我说**“好”**了`) that CommonMark's rule alone does not: bold
  // here, its stars on GitHub. A note: the file reads as meant in Gallery (and where the amendment is read).
  walk(tree, (node) => {
    if ((node.type !== "strong" && node.type !== "emphasis") || !node.position) return;
    const [start, end] = [node.position.start.offset, node.position.end.offset];
    const marker = md.slice(start, start + (node.type === "strong" ? 2 : 1));
    if (!/^(?:\*+|_+)$/.test(marker) || md.slice(end - marker.length, end) !== marker) return;
    const ch = marker[0];
    let [from, to] = [start, start + marker.length];
    while (md[from - 1] === ch) from--;
    while (md[to] === ch) to++;
    let [closeFrom, closeTo] = [end - marker.length, end];
    while (md[closeFrom - 1] === ch) closeFrom--;
    while (md[closeTo] === ch) closeTo++;
    if (delimiterCan(ch, md[from - 1], md[to]).open && delimiterCan(ch, md[closeFrom - 1], md[closeTo]).close) return;
    const [format, tag] = FORMAT_OF[marker] ?? FORMAT_OF["*"]; // (a lone _ italic as a lone *)
    add("note", start, end, `「${shortly(md.slice(start, end), 30)}」在 Gallery 里是${format}，GitHub 上不是（${marker} 挨着中文标点，GitHub 显示成 ${marker}）：要 GitHub 上也是${format}就写成 ${tag}`);
  });

  // Two kinds of line ending in one file: each line of the fewer kind.
  const kinds = { "\r\n": [], "\n": [], "\r": [] };
  let line = 1;
  for (const match of md.matchAll(/\r\n|\n|\r/g)) {
    kinds[match[0]].push({ line, at: match.index });
    line++;
  }
  const used = Object.entries(kinds).filter(([, each]) => each.length);
  if (used.length > 1) {
    const [main] = used.sort((a, b) => b[1].length - a[1].length);
    const named = { "\r\n": "CRLF", "\n": "LF", "\r": "CR" };
    const others = used.slice(1).flatMap(([, each]) => each).sort((a, b) => a.at - b.at);
    const lines = others.map((each) => each.line);
    add("fix", others[0].at, others[0].at + 1, `文件里混着两种行尾：${used.map(([ending, each]) => `${named[ending]} ${each.length} 行`).join("，")}；第 ${lines.slice(0, 12).join("、")}${lines.length > 12 ? ` 等 ${lines.length}` : ""} 行的行尾和别的行不一样，改成 ${named[main[0]]}`);
  }
  return findings.sort((a, b) => a.start - b.start || a.end - b.end);
}
