// The conversion worker's job `rich` (src/transfer/worker.mjs; jobs.mjs richConverted runs it with a time of its own): a
// document, or what is selected on its page, as portable HTML and readable text for 复制为富文本 and Word (page.mjs,
// described.mjs). What it gives back is what the server finishes (the pictures made bytes: materialize.mjs):
//   { html, text, refs, title, icon }, and with `dialected` { formulas, skipped } too, its HTML the dialect's (dialect.mjs)
// refs[N] (the pictures to come, normalize.mjs) a picture's `file` too where it is one of the document's folder, by the
// rule of its place (src/core/resources.mjs fileReference: none outside its root), else null.
// What is selected comes from a page and is not trusted (src/server/folder-rich.mjs): each block the page describes held to what
// a paste holds it to (clipboard/own/blocks.mjs checkBlocks, 2000 blocks at most in all), a whole block's words ({ type: "words" },
// the top level alone) strings and its pictures addresses (one that is none left out, its words kept), a card's `chart` (where the
// page has it: { kind, index, hash }) of that shape; a block that is not read none, counted (`skipped`).

import { fileReference } from "../../core/resources.mjs";
import { openReport } from "../dom.mjs";
import { dialected as inDialect } from "./dialect.mjs";
import { richDescribed } from "./described.mjs";
import { richPage } from "./page.mjs";

// Characters of Chinese and Japanese, and their punctuation (normalize.mjs's own).
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\u3000-\u303f\uff00-\uffef]/u;
const last = (text) => [...text.slice(-2)].pop() ?? "";
const first = (text) => [...text.slice(0, 2)][0] ?? "";

/**
 * Markdown `text` with each soft line break between two characters of Chinese (or their punctuation) taken out, and the
 * next line's mark of its container (a quote's "> ", a list item's indent) with it, as the view of it (`shown`, the Markdown
 * page's: src/formats/markdown/index.mjs view) maps them: a view shows such a break as a space, which in Chinese is one too
 * many. A file whose breaks are lines of their own (`breaks`: an Obsidian vault's) is as it is.
 */
export function joinedBreaks(text, shown) {
  if (shown?.options?.dialect?.breaks) return text;
  const cuts = [];
  for (const block of shown?.blocks ?? []) {
    if (block.kind !== "text" || !Array.isArray(block.from)) continue;
    const words = shown.text.slice(block.at, block.end);
    for (let at = 0; at < words.length && at < block.from.length; at++) {
      const from = block.from[at];
      const to = block.to?.[at];
      if (words[at] !== " " || from < 0 || !(to > from) || !/^\r?\n/.test(text.slice(from, to))) continue;
      if (CJK.test(last(text.slice(0, from))) && CJK.test(first(text.slice(to)))) cuts.push([from, to]);
    }
  }
  let out = text;
  for (const [from, to] of cuts.sort((a, b) => b[0] - a[0])) out = out.slice(0, from) + out.slice(to);
  return out;
}

/**
 * The job: one of `source` (a Gallery document's HTML, or the view of a Markdown file as the page shows it), `markdown` ({ text,
 * options: the view's, src/formats/markdown/render.mjs renderView }: a Markdown file, read here, its Chinese soft breaks
 * joined), `described` ({ blocks } or { html }: what is selected, described.mjs). `place`: the document's (its files'),
 * `title` what its big title is called where it shows none, `dialect` "clipboard" or "word", `lang` a selection's page's;
 * `dialected`: its HTML the dialect's (dialect.mjs: { formulas } too), with `skipped` (the selected blocks not read) and `lang`.
 */
export async function richJob({ source = null, markdown = null, described = null, place = null, title = "", dialect = "clipboard", lang = "", dialected = false } = {}) {
  let result;
  let skipped = 0;
  if (described && typeof described === "object") {
    let blocks = described.blocks ?? null;
    if (Array.isArray(blocks)) ({ blocks, skipped } = await selectionChecked(blocks, lang));
    result = { ...(await richDescribed({ blocks, html: typeof described.html === "string" ? described.html : null, lang, dialect })), title: "", icon: "" };
  } else {
    let html = typeof source === "string" ? source : "";
    if (markdown && typeof markdown.text === "string") {
      const { view } = await import("../../formats/markdown/index.mjs");
      const options = markdown.options ?? {};
      html = view(joinedBreaks(markdown.text, view(markdown.text, options)), options).text;
    }
    const { document } = await openReport(html);
    result = await richPage(document, { dialect, title });
    lang ||= document.documentElement.getAttribute("lang") ?? "";
  }
  for (const ref of result.refs) {
    if (ref.kind !== "image") continue;
    let file = null;
    try {
      file = place ? fileReference(place, ref.src) : null;
    } catch {
      file = null;
    }
    ref.file = file ?? null;
  }
  if (!dialected) return result;
  const readable = dialect === "word" ? await wordReads() : undefined;
  const { html, formulas } = inDialect(result.html, result.refs, { dialect, lang, readable });
  return { ...result, html, formulas, skipped, lang };
}

// Whether Word reads a formula as one of its own (docx/math latexToMath: one it does not read throws), loaded where a Word
// document is made alone (never for the clipboard). A formula it does not read is a picture to come (dialect.mjs).
async function wordReads() {
  const { latexToMath } = await import("docx/math");
  return (tex) => {
    try {
      latexToMath(tex);
      return true;
    } catch {
      return false;
    }
  };
}

// The most blocks a selection is read with, and what a whole block's words may hold.
const SELECTED_MOST = 2000;
const WORDS_MOST = 20_000; // (a whole table of them, drawn as a block: never cut short of what a request holds)
const PICTURES_MOST = 200;
const ADDRESS_LENGTH = 4096; // (a data: address, the picture itself, as long as it is)
const BLANK = (lang) => `<!doctype html><html lang="${String(lang).replace(/[^A-Za-z0-9-]/g, "")}"><head><meta charset="utf-8"></head><body><main class="doc-page"></main></body></html>`;
const strings = (value) => Array.isArray(value) && value.length <= WORDS_MOST && value.every((each) => typeof each === "string");
const addresses = (value) => (Array.isArray(value) ? value.filter((each) => typeof each === "string" && (each.length <= ADDRESS_LENGTH || /^data:image\//i.test(each))).slice(0, PICTURES_MOST) : []);
// A card's chart as the page names it (src/transfer/picture.mjs markedBlock's: its unit kind, its place among them, its hash).
const chartShape = (chart) => Boolean(chart) && typeof chart === "object" && typeof chart.kind === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(chart.kind)
  && Number.isInteger(chart.index) && chart.index >= 0 && chart.index < 1e6 && (chart.hash === null || chart.hash === undefined || (typeof chart.hash === "string" && chart.hash.length <= 128));
// The copies a block holds (its own, a container's, a tab's), each `chart` kept only of its shape.
function chartsChecked(block) {
  if (!block || typeof block !== "object") return;
  if (block.type === "copy" && "chart" in block && !chartShape(block.chart)) delete block.chart;
  for (const key of ["blocks", "lists"]) if (Array.isArray(block[key])) block[key].forEach(chartsChecked);
  if (Array.isArray(block.tabs)) for (const tab of block.tabs) if (Array.isArray(tab?.blocks)) tab.blocks.forEach(chartsChecked);
  if (block.data) chartsChecked(block.data);
}

/** The blocks of a selection a page sent that are read (above): { blocks, skipped }. */
async function selectionChecked(blocks, lang) {
  const { document } = await openReport(BLANK(lang));
  const { checkBlocks } = await import("../../editor/page/clipboard/own/blocks.mjs");
  const kept = [];
  let skipped = 0;
  let count = 0;
  for (const block of blocks) {
    if (count >= SELECTED_MOST) {
      skipped += 1;
      continue;
    }
    if (block && typeof block === "object" && block.type === "words") {
      if (strings(block.words)) {
        kept.push({ type: "words", words: block.words, pictures: addresses(block.pictures) });
        count += 1;
      } else skipped += 1;
      continue;
    }
    const checked = (each) => {
      try {
        return Boolean(checkBlocks(each, { limit: SELECTED_MOST - count, doc: document }));
      } catch {
        return false;
      }
    };
    // The footnotes' area (no paste takes it: never pasted, it has no check of its own): each footnote's blocks checked as
    // the page's, the area made again of them alone.
    if (block && typeof block === "object" && block.type === "mdFootnotes") {
      const notes = Array.isArray(block.blocks) && block.blocks.length <= SELECTED_MOST ? block.blocks : null;
      if (notes && notes.every((note) => note?.type === "mdFootnote" && Array.isArray(note.blocks) && note.blocks.length > 0 && checked(note.blocks))) {
        count += 1;
        notes.forEach((note) => note.blocks.forEach(chartsChecked));
        kept.push({ type: "mdFootnotes", blocks: notes.map((note) => ({ type: "mdFootnote", blocks: note.blocks })) });
      } else skipped += 1;
      continue;
    }
    if (!checked([block])) {
      skipped += 1;
      continue;
    }
    count += 1;
    chartsChecked(block);
    kept.push(block);
  }
  return { blocks: kept, skipped };
}
