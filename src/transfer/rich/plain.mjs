// 复制为富文本's text/plain: portable HTML (normalize.mjs's tree) as words one reads where no format is, a chat's box (no
// Markdown: 复制页面内容 has that). Each block a paragraph of its own, an empty line between them:
//   headings, paragraphs   their words, a line break a new line
//   lists                  each item a line, "• " or "1. " (from its list's start) before it, a to-do's "☑ " or "☐ ",
//                          two spaces in for each list it is in; what an item holds besides on the lines under it
//   quotes                 each line "> "
//   tables                 each row a line, its cells a tab apart (a spreadsheet reads them so), a merged cell's other
//                          slots empty; the properties' table "key：value" lines
//   code                   as it is
//   formulas               their TeX
//   divider                ———
//   links                  "words（address）", the address alone where the words are it (mailto: none)
//   pictures               [图片：its words] (alt, else its file's name); a chart's or a drawing's [图表：title] and what
//                          stands for it (its data's table, its words) under it
//   footnotes              a reference [N]; the footnotes' area each "[N] words" at the end
// English pages say Image and Chart.

import { REF } from "./normalize.mjs";

const HEADINGS = /^h[1-6]$/;
const LISTS = new Set(["ul", "ol"]);
const BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "div", "section", "blockquote", "ul", "ol", "pre", "table", "hr"]);

/** Portable HTML `root` (normalize.mjs normalized()'s) as plain text; `refs` its pictures to come; `lang` the page's language. */
export function plainOf(root, { refs = [], lang = "" } = {}) {
  const english = /^en(?:-|$)/i.test(lang);
  const said = (kind, words) => (english ? `[${kind === "chart" ? "Chart" : "Image"}: ${words}]` : `[${kind === "chart" ? "图表" : "图片"}：${words}]`);
  const colon = english ? ": " : "：";
  const addressed = (words, address) => (english ? `${words} (${address})` : `${words}（${address}）`);

  // A picture: what it says, and a chart's stand-in under it.
  const picture = (img) => {
    const [, kind, at] = REF.exec(img.getAttribute("src") ?? "") ?? [];
    const ref = refs[Number(at)];
    if (kind === "chart") return [said("chart", ref?.title || img.getAttribute("alt") || ""), ...(ref?.text ? [ref.text] : [])].join("\n");
    return said("image", img.getAttribute("alt") || ref?.alt || ref?.name || "");
  };
  // Inline nodes' words.
  const inline = (node) => [...node.childNodes].map((child) => {
    if (child.nodeType === 3) return child.data.replace(/\u00a0/g, " ");
    if (child.nodeType !== 1) return "";
    const tag = child.localName;
    if (tag === "br") return "\n";
    if (tag === "img") return picture(child);
    if (child.hasAttribute("data-latex")) return child.getAttribute("data-latex");
    if (tag === "sup" && child.querySelector('a[href^="#fn-"]')) return `[${child.textContent.trim()}]`;
    if (tag === "a") {
      const words = inline(child);
      const href = child.getAttribute("href") ?? "";
      if (href.startsWith("#")) return words;
      const address = href.replace(/^mailto:/i, "");
      return words.trim() === address || words.trim() === href || !words.trim() ? address : addressed(words, address);
    }
    if (BLOCKS.has(tag) || tag === "li") return `\n${blocks(child).join("\n")}\n`;
    return inline(child);
  }).join("");
  const words = (node) => inline(node).replace(/[ \t]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();

  // A list's lines, `depth` lists in.
  const list = (element, depth) => {
    const ordered = element.localName === "ol";
    let number = ordered ? Number(element.getAttribute("start") ?? 1) : 0;
    if (!Number.isFinite(number)) number = 1;
    const indent = "  ".repeat(depth);
    const out = [];
    for (const item of element.children) {
      if (item.localName !== "li") continue;
      const task = item.getAttribute("data-task");
      const box = task === "done" ? "☑ " : task === "open" ? "☐ " : "";
      const marker = ordered ? `${number++}. ${box}` : box || "• ";
      const own = partsOf(item);
      const [first = "", ...more] = own.line.split("\n");
      out.push(`${indent}${marker}${first}`, ...more.map((line) => `${indent}  ${line}`));
      for (const child of own.held) {
        if (LISTS.has(child.localName)) out.push(...list(child, depth + 1));
        else for (const part of blocks(child, true)) out.push(...part.split("\n").map((line) => (line ? `${indent}  ${line}` : line)));
      }
    }
    return out;
  };
  // An item's words before its first block, and its blocks.
  const partsOf = (item) => {
    const lead = [];
    const held = [];
    for (const child of item.childNodes) {
      if (child.nodeType === 1 && (BLOCKS.has(child.localName))) held.push(child);
      else if (held.length === 0) lead.push(child);
      else held.push(child);
    }
    const holder = item.ownerDocument.createElement("span");
    for (const node of lead) holder.append(node.cloneNode(true));
    // A paragraph first in an item (a node of a flowchart writes its title so) is its line.
    if (!words(holder) && held[0]?.nodeType === 1 && (held[0].localName === "p" || HEADINGS.test(held[0].localName))) {
      return { line: words(held[0]), held: held.slice(1).filter((node) => node.nodeType === 1) };
    }
    return { line: words(holder), held: held.filter((node) => node.nodeType === 1) };
  };
  // A table's rows, each a line of its cells a tab apart, a merged cell's other slots empty.
  const table = (element) => {
    const rows = [...element.querySelectorAll(":scope > thead > tr, :scope > tbody > tr, :scope > tr")];
    const grid = [];
    rows.forEach((row, r) => {
      grid[r] ??= [];
      let c = 0;
      for (const cell of row.children) {
        while (grid[r][c] !== undefined) c++;
        const across = Number(cell.getAttribute("colspan") ?? 1) || 1;
        const down = Number(cell.getAttribute("rowspan") ?? 1) || 1;
        const said = blocks(cell, true).join(" ").replace(/\s*\n\s*/g, " ").replace(/\t/g, " ").trim();
        for (let dr = 0; dr < down; dr++) {
          grid[r + dr] ??= [];
          for (let dc = 0; dc < across; dc++) grid[r + dr][c + dc] = dr === 0 && dc === 0 ? said : "";
        }
        c += across;
      }
    });
    if (element.hasAttribute("data-rich-props")) return grid.map((cells) => `${cells[0] ?? ""}${colon}${cells.slice(1).join(" ")}`).join("\n");
    return grid.map((cells) => Array.from(cells, (cell) => cell ?? "").join("\t")).join("\n");
  };
  // A box's blocks, each a paragraph's text; `loose` words straight in it a paragraph of their own.
  function blocks(box, loose = true) {
    const out = [];
    let run = [];
    const end = () => {
      if (run.length === 0) return;
      const holder = box.ownerDocument.createElement("span");
      for (const node of run) holder.append(node.cloneNode(true));
      const said = words(holder);
      if (said) out.push(said);
      run = [];
    };
    for (const child of box.childNodes) {
      if (child.nodeType !== 1 || !(BLOCKS.has(child.localName) || child.localName === "li")) {
        if (loose) run.push(child);
        continue;
      }
      end();
      const tag = child.localName;
      if (HEADINGS.test(tag) || tag === "p") {
        const said = words(child);
        if (said) out.push(said);
      } else if (tag === "pre") out.push(child.textContent.replace(/\n$/, ""));
      else if (tag === "hr") out.push("———");
      else if (tag === "table") out.push(table(child));
      else if (LISTS.has(tag)) out.push(list(child, 0).join("\n"));
      else if (tag === "li") out.push(...blocks(child));
      else if (tag === "blockquote") {
        const inner = blocks(child).join("\n\n");
        if (inner) out.push(inner.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n"));
      } else if (tag === "section" && child.querySelector(":scope > ol")) {
        const items = [...child.querySelectorAll(":scope > ol > li")].map((item, index) => `[${index + 1}] ${blocks(item).join(" ").replace(/\s*\n\s*/g, " ")}`);
        if (items.length) out.push(items.join("\n"));
      } else if (child.hasAttribute("data-latex")) out.push(child.getAttribute("data-latex"));
      else out.push(...blocks(child));
    }
    end();
    return out.filter((each) => each.trim() !== "" || each === "");
  }
  return blocks(root).filter(Boolean).join("\n\n");
}
