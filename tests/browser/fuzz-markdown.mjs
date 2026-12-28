import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { hashOf } from "../../src/editor/source.mjs";
import { view } from "../../src/formats/markdown/index.mjs";
import { unopenedCode } from "./fuzz-codes.mjs";

// `npm run test:fuzz -- <seed> <count> <steps> --markdown` (stage P3a of the local folders;
// docs/testing.md "Editing at random"): a local folder's Markdown note made at random (headings, paragraphs, lists, a
// to-do list, a quote, a code block (now and then of a title in its fence: 0.5.2), a highlight block, its first words on its marker line now and then: md-highlight), its page edited at random (words typed, each the reader's own: r1x, r2x…; Enter,
// Backspace, the caret moved to another block, undo and redo, Ctrl+S or a pause), and between the steps writes outside
// (as an Agent, Obsidian or git writes the whole file): a few lines given words of their own (e1y, e2y…), a block taken
// out, two blocks swapped, the whole written again changed in one line, an old copy of the file from a few steps before
// written over it, the file emptied and written whole a moment later (stage P3b: a writer that truncates first). Halfway and
// after the last step, by a generator of its own (the steps are a seed's as they were), one step more on a code block no press
// has opened (0.5.4, fuzz-codes.mjs): something done around it, saved, then a word typed in its code. What must hold:
//   - the file always reads as Markdown (its view made), its units' shadow ids never twice (the page served, the table);
//   - every word of the reader's an old copy took out of the file is held on a card or back in the file, once the page
//     has heard the write (its revert check: 恢复我的 / 用文件里的);
//   - a card saying a block of the reader's was deleted outside (missing), as it is first seen: the file holds none of
//     the reader's words on it (seed 5: a commit meeting a write the page had not heard, refused as missing while the file
//     still held the item, which the reader's next commit then took out);
//   - while only the reader writes, every unit of the file the reader did not touch (nor a unit holding one touched, in
//     the version before, in the one after or on the page as the step was taken) keeps its bytes (an item's marker and
//     its lines' prefixes aside: a list's numbers follow its items), found by its shadow id in the table Gallery keeps;
//   - at the end, every word of the reader's the page shows is in the file or on a card; and with nothing held, the
//     page reads as the page opened anew on the file (the view of the file). But words a write outside deleted with a block
//     the page was served (none it made; one an earlier load made, served to it loaded again, is one) while the page holds
//     cards are the writer's choice (as fuzz.mjs and fuzz-gallery-html.mjs have it), shown on until every card is answered
//     (md-fuzz-10: seeds 10 and 6 of --obsidian); of those, every card answered with the file's, the page
//     saved, no card left, those words off it, and the page as the file's view;
//   - a file emptied is never taken while it is (held half written: editor/formats.mjs markdownSigns): the page shows
//     its words all the while, until the file is written whole again.
// An old copy that is the page's own write of less than 5 s before was the page's to learn of only on its next commit
// until stage P3b (autosave.mjs OWN_FOR): the server now says the text is no write of its own ("report <version> other"),
// and its card comes at once like any other's. A failing seed prints the operations it ran and the file; run it again
// alone to look into it (FUZZ_TRACE=1: the commits and revert checks around an old copy whose words no card holds, and
// around a unit no step touched that changed: what the check read of both versions, the ids touched, the page's blocks;
// and before a card saying a block was deleted outside while the file holds its words: the page's blocks, the commits).
// `--source` (B3, { source: true }): of the writes outside, about two in five are the reader's own in the note's source view
// instead (one more draw of the seed, so that the steps are otherwise those of the seed without it): the page saved, left for
// ?view=source, words of the reader's (s1z, s2z…) typed at the end of a line there, written; what must hold: the source view may
// write (its gate edit) where the page left nothing unsaved, its words in the file once, as typed, every unit of the file the
// line is in no part of keeping its shadow id and bytes, and the document page opened again showing them.
// `--notes` (md-notes-cross, V18 of the Markdown notes: { notes: true }): about one step in five is one of 批注 instead (one more draw
// of the seed before each step, so that the session is another than the seed's without it): words of a block selected (now and then
// into the next block too) or the caret's block, Ctrl+Alt+M, words of the note's own (n1n, n2n…) typed in its card, Enter; or, as the
// workbench's list and gallery notes ask the server, one reworded, said done, resolved, sent back or opened again, removed (and now
// and then put back at once, as 撤销 does), or all removed and put back; and, among the writes outside, two more kinds: a block
// written twice (its words in two places alike; now and then taken out where it was too: ambiguous) and a note's words written
// apart (lost). Half the time the page is saved first; a step that finds it saved holds the .md's bytes and time to what they were
// (only annotating writes nothing). What must hold besides:
//   - no note is lost: every one made (its words found in a note the server keeps within 10 s of its card's Enter) is kept to the
//     end but for those removed (each step's list of them, and the end's);
//   - the .md never holds a note's words, a block id or a comment of Gallery's;
//   - at the end, the notes checked against the file as it is (settled): each found one on its words, in the blocks it names on a
//     page opened anew (their text, white space aside, holding its quote), and on the lines it says where they are exact and of
//     this version (those lines, their marks aside, holding its words); the others lost or ambiguous; and that page saying of each
//     what the server says (found, lost, ambiguous). One the server calls found whose blocks that page does not have is a new one
//     waiting for them (the server's `waiting`: not judged until the file holds its blocks, for ten minutes) only when the reader's
//     page, left held or unsaved, has every one of them; that page lists it lost, which is not counted against it.
// `--obsidian` (S5 of the Obsidian alignment, ob-marks: { obsidian: true }): the folder an Obsidian vault (its .obsidian/app.json, the
// dialect worked out of it: wikilinks, a line break a break, callouts, ==highlights==), and the note's words mixed with what its dialect
// reads (one more draw of the seed for each block's words, so that the session is another than the seed's without it): a highlight
// (==苹果==, now and then of a colour, ==🔴梨子==, or one of a whole word run ===西瓜===), a single ~ (~香蕉~: words in a vault) and a
// pair of them (~~橙子~~), a wikilink ([[柠檬]], [[桃子|桃]]), and among the blocks a callout (> [!note] …, > [!tip]- …). What must
// hold is what holds without it, the view of the file, the page and the checks the vault's (fuzz.mjs --markdown --obsidian).
// `--tags` with it (S6, ob-tags: { tags: true }): its words a #tag now and then too (#苹果, #苹果/子: the first word of a block's words
// one, a later one right after a Chinese character words, as Obsidian reads both), and a third of the reader's words typed as one
// (` #r3x`: a tag, written as typed). Another session than the seed's with --obsidian alone (its words' choices one more).
// `--folds` (0.5.5: { folds: true }): two to four folds more among the note's blocks in the spellings others write them in (FOLD_FORMS: on one
// line, tight, in by four columns, tags and Markdown in the title, one right after another, in a list item, never closed), by a generator
// of its own: the seed's other blocks as they were, the session another (its caret goes among more blocks).
// `--dialects` (0.5.5: { dialects: true }): two to four blocks more in the spellings other programs and Agents have of what Gallery has a
// block for (DIALECT_FORMS: callouts with a title, folded or not, of any type, nested, in a list item, in a fold; containers between two lines of colons, and those written by their indentation; formulas in every spelling;
// ==…== of an ordinary folder; a fence with {1,3}, [a.js] or :line-numbers; Notion's <aside>), so too by a generator of its own; a callout's type, title and
// fold, a code block's title and a highlight block's icon are part of what the page and the file's view are compared in (shape). With `--obsidian` a vault's.

const generator = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const NAME = "note.md";
// The pictures of a note's figures (assets/p.svg, the cropped assets/c.svg): a grey box.
const FIGURE_FILE = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160"><rect width="320" height="160" fill="#c8ccd2"/></svg>';
// A picture beside the note (a table's cell names it: noteOf), one pixel.
const PICTURE = "fuzz.png";
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
// A file block's file and an embed's (052-md-links: noteOf's cards).
const CARD_FILES = { "f.pdf": "%PDF-1.4\n%%EOF\n", "e.html": "<!doctype html>\n<p>嵌入</p>\n" };
const FILLER = ["苹果", "梨子", "葡萄", "西瓜", "香蕉", "橙子", "柠檬", "桃子"];

// A word of the note's as a vault's dialect writes it now and then (--obsidian): highlighted (a colour's, a run of three), a ~ of one or two
// around it, a wikilink to it.
const VAULT_WORDS = [
  (word) => `==${word}==`, (word) => `==${word}==`, (word) => `==🔴${word}==`, (word) => `==🟢${word}==`, (word) => `===${word}===`,
  (word) => `~${word}~`, (word) => `~~${word}~~`, (word) => `[[${word}]]`, (word) => `[[${word}|${word.slice(0, 1)}]]`,
];
const TAG_WORDS = [...VAULT_WORDS, (word) => `#${word}`, (word) => `#${word}/子`];
// A word of the note's underlined or colored (052-md-marks): <u>, <ins>, a text color and a background of Gallery's nine (their light
// values: red, blue, gray), both, a yellow background <mark>.
const MARK_WORDS = [
  (word) => `<u>${word}</u>`, (word) => `<ins>${word}</ins>`, (word) => `<span style="color: #cf5148">${word}</span>`,
  (word) => `<span style="background-color: #cde5fb">${word}</span>`, (word) => `<span style="color: #716e69"><span style="background-color: #fed7d1">${word}</span></span>`,
  (word) => `<mark>${word}</mark>`,
];

// The spellings of a fold `--folds` draws from: `title` its title, `word()` a paragraph's words, each call others.
const FOLD_FORMS = [
  (title, word) => `<details><summary><b>${title}</b></summary>${word()}</details>`,
  (title, word) => `<details open>\n<summary><strong>${title}</strong></summary>\n${word()}\n\n${word()}\n</details>`,
  (title, word) => `<details open class="note">\n<summary>\n  **${title}** 与 \`代码\`\n</summary>\n- ${word()}\n- [ ] ${word()}\n</details>`,
  (title, word) => `<details open>\n    <summary>${title}</summary>\n\n    ${word()}\n\n    <details open>\n        <summary><em>${title}里</em></summary>\n        ${word()}\n    </details>\n</details>`,
  (title, word) => `<details open>\n<summary>${title}</summary>\n| 甲 | 乙 |\n| --- | --- |\n| ${word()} | ${word()} |\n</details>\n<details>\n<summary>${title}后</summary>\n${word()}\n</details>`,
  (title, word) => `- ${word()}\n  <details open><summary>*${title}*</summary>\n  ${word()}\n  </details>\n- ${word()}`,
  (title, word) => `> ${word()}\n> <details open><summary>${title}</summary>\n> ${word()}\n> </details>`,
  (title, word) => `<details open><summary><code>${title}</code></summary>\n${word()}\n\`\`\`html\n</details>\n\`\`\`\n</details>`,
  (title, word) => `<details open>\n\n<summary><h3>${title}</h3></summary>\n\n${word()}</details>`,
  (title) => `<details>\n<summary>${title}没写完</summary>`,
];

// What `--dialects` draws from, each called as a fold's form is.
const DIALECT_FORMS = [
  // Callouts (docs/folders.md "The page" *Callouts*).
  (title, word) => `> [!warning] ${title}\n> ${word()}`,
  (title, word) => `> [!info]- ${title}\n> ${word()}\n>\n> ${word()}`,
  (title, word) => `> [!NOTE]+ **${title}** 与 \`代码\`\n> - ${word()}\n> - [ ] ${word()}`,
  (title, word) => `> [!faq]\n> ${word()}\n\n> [!NOTE]\n> ${word()}`,
  (title, word) => `> [!注意] ${title}\n${word()}`,
  (title) => `> [!important] ${title}`,
  (title, word) => `> [!TIP] \n> ${word()}`,
  (title, word) => `- ${word()}\n\n  > [!tip] ${title}\n  > ${word()}\n- ${word()}`,
  (title, word) => `> ${word()}\n>\n> > [!warning]- ${title}\n> > ${word()}`,
  (title, word) => `> [!question]+ ${title}\n> ${word()}\n>\n> > [!quote] ${title}里\n> > ${word()}\n>\n> ${word()}`,
  (title, word) => `<details open>\n<summary>${title}</summary>\n\n> [!bug|wide]- ${title}里\n> ${word()}\n\n</details>`,
  // Containers between two lines of colons (*A container's spellings*), one of a name Gallery does not know and one never closed too.
  (title, word) => `::: tip ${title}\n${word()}\n:::`,
  (title, word) => `:::note[**${title}**]{.wide}\n\n${word()}\n\n- ${word()}\n\n:::`,
  (title, word) => `::: info\n${word()}\n\n${word()}\n:::\n${word()}`,
  (title, word) => `:::caution\n- ${word()}\n- [ ] ${word()}\n:::`,
  (title, word) => `::: details ${title} {open}\n${word()}\n::: danger ${title}里\n${word()}\n:::\n:::`,
  (title, word) => `:::: spoiler ${title}\n| 甲 | 乙 |\n| - | - |\n| ${word()} | 二 |\n::::`,
  (title, word) => `- ${word()}\n  ::: warning ${title}\n  ${word()}\n  :::\n- ${word()}`,
  (title, word) => `> ${word()}\n>\n> ::: important ${title}\n> ${word()}\n> :::`,
  (title, word) => `<details open>\n<summary>${title}</summary>\n::: tip\n${word()}\n:::\n</details>`,
  (title, word) => `::: code-group\n\n${word()}\n\n:::`,
  (title, word) => `::: tip ${title}没有收尾\n\n${word()}`,
  // Those written by their indentation (`!!! note "标题"`): in by spaces, by a tab, with code, a list and each other in them, words right under one, in an
  // item, a quote and between two lines of colons, and one of no body.
  (title, word) => `!!! tip "${title}"\n    ${word()}\n\n    - ${word()}\n    - [ ] ${word()}\n${word()}`,
  (title, word) => `???+ warning "**${title}** 与 \`代码\`"\n\n    ${word()}\n\n    ???+ note\n        ${word()}\n    ${word()}`,
  (title, word) => `!!! info inline end\n\t${word()}\n\n\t\`\`\`js\n\t${title}\n\t\`\`\``,
  (title, word) => `- ${word()}\n\n    !!! faq "${title}"\n        ${word()}\n\n- ${word()}`,
  (title, word) => `> !!! note "${title}"\n>     ${word()}\n>\n>     > ${word()}`,
  (title, word) => `::: tip ${title}\n??? bug "${title}里"\n    ${word()}\n:::`,
  (title, word) => `!!! note "${title}没有正文"\n${word()}`,
  // Formulas (*A formula block's spellings*, *Inline formulas*), one that closes nowhere and words in escaped marks too.
  (title, word) => `${word()}\n$$x^2 + y$$\n${word()}`,
  (title, word) => `$$ E = mc^2\n$$\n\n${word()}`,
  (title, word) => `\\[\n\\frac{1}{2}\n\\]\n\n${word()}`,
  (title, word) => `\`\`\`math\nx_1 = 2\n\`\`\`\n\n${word()}`,
  (title, word) => `$$\nx^2\n\n${word()}`,
  (title, word) => `${word()}其中 \\(x^2\\) 与 $\`y_1\`$ 和 $z$，\\(见下\\) ${word()}`,
  (title, word) => `- ${word()} \\(a_1\\)\n  $$b^2$$\n- **\\(c^2\\)** ${word()}`,
  (title, word) => `> \\[ a = b \\]\n> ${word()}`,
  // ==…== (docs/folders.md "Highlights outside a vault"): highlights, and what is none.
  (title, word) => `${word()}==${title}==，==**粗** 和 \`码\`== ${word()}`,
  (title, word) => `- ${word()} ==${title}==\n- if (a == b && c == d) 和 a==b==c ${word()}`,
  (title) => `| 甲 | 乙 |\n| --- | --- |\n| ==${title}== | \\==不亮== |`,
  // Beside a fence's language (docs/folders.md "A fence's other words").
  (title, word) => `\`\`\`js{1,3} [${title}.js]\nconst a = "${word()}";\n\`\`\``,
  (title, word) => `~~~ts:line-numbers {2} title=${title.split(" ")[0]}.ts\nlet b = "${word()}";\n~~~`,
  (title, word) => `- ${word()}\n  \`\`\`sh [${title}]\n  ${word()}\n  \`\`\``,
  // Notion's <aside> (docs/folders.md "Notion's <aside>").
  (title, word) => `<aside>\n💡 ${title}\n\n${word()}\n\n</aside>`,
  (title, word) => `<aside>\n📌\n\n- ${word()}\n- ${title}\n\n</aside>`,
  (title, word) => `<aside>\n**${title}：** ${word()}\n</aside>`,
  (title, word) => `<aside>💡 ${title}</aside>\n\n<aside>\n\n📌 ${word()}\n\n</aside>`,
  (title, word) => `- ${word()}\n\n  <aside>\n  💡 ${title}\n\n  ${word()}\n  </aside>`,
  (title, word) => `<details open>\n<summary>${title}</summary>\n\n<aside>\n💡 ${word()}\n\n</aside>\n</details>`,
];

// A note of six to eleven blocks, each of words of its own (段3 …), so that two of them are rarely alike. In a vault (`obsidian`) a
// word in two of them as its dialect writes it (VAULT_WORDS), one more draw for each block's words, and a callout among the blocks.
// A table among them now and then (052-md-table-merge): a merged cell or its header row off, said in the note of the tables' looks at
// the file's end as the page writes it (GFM's slots, the covered ones empty); half of them a list and a picture in a body cell of no
// merge (052-md-table-cells: <ul><li>…</li></ul> and ![图](fuzz.png), the cell's words, its picture a file beside the note). A
// picture now and then (052-md-image): HTML's figure of a caption (now and then at the right, in <div align>), or a cropped picture,
// its line in the same note (the page's picture blocks counted), its files in assets/ (FIGURE_FILE). A file block, a bookmark or an
// embed now and then (052-md-links: its link and <!-- gallery:file|bookmark|embed --> right after it, its files in assets/: CARD_FILES),
// and a paragraph with a page block amid its words (<!-- gallery:mention -->). And a paragraph of an underline and colors of words
// now and then (052-md-marks: <u>, <ins>, <span style> of the light value of one of Gallery's nine colors, <mark>; MARK_WORDS). A run
// of aligned or indented paragraphs now and then (052-md-align: <div align="center">, a blank line, its blocks, a blank line, </div>).
// And none, one or two 可视化块 (0.5.2, md-visual-blocks: a ```gallery fence of HTML the page draws, its code hidden, the file
// keeping it byte for byte): a card with its <style> and a blank line in it, an SVG, or one holding a fence of its own (````gallery),
// put among the blocks by `more`, a generator of their own, so that the note's other blocks and the session's steps are a
// seed's as they were before them (the seeds that failed once still the same note, but for these).
function noteOf(random, obsidian = false, tags = false, more = null, folds = null, dialects = null) {
  const pick = (items) => items[Math.floor(random() * items.length)];
  let count = 0;
  const word = () => {
    const plain = pick(FILLER);
    return obsidian && random() < 0.4 ? pick(tags ? TAG_WORDS : VAULT_WORDS)(plain) : plain;
  };
  const words = () => (obsidian ? `段${++count} ${word()}和${word()}，还有${word()}` : `段${++count} ${pick(FILLER)}和${pick(FILLER)}，还有${pick(FILLER)}`);
  const blocks = [];
  const tables = [];
  const images = [];
  let pictures = 0;
  const total = 6 + Math.floor(random() * 6);
  for (let index = 0; index < total; index++) {
    const kind = pick(obsidian ? ["p", "p", "p", "h", "ul", "ol", "todo", "quote", "code", "highlight", "callout", "box", "table", "figure", "card", "mention", "fold", "marks", "align"] : ["p", "p", "p", "h", "ul", "ol", "todo", "quote", "code", "highlight", "box", "table", "figure", "card", "mention", "fold", "marks", "align"]);
    if (kind === "marks") {
      blocks.push(`段${++count} ${pick(MARK_WORDS)(pick(FILLER))}和${pick(MARK_WORDS)(pick(FILLER))}，还有${pick(FILLER)}。`);
      continue;
    }
    if (kind === "card") {
      const n = ++count;
      blocks.push(pick([`[报告${n}.pdf](assets/f.pdf)<!-- gallery:file -->`, `[网站${n}](https://example.com/${n} "说明${n}")<!-- gallery:bookmark -->`, "[e.html](assets/e.html)<!-- gallery:embed -->"]));
      continue;
    }
    if (kind === "mention") {
      blocks.push(`${words()}，见[笔记${count}](${NAME})<!-- gallery:mention -->。`);
      continue;
    }
    if (kind === "callout") {
      blocks.push(`> [!${pick(["note", "tip", "warning"])}]${random() < 0.3 ? "-" : ""} ${pick(FILLER)}\n> ${words()}。`);
      continue;
    }
    if (kind === "p") blocks.push(`${words()}。`);
    else if (kind === "h") blocks.push(`## ${words()}`);
    else if (kind === "ul") blocks.push(Array.from({ length: 2 + Math.floor(random() * 3) }, () => `- ${words()}`).join("\n"));
    else if (kind === "ol") blocks.push(Array.from({ length: 2 + Math.floor(random() * 3) }, (_, at) => `${at + 1}. ${words()}`).join("\n"));
    else if (kind === "todo") blocks.push(Array.from({ length: 2 + Math.floor(random() * 2) }, () => `- [${random() < 0.3 ? "x" : " "}] ${words()}`).join("\n"));
    else if (kind === "quote") blocks.push(`> ${words()}。`);
    // md-highlight: Gallery's `> [!highlight|<color>] <emoji>` (now and then of no color or no icon), a paragraph or two in it; now
    // and then its first paragraph's words on that line (`> [!highlight] 💡 words`, the one-line form, md-highlight's check).
    else if (kind === "highlight") {
      const mark = `> [!highlight${random() < 0.5 ? `|${pick(["yellow", "blue", "green"])}` : ""}]${random() < 0.7 ? ` ${pick(["💡", "📌", "⚠️"])}` : ""}`;
      const first = `${words()}。`;
      const head = random() < 0.4 ? [`${mark} ${first}`] : [mark, `> ${first}`];
      blocks.push([...head, ...(random() < 0.4 ? [">", `> ${words()}。`] : [])].join("\n"));
    }
    // 0.5.2: Gallery's callout, `> [!callout]` of no type (now and then its first words on that line) or GitHub's five, a
    // paragraph or two in it (in a vault Obsidian's callouts of those types).
    else if (kind === "box") {
      const mark = `> [!${pick(["callout", "callout", "NOTE", "TIP", "IMPORTANT", "WARNING", "caution"])}]`;
      const first = `${words()}。`;
      const head = mark === "> [!callout]" && random() < 0.3 ? [`${mark} ${first}`] : [mark, `> ${first}`];
      blocks.push([...head, ...(random() < 0.4 ? [">", `> ${words()}。`] : [])].join("\n"));
    }
    // 0.5.2 (notes 6.5): a disclosure, GitHub's `<details><summary>`, a blank line, its blocks (a paragraph or two, now and then a
    // list or a titled code block), a blank line, `</details>`; now and then open, its summary on the next line, in a quote.
    else if (kind === "fold") {
      const n = ++count;
      const head = `<details${random() < 0.3 ? " open" : ""}>${random() < 0.3 ? "\n" : ""}<summary>折叠${n} ${pick(FILLER)}</summary>`;
      const inner = [`${words()}。`, ...(random() < 0.4 ? [`${words()}。`] : []), ...(random() < 0.3 ? [Array.from({ length: 2 }, () => `- ${words()}`).join("\n")] : []), ...(random() < 0.3 ? [`\`\`\`js title="f${n}.js"\nconst f${n} = ${n};\n\`\`\``] : [])];
      const lines = [head, "", inner.join("\n\n"), "", "</details>"].join("\n");
      blocks.push(random() < 0.2 ? lines.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n") : lines);
    }
    // 0.5.2 (notes 6.5, 052-md-align): a run of one look, a paragraph or two (now and then a heading first) in `<div align="center">`,
    // `<div align="right">`, `<div style="margin-left: 2em">` or both, a blank line around its blocks; now and then in a quote.
    else if (kind === "align") {
      const head = pick(['<div align="center">', '<div align="right">', '<div style="margin-left: 2em">', '<div align="center" style="margin-left: 4em">']);
      const inner = [...(random() < 0.3 ? [`## ${words()}`] : []), `${words()}。`, ...(random() < 0.5 ? [`${words()}。`] : [])];
      const lines = [head, "", inner.join("\n\n"), "", "</div>"].join("\n");
      blocks.push(random() < 0.2 ? lines.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n") : lines);
    }
    else if (kind === "table") {
      // Three columns and three rows: its header row's cells merged, a body row's two cells merged across, or its header row off
      // with a cell merged down two rows.
      const n = tables.length + 1;
      const cell = () => `格${++count}${pick(FILLER)}`;
      const look = pick(["head", "across", "down"]);
      const head = look === "head" ? [`表${n}甲`, "", `表${n}丙`] : [`表${n}甲`, `表${n}乙`, `表${n}丙`];
      const rows = look === "across" ? [[cell(), "", cell()], [cell(), cell(), cell()]] : look === "down" ? [[cell(), cell(), cell()], [cell(), cell(), ""]] : [[cell(), cell(), cell()], [cell(), cell(), cell()]];
      if (random() < 0.5) {
        rows[1][0] = `<ul><li>${cell()}</li><li>${cell()}</li></ul>`;
        rows[1][1] = `${cell()} ![图](${PICTURE})`;
      }
      blocks.push([head, ["---", "---", "---"], ...rows].map((row) => `| ${row.join(" | ")} |`).join("\n"));
      const merged = look === "head" ? { "0,0": [1, 2] } : look === "across" ? { "1,0": [1, 2] } : { "1,2": [2, 1] };
      tables.push(JSON.stringify({ table: n, head, merged, ...(look === "down" ? { headerRow: false } : {}) }));
    }
    else if (kind === "figure") {
      const n = ++pictures;
      const look = pick(["caption", "caption", "right", "crop"]);
      const caption = `段${++count} ${pick(FILLER)}的图`;
      if (look === "caption") blocks.push(`<figure>\n  <img src="assets/p.svg" alt="图${n}">\n  <figcaption>${caption}</figcaption>\n</figure>`);
      else if (look === "right") blocks.push(`<div align="right">\n  <figure>\n    <img src="assets/p.svg" alt="图${n}" width="240">\n    <figcaption>${caption}</figcaption>\n  </figure>\n</div>`);
      else {
        blocks.push(`![图${n}](assets/c.svg)`);
        images.push(JSON.stringify({ image: n, src: "assets/c.svg", original: "assets/p.svg", crop: "10 0 80 100" }));
      }
    }
    // 0.5.2 (notes 6.4): a fence now and then with Gallery's title="…" (its title row shown, its words typed into at random),
    // title="" (shown, empty), showtitle=false (hidden), wrap=false, or another tool's word beside them (kept byte for byte).
    else {
      const n = ++count;
      const info = pick(["js", "js", `js title="t${n}.js"`, 'js title=""', `js title="t${n}.js" showtitle=false`, `js {1} title="t${n}.js" wrap=false`]);
      blocks.push(`\`\`\`${info}\nconst x${n} = ${n};\n\`\`\``);
    }
  }
  for (let left = more ? Math.floor(more() * 3) : 0, n = 1; left > 0; left--, n++) {
    const filler = FILLER[Math.floor(more() * FILLER.length)];
    const visual = [
      ["```gallery", `<div class="card">`, "<style>", ".card { padding: 12px 16px; border-radius: 8px; background: var(--doc-gray-bg, #f1f1ef); }", ".card b { color: var(--doc-blue, #2383e2); }", "</style>", "", `  <b>卡片${n}</b> ${filler}`, "</div>", "```"],
      ["```gallery", '<svg viewBox="0 0 160 48" width="160" height="48">', '  <rect x="1" y="1" width="158" height="46" rx="8" fill="none" stroke="currentColor"/>', `  <text x="80" y="29" text-anchor="middle">图形${n}</text>`, "</svg>", "```"],
      ["````gallery", "<div>", `  <p>围栏${n} ${filler}</p>`, "  <pre>```", "x = 1", "```</pre>", "</div>", "````"],
    ][Math.floor(more() * 3)];
    blocks.splice(Math.floor(more() * (blocks.length + 1)), 0, visual.join("\n"));
  }
  for (let left = folds ? 2 + Math.floor(folds() * 3) : 0; left > 0; left--) {
    const any = (items) => items[Math.floor(folds() * items.length)];
    const form = any(FOLD_FORMS)(`折叠${++count} ${any(FILLER)}`, () => `段${++count} ${any(FILLER)}和${any(FILLER)}。`);
    blocks.splice(Math.floor(folds() * (blocks.length + 1)), 0, form);
  }
  for (let left = dialects ? 2 + Math.floor(dialects() * 3) : 0; left > 0; left--) {
    const any = (items) => items[Math.floor(dialects() * items.length)];
    const form = any(DIALECT_FORMS)(`标题${++count} ${any(FILLER)}`, () => `段${++count} ${any(FILLER)}和${any(FILLER)}。`);
    blocks.splice(Math.floor(dialects() * (blocks.length + 1)), 0, form);
  }
  const noted = [...tables, ...images];
  return `# 随机笔记\n\n${blocks.join("\n\n")}\n${noted.length ? `\n<!-- gallery\n${noted.join("\n")}\n-->\n` : ""}`;
}

// The page's text blocks, their words and nesting (an empty one left out: Markdown keeps none, and an empty paragraph
// the page holds until it has words is none of the file's); a paragraph's and a heading's alignment and indent (052-md-align).
function shape() {
  const HELD = "p, h1, h2, h3, h4, h5, h6, ul, ol, div, figure, blockquote, details, hr, table, pre";
  // Words, each formula in them its TeX, drawn or not.
  const tex = (node) => (node.querySelector('annotation[encoding="application/x-tex"], .doc-math-tex')?.textContent ?? node.textContent.replace(/^\s*\\[([]|\\[)\]]\s*$/g, "")).replace(/\s+/g, " ").trim();
  const words = (node) => (node.nodeType !== 1 ? node.textContent : node.matches(".doc-math-inline") ? `⟨${tex(node)}⟩` : node.querySelector(".doc-math-inline") ? [...node.childNodes].map(words).join("") : node.textContent);
  const walk = (node) => {
    const out = [];
    for (const child of node.children) {
      if (child.closest("[data-doc-dev]") || child.matches("header, script, style, .doc-code-fold, .doc-code-tools, .doc-visual, .doc-visual-note, .ge-conflicts, .ge-note-layer")) continue; // (a 可视化块's picture: the kit's, none of the file's)
      const tag = child.localName;
      if (["p", "h1", "h2", "h3", "h4", "li", "pre"].includes(tag)) {
        // (A code block's gutter, the editor's, drawn once the block is edited: none of its words. Its white space neither: the
        // lines the kit draws of one not opened have no line breaks between them.)
        const own = [...child.childNodes].filter((kid) => !(kid.nodeType === 1 && (kid.matches(HELD) || kid.matches("[data-doc-dev]")))).map(words).join("").replace(/\xa0/g, " ").replace(/\s+/g, tag === "pre" ? "" : " ").trim();
        const kids = walk(child);
        const look = tag === "li" || tag === "pre" ? "" : [...child.classList].filter((name) => /^doc-(?:align-(?:center|right)|indent-[1-8])$/.test(name)).sort().join(" ");
        if (own || kids.length) out.push(`${tag}${look ? `{${look}}` : ""}:${own}${kids.length ? `[${kids.join(",")}]` : ""}`);
      } else if (tag === "figure" && child.matches(".doc-image")) {
        out.push(`img${child.querySelector("img[data-crop]") ? `(${child.querySelector("img").getAttribute("data-crop")})` : ""}:${(child.querySelector("figcaption")?.textContent ?? "").replace(/\xa0/g, " ").replace(/\s+/g, " ").trim()}`); // its crop and its caption's words (052-md-image)
      } else if (tag === "details") {
        // A disclosure (0.5.2's notes 6.5): its title's words and what it holds.
        const title = (child.querySelector(":scope > summary")?.textContent ?? "").replace(/\xa0/g, " ").replace(/\s+/g, " ").trim();
        const content = child.querySelector(":scope > .doc-details-content");
        const kids = content ? walk(content) : [];
        out.push(`details(${title})[${kids.join(",")}]`);
      } else if (tag === "blockquote" && child.hasAttribute("data-md-callout")) {
        // A callout: its type, its title's words (none: its type's name, drawn), which way it is written to fold and what it holds.
        const title = (child.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-label")?.textContent ?? "").replace(/\xa0/g, " ").replace(/\s+/g, " ").trim();
        out.push(`callout(${child.getAttribute("data-md-callout")}${child.getAttribute("data-md-fold") ?? ""}|${title})[${walk(child).join(",")}]`);
      } else if (child.matches(".doc-math-block")) {
        out.push(`math:${tex(child)}`);
      } else if (child.matches(".doc-code-title, .doc-icon")) {
        const own = child.textContent.replace(/\xa0/g, " ").replace(/\s+/g, " ").trim();
        if (own) out.push(`${child.classList[0].slice(4)}:${own}`);
      } else if (["ul", "ol", "section", "blockquote", "div"].includes(tag)) {
        const kids = walk(child);
        if (kids.length > 0) out.push(`${tag}[${kids.join(",")}]`);
      }
    }
    return out;
  };
  return walk(document.querySelector("main")).join(" ");
}

export async function markdownSession(t, seed, steps = 40, { source = false, notes: annotating = false, obsidian = false, tags = false, folds = false, dialects = false } = {}) {
  const random = generator(seed);
  const pick = (items) => items[Math.floor(random() * items.length)];
  const { page } = t;
  const notes = [];
  const ops = [];
  let problem = null;

  // The folder, its note, registered; the note's page opened on its own.
  const root = path.join(t.root, `md-fuzz-${seed}`);
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  const target = path.join(root, NAME);
  if (obsidian) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  await fs.writeFile(path.join(root, PICTURE), PIXEL);
  await fs.writeFile(target, noteOf(random, obsidian, obsidian && tags, generator(seed * 7919 + 17), folds ? generator(seed * 104729 + 5) : null, dialects ? generator(seed * 15485863 + 11) : null)); // its 可视化块, --folds' folds and --dialects' blocks by generators of their own
  await fs.mkdir(path.join(root, "assets"), { recursive: true });
  for (const name of ["p.svg", "c.svg"]) await fs.writeFile(path.join(root, "assets", name), FIGURE_FILE);
  for (const [name, text] of Object.entries(CARD_FILES)) await fs.writeFile(path.join(root, "assets", name), text);
  await page.goto(t.home(), { waitUntil: "domcontentloaded" });
  const added = await page.evaluate(async (root) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch("/__gallery/workspace/folder-add", { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ path: root, after: "docs" }) });
    return { status: response.status, id: (await response.json().catch(() => ({}))).id ?? null };
  }, root);
  if (added.status !== 200) return { problem: `the folder not added (${added.status})`, ops, file: "", notes };
  const folder = added.id; // its project id, the registry's (random, given as it is added: stage 1b)
  const doc = await page.evaluate(async (id, name) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents?.find((each) => each.path === name)?.id ?? null, folder, NAME);
  if (!doc) return { problem: "the note not listed", ops, file: "", notes };
  const address = `${new URL(t.home()).origin}/~${folder}/generated/${doc}.html`;
  await page.goto(address, { waitUntil: "load" });
  await t.ready();

  const read = () => fs.readFile(target, "utf8");
  const tableFile = path.join(t.root, "data", "documents", doc, "ids", "versions.json"); // by its file id (the DocumentStateStore)
  // The shadow ids Gallery keeps for `md` (its table's entry of that text), or null.
  const idsOf = async (md) => {
    try {
      const table = JSON.parse(await fs.readFile(tableFile, "utf8"));
      return table.versions.find((entry) => entry.hash === hashOf(md))?.ids ?? null;
    } catch {
      return null;
    }
  };
  // The file read as Markdown: its view, or a problem.
  // (A vault's: its dialect as the folder's runtime works it out of an app.json of {}, folder-scan.mjs detectDialect.)
  const dialect = obsidian ? { obsidian: true, wikilinks: true, breaks: true } : undefined;
  const viewOf = (md, ids = null) => view(md, { doc, name: NAME, ids, dialect });
  const parses = (md, when) => {
    try {
      viewOf(md);
    } catch (error) {
      problem ??= `the file does not read as Markdown ${when}: ${error.message}`;
    }
  };

  // The reader's words, each typed once; the ids of the blocks the reader touched since the page was last all saved.
  let serial = 0;
  // A word of the reader's (` r3x`; with --tags a third of them a tag, ` #r3x`).
  const nextWord = () => (++serial, obsidian && tags && serial % 3 === 0 ? ` #r${serial}x` : ` r${serial}x`);
  let outside = 0;
  const counted = { kept: 0, dropped: 0 }; // what the checks below looked at, said at the end
  const typed = [];
  // The reader's words a write outside deleted with a unit the page was served, by its shadow id (`served`: the file's first
  // version's, and those of every version the page was served as it loaded again; a block Enter split off one is the page's, its
  // own id, and one split from keeps its id and is served still, its words 段N gone with the half split off or not: seed 103 of
  // --obsidian), as the file held them: the writer's choice, no card (a text the file no longer has is someone else's: commit.mjs
  // textsBack; fuzz.mjs and fuzz-gallery-html.mjs, agentRemoved), the page showing them on only while it holds cards (below, the
  // end). A block the page made is never one: its words, deleted outside, are a card's or a problem. One an earlier load of the
  // page made is served to the page loaded again (the page shows the file anew by itself, autosave.mjs maybeReload): no block of
  // that load's, its card none (the revert check lists the words the load that made it had, autosave.mjs checkReverted; seed 6 of
  // --obsidian: a paragraph made, the page loaded again, words typed in it and saved, the quote holding it deleted outside).
  const deletedWords = new Set();
  let served = new Set();
  let serving = Promise.resolve(); // the ids of a page loaded again, read as it loads
  let loads = 0; // how many times it loaded again (said at the end)
  const touched = new Set();
  let unsure = false; // an undo or redo since: what it touched is not known
  const snapshots = []; // the file as it was after each step (old copies are written from these)
  // The caret's block and the one before it, by their shadow ids (the page's units carry them), each with the units
  // holding it on the page: a block the page made or one the file no longer has (an old copy took it out, its card
  // standing) is in no version of the file the check reads, and only the page says which list or quote the step
  // changed through it (seed 109: Enter at the end of an item held on its card made an item in its list).
  const touch = (before = false) => page.evaluate((before) => {
    const node = getSelection().anchorNode;
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    const ids = [];
    const holders = (start) => {
      for (let at = start?.closest?.("[data-block-id]"); at; at = at.parentElement?.closest("[data-block-id]")) ids.push(at.getAttribute("data-block-id"));
    };
    holders(element);
    const block = element?.closest?.("[contenteditable='true']");
    if (before && block) {
      const all = [...document.querySelectorAll("main [contenteditable='true']")];
      holders(all[all.indexOf(block) - 1]);
    }
    return ids;
  }, before).then((ids) => ids.forEach((id) => touched.add(id)));
  const focused = () => page.evaluate(() => Boolean(document.activeElement?.closest?.("main [contenteditable='true']") && !document.activeElement.closest("header")));
  const into = (roll, start) => page.evaluate((roll, start) => {
    const hosts = [...document.querySelectorAll("main [contenteditable='true']")].filter((node) => node.getClientRects().length > 0 && !node.closest("header"));
    const host = hosts[Math.floor(roll * hosts.length)];
    if (!host) return false;
    host.scrollIntoView({ block: "center" });
    host.focus();
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(start);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  }, roll, start);
  const combo = async (modifiers, key) => {
    for (const modifier of modifiers) await page.keyboard.down(modifier);
    await page.keyboard.press(key);
    for (const modifier of [...modifiers].reverse()) await page.keyboard.up(modifier);
  };
  const state = () => page.evaluate(() => document.documentElement.getAttribute("data-ge-save")).catch(() => null);
  // What the page holds for the reader, as the --agent fuzz reads it (fuzz.mjs): blocks flagged and the cards, a new
  // paragraph or item next to a flagged block (split off it: held with it), and what a page listed as not put back.
  const cardsText = () => page.evaluate(() => {
    const lost = (() => {
      try {
        return Object.keys(localStorage).filter((key) => key.endsWith(":lost")).map((key) => localStorage.getItem(key)).join(" ");
      } catch {
        return "";
      }
    })();
    const held = [
      ...document.querySelectorAll("[data-ge-flag], .ge-conflict, .ge-conflicts"),
      ...[...document.querySelectorAll("[data-ge-flag]")].flatMap((node) => {
        const parts = [];
        for (const step of ["previousElementSibling", "nextElementSibling"]) {
          for (let at = node[step]; at?.matches("[data-ge-new]:not([data-ge-unit])") && /^(P|LI)$/.test(at.tagName); at = at[step]) parts.push(at);
        }
        return parts;
      }),
    ];
    return `${held.map((node) => node.textContent).join(" ")} ${lost}`;
  }).catch(() => "");

  // While only the reader writes: every unit of `from` the reader did not touch, nor one holding one touched, as it was
  // in `to` (found by its shadow id), but for an item's marker and its lines' prefixes.
  const kept = async (from, to) => {
    const [before, after] = [await idsOf(from.md), await idsOf(to)];
    if (!before || !after) return;
    // Words written outside that the reader's write took away: a write landing between the commit's last look at the file
    // and its rename (shared/files.mjs writeAtomic's gap), which no page can know of: said, not counted.
    const lost = [...from.md.matchAll(/e\d+y/g)].map((match) => match[0]).filter((word) => !to.includes(word));
    if (lost.length > 0) {
      notes.push(`outside words lost to a commit's rename: ${lost.join(" ")}`);
      return;
    }
    const unitsOf = (md, ids) => {
      const made = viewOf(md, ids);
      return made.units.map((unit) => ({ id: unit.id, type: unit.type, parent: unit.parent === null ? null : made.units[unit.parent].id, source: md.slice(unit.start, unit.end) }));
    };
    const [old, now] = [unitsOf(from.md, before), unitsOf(to, after)];
    if (from.md !== to) counted.kept++;
    // What holds a touched unit, in each version apart: a unit taken out of what held it keeps its shadow id (an item
    // Backspace made text where it stood, a quote's paragraph so: seeds 110 and 108), and its list or quote, which the
    // step changed through it, is what held it in the version before, not in the one after.
    const affected = new Set();
    for (const units of [old, now]) {
      const parents = new Map(units.map((unit) => [unit.id, unit.parent]));
      for (const id of touched) for (let at = id; at; at = parents.get(at)) affected.add(at);
    }
    const norm = (unit) => unit.source.split(/\r\n|\n|\r/).map((line) => line.replace(/^[\s>]*/, "")).join("\n").replace(unit.type === "listItem" ? /^(?:[-+*]|\d{1,9}[.)])[ \t]*/ : /^$/, "");
    const byId = new Map(now.map((unit) => [unit.id, unit]));
    const was = problem;
    for (const unit of old) {
      if (affected.has(unit.id)) continue;
      const other = byId.get(unit.id);
      if (!other) problem ??= `only the reader wrote, and a unit no step touched is gone: ${JSON.stringify(unit.source.slice(0, 80))}`;
      else if (norm(unit) !== norm(other)) problem ??= `only the reader wrote, and a unit no step touched changed:\n    before: ${JSON.stringify(unit.source.slice(0, 160))}\n    after:  ${JSON.stringify(other.source.slice(0, 160))}`;
    }
    // FUZZ_TRACE: what the check read (each version's units, the ids touched), the page's blocks and the commits.
    if (process.env.FUZZ_TRACE && problem && problem !== was) {
      const listed = (units) => JSON.stringify(units.map((unit) => [unit.id, unit.type, unit.parent, unit.source.slice(0, 30)]));
      console.log(`touched ${[...touched].join(" ")}\nbefore ${listed(old)}\nafter ${listed(now)}`);
      console.log(await page.evaluate(() => [...document.querySelectorAll("main [data-block-id]")].map((node) => `${"  ".repeat([...node.parentElement.closest("main").querySelectorAll("[data-block-id]")].filter((other) => other.contains(node) && other !== node).length)}${node.tagName}#${node.getAttribute("data-block-id")}${node.hasAttribute("data-ge-flag") ? " (flagged)" : ""} ${[...node.childNodes].filter((kid) => kid.nodeType === 3).map((kid) => kid.data).join("").slice(0, 40)}`).join("\n")).catch((error) => error.message));
      console.log(traced.join("\n"));
    }
  };
  let baseline = { md: await read() };
  // The ids of the file's first version (the table's, else those its text alone gives: ids.mjs shadowIds, as the server's first view),
  // and of the blocks each load of the page after it is served (none the page made yet: a block it puts back from what an earlier
  // load kept is one made, data-ge-new).
  served = new Set((await idsOf(baseline.md)) ?? viewOf(baseline.md).units.map((unit) => unit.id));
  page.on("domcontentloaded", () => {
    loads++;
    serving = serving.then(() => page.evaluate(() => [...document.querySelectorAll("main [data-block-id]:not([data-ge-new])")].map((node) => node.getAttribute("data-block-id"))))
      .then((ids) => ids.forEach((id) => served.add(id)), () => {});
  });
  let since = false; // a write outside since the baseline
  const checkpoint = async () => {
    // Nothing on its way or waiting (saved, or all of it held on cards, which the reader of this fuzz never answers) as the
    // file is read: what was touched is in the file read, or never goes. (Asked before the read: a commit landing between the
    // read and a look after it, a save slower than its wait on a busy machine, had what it touched cleared with the file read
    // before it as the baseline, and the next checkpoint took its own block for one no step touched: seed 6 of --obsidian.)
    const settled = ["saved", "held"].includes(await state());
    const md = await read();
    parses(md, "after the reader's commits");
    if (!since && !unsure) await kept(baseline, md);
    baseline = { md };
    since = false;
    if (settled) {
      touched.clear();
      unsure = false;
    }
  };

  const traced = [];
  if (process.env.FUZZ_TRACE) {
    page.on("response", async (response) => {
      const url = response.url();
      if (!/__gallery\/edit\/(commit|reverted)|events/.test(url)) return;
      try {
        const body = url.includes("events") ? "" : JSON.stringify(await response.json()).slice(0, 4000);
        traced.push(`${new Date().toISOString().slice(11, 23)} ${url.split("/").pop()} ${response.status()} req=${(response.request().postData() ?? "").slice(0, 6000)} res=${body}`);
      } catch (error) {
        traced.push(`(trace ${error.message})`);
      }
    });
    page.on("console", (message) => traced.push(`console ${message.type()}: ${message.text().slice(0, 300)}`));
  }
  // --notes: the server's 批注 of the note (its route, as the workbench's list and gallery notes ask it), what the steps made of them,
  // the .md's bytes and time, the page's commits.
  const origin = new URL(t.home()).origin;
  let token = null;
  const route = async (where, method, body = null) => {
    token ??= (await (await fetch(`${origin}/__gallery/workspace/info`)).json()).token;
    const response = await fetch(`${origin}/~${folder}/__gallery/edit/${where}${method === "GET" ? `?slug=${doc}` : ""}`, {
      method, headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": token }, ...(body ? { body: JSON.stringify({ slug: doc, ...body }) } : {}),
    });
    return { status: response.status, ...(await response.json().catch(() => ({}))) };
  };
  const notesNow = () => route("annotations", "GET").catch((error) => ({ status: 0, items: [], error: error.message }));
  const noted = { made: new Map(), removed: new Set(), cards: 0, asked: 0, held: 0, none: 0, twice: 0, away: 0, apart: 0 }; // made: id -> its words as last made
  let noteWords = 0; // n1n, n2n…
  let commitsSent = 0;
  if (annotating) page.on("request", (request) => { if (request.method() === "POST" && request.url().includes("/__gallery/edit/commit")) commitsSent++; });
  const stampNow = async () => {
    const [bytes, stat] = await Promise.all([fs.readFile(target), fs.stat(target)]);
    return `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)} ${stat.size} ${stat.mtimeMs}`;
  };
  // Every one made and not removed among those the server keeps now (`items`): those missing, said.
  const notesKept = (items, when) => {
    const kept = new Set(items.map((item) => item.id));
    const missing = [...noted.made.keys()].filter((id) => !kept.has(id));
    if (missing.length > 0) problem ??= `notes lost ${when}: ${missing.map((id) => `${id} (${JSON.stringify(noted.made.get(id))})`).join(", ")}`;
  };
  // The note's file never holds a note's words, a block id or a comment: but Gallery's own of the note (noteOf's), a card's
  // `<!-- gallery:file -->` (052-md-links) and the tables' looks `<!-- gallery` at the end (052-md-table-merge).
  const noteFree = (md, when) => {
    const leaked = md.match(/n\d+n|data-block-id|<!--(?!\s*gallery(?::(?:file|bookmark|embed|mention)\s*-->|\r?\n))/g);
    if (leaked) problem ??= `the .md holds ${leaked.join(" ")} ${when}`;
  };
  // Words of a text block of the page selected: from a run of 2 to 6 characters in one (`across`: on into the next block's words).
  const selectWords = (rolls, across) => page.evaluate((rolls, across) => {
    const hosts = [...document.querySelectorAll("main [contenteditable='true']")].filter((node) => node.getClientRects().length > 0 && !node.closest("header"));
    const texts = hosts.flatMap((host) => {
      const out = [];
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) if (node.data.trim().length >= 2 && node.parentElement.closest("[contenteditable]") === host) out.push({ node, host });
      return out;
    });
    if (texts.length === 0) return null;
    const at = Math.floor(rolls[0] * texts.length);
    const { node, host } = texts[at];
    const start = Math.floor(rolls[1] * (node.data.length - 1));
    let end = { node, offset: Math.min(node.data.length, start + 2 + Math.floor(rolls[2] * 5)) };
    if (across) {
      const later = texts.slice(at + 1).find((each) => each.host !== host);
      if (later) end = { node: later.node, offset: 1 + Math.floor(rolls[2] * (later.node.data.length - 1)) };
    }
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(end.node, end.offset);
    if (!range.toString().trim()) return null;
    host.scrollIntoView({ block: "center" });
    host.focus();
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return range.toString().replace(/\s+/g, " ").slice(0, 40);
  }, rolls, across);
  const cardFocused = () => page.evaluate(() => Boolean(document.activeElement?.closest?.(".ge-note-card"))).catch(() => false);
  // A note made on the page: what was selected (or the caret's block) and Ctrl+Alt+M, the note's words typed in its card, Enter;
  // then its words in a note the server keeps (a card of one the caret was in takes them too: that one).
  const cardStep = async (kind) => {
    let what = "the caret's block";
    if (kind === "block") await into(random(), random() < 0.5);
    else {
      const rolls = [random(), random(), random()];
      const picked = await selectWords(rolls, kind === "across");
      if (!picked) return `${kind}: nothing to select`;
      what = JSON.stringify(picked);
    }
    await combo(["Control", "Alt"], "KeyM");
    await sleep(300);
    if (!(await cardFocused())) {
      noted.none++;
      return `${kind} ${what}: no card`;
    }
    const words = `n${++noteWords}n`;
    await page.keyboard.type(words);
    await page.keyboard.press("Enter");
    noted.cards++;
    let item = null;
    for (const until = Date.now() + 10000; Date.now() < until && !item;) {
      await sleep(250);
      item = ((await notesNow()).items ?? []).find((each) => String(each.text).includes(words)) ?? null;
    }
    if (!item) {
      problem ??= `a note's words written in its card (${words}, on ${what}) in no note the server keeps`;
      return `${kind} ${what}: ${words} kept nowhere`;
    }
    noted.made.set(item.id, item.text);
    return `${kind} ${what}: ${words} ${item.id}`;
  };
  // As the workbench's list and gallery notes ask the server: one reworded, moved (done, resolve, reopen, undone), removed (put back
  // at once now and then, as 撤销 does), or all removed and put back.
  const routeStep = async (kind) => {
    const items = (await notesNow()).items ?? [];
    if (items.length === 0) return `${kind}: none`;
    const item = pick(items);
    noted.asked++;
    let answer;
    let said = `${kind} ${item.id}`;
    const restore = async (removed) => {
      const back = await route("annotations", "POST", { restore: removed.map(({ lines, stale, ...kept }) => kept) });
      if (back.ok) for (const each of removed) {
        noted.removed.delete(each.id);
        noted.made.set(each.id, each.text);
      }
      return back;
    };
    if (kind === "reword") {
      const text = `${item.text} n${++noteWords}n`;
      answer = await route("annotations", "POST", { put: { id: item.id, text, anchor: item.anchor, created: item.created } });
      if (answer.ok) noted.made.set(item.id, text);
    } else if (kind === "status") {
      const move = pick(["done", "done", "resolve", "reopen", "undone"]);
      answer = await route("annotations", "POST", { [move]: [item.id], ...(move === "reopen" ? { again: "没改好" } : {}) });
      said = `${move} ${item.id}`;
    } else if (kind === "remove") {
      answer = await route("annotations", "POST", { removeIds: [item.id] });
      if (answer.ok) {
        noted.made.delete(item.id);
        noted.removed.add(item.id);
        if (random() < 0.5) {
          answer = await restore(answer.removed ?? []);
          said += " and put back";
        }
      }
    } else {
      answer = await route("annotations", "POST", { clear: true });
      if (answer.ok) {
        for (const each of answer.removed ?? []) noted.made.delete(each.id);
        answer = await restore(answer.removed ?? []);
        said = `all ${(answer.items ?? []).length} removed and put back`;
      }
    }
    // A Markdown file shown as its text (past 2 MB: no step here makes one) refuses a new anchor; nothing else may be refused.
    if (!answer?.ok) problem ??= `the server refused ${said}: ${JSON.stringify(answer).slice(0, 300)}`;
    return `${said}${answer?.ok ? "" : ` (${answer?.status})`}`;
  };
  // A step of 批注 (--notes): saved first half the time; one found saved holds the .md to its bytes and time.
  const noteStep = async () => {
    if (random() < 0.5) {
      await combo(["Control"], "s");
      await page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")), { timeout: 4000 }).catch(() => {});
      await checkpoint();
    }
    const quiet = (await state()) === "saved";
    const before = quiet ? await stampNow() : null;
    const sent = commitsSent;
    const kind = pick(["words", "words", "words", "across", "block", "block", "reword", "status", "status", "remove", "clear"]);
    const said = ["words", "across", "block"].includes(kind) ? await cardStep(kind) : await routeStep(kind);
    const listed = await notesNow();
    if (listed.status === 200) notesKept(listed.items ?? [], `after ${said}`);
    if (quiet) {
      noted.held++;
      await sleep(600);
      const after = await stampNow();
      if (after !== before) problem ??= `the page saved and nothing but 批注 done (${said}): the .md written (${before} → ${after}, ${commitsSent - sent} commit(s) sent)`;
    }
    noteFree(await read(), `after ${said}`);
    return `note ${said}${quiet ? " (saved: held to its bytes)" : ""}`;
  };
  // The end (--notes): the notes checked against the file as it is; each found one on its words (a page opened anew) and lines.
  const notesAtEnd = async () => {
    await route("settle", "POST", {}).catch(() => {});
    let answer = await notesNow();
    for (const until = Date.now() + 15000; Date.now() < until && (answer.status !== 200 || !answer.states); ) {
      await sleep(500);
      answer = await notesNow();
    }
    if (answer.status !== 200) return void (problem ??= `the notes not listed at the end: ${JSON.stringify(answer).slice(0, 200)}`);
    if (!answer.states) return void notes.push(`the notes not checked at the end (${answer.unchecked ?? "?"})`);
    const items = answer.items ?? [];
    notesKept(items, "at the end");
    const md = await read();
    noteFree(md, "at the end");
    const stateOf = (id) => answer.states[id]?.state ?? "found";
    const squash = (text) => String(text).replace(/\s+/g, "");
    const fresh = await page.browserContext().newPage();
    const counts = { found: 0, lost: 0, ambiguous: 0, exact: 0, waiting: 0 };
    const waiting = new Set(); // made of blocks the file does not hold yet: not judged until it does (W7), the page lists them lost
    try {
      await fresh.setViewport({ width: 1280, height: 900 });
      await fresh.goto(address, { waitUntil: "load" });
      await fresh.waitForFunction(() => document.documentElement.hasAttribute("data-doc-ready"), { timeout: 20000 });
      for (const item of items) {
        const state = stateOf(item.id);
        counts[state] = (counts[state] ?? 0) + 1;
        if (state !== "found") continue;
        // Its blocks on the page, in their order; their words from the first's start to the last's end.
        const words = await fresh.evaluate((blocks) => {
          const nodes = blocks.map((id) => document.querySelector(`main [data-block-id="${CSS.escape(id)}"]`));
          if (nodes.length === 0 || nodes.some((node) => !node)) return null;
          nodes.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
          const range = document.createRange();
          range.setStartBefore(nodes[0]);
          range.setEndAfter(nodes.at(-1));
          return range.toString();
        }, item.anchor.blocks ?? []);
        if (words === null) {
          // Waiting for its blocks (the server's `waiting`, a new one's for ten minutes): only of blocks the reader's page holds and the
          // file does not, the page left held or unsaved (a page saved and with no card was opened anew above: none of those).
          const held = await page.evaluate((blocks) => blocks.length > 0 && blocks.every((id) => document.querySelector(`main [data-block-id="${CSS.escape(id)}"]`)), item.anchor.blocks ?? []).catch(() => false);
          if (held) {
            waiting.add(item.id);
            counts.found--;
            counts.waiting++;
          } else problem ??= `a note found (${item.id}) whose blocks ${JSON.stringify(item.anchor.blocks)} neither the page opened anew nor the reader's has`;
          continue;
        } else if (item.anchor.kind === "text" && !squash(words).includes(squash(item.anchor.quote))) problem ??= `a note found (${item.id}) not on its words: ${JSON.stringify(item.anchor.quote)} not in ${JSON.stringify(words.slice(0, 200))}`;
        // Exact lines of this version: those lines, their marks aside, hold its words.
        if (item.anchor.kind === "text" && item.lines?.exact && !item.stale) {
          counts.exact++;
          const lines = md.split("\n").slice(item.lines.start - 1, item.lines.end)
            .map((line) => line.replace(/^\s*(?:>\s*)*(?:(?:[-+*]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+)?/, "").replace(/^```.*$/, "").replace(/\\([!-/:-@[-`{-~])/g, "$1"));
          if (!squash(lines.join("")).includes(squash(item.anchor.quote))) problem ??= `a note's exact lines (${item.id}, ${item.lines.start}–${item.lines.end}) do not hold its words ${JSON.stringify(item.anchor.quote)}: ${JSON.stringify(lines.join("⏎").slice(0, 200))}`;
        }
      }
      // That page says of each what the server says.
      const agreeing = async () => {
        const shown = await fresh.evaluate(() => globalThis.__galleryOverlays?.().annotations ?? null).catch(() => null);
        if (!shown) return { same: false, shown };
        const theirs = (state) => items.filter((item) => stateOf(item.id) === state && !waiting.has(item.id)).map((item) => item.id).sort().join();
        const same = [...shown.found].sort().join() === theirs("found") && [...shown.lost].filter((id) => !waiting.has(id)).sort().join() === theirs("lost") && Object.keys(shown.ambiguous).sort().join() === theirs("ambiguous");
        return { same, shown: { found: shown.found, lost: shown.lost, ambiguous: shown.ambiguous } };
      };
      let agreed = await agreeing();
      for (const until = Date.now() + 10000; Date.now() < until && !agreed.same;) {
        await sleep(400);
        agreed = await agreeing();
      }
      if (!agreed.same) problem ??= `the page opened anew and the server say other things of the notes: page ${JSON.stringify(agreed.shown)}, server ${JSON.stringify(answer.states)} of ${items.map((item) => item.id).join(",")}`;
    } catch (error) {
      problem ??= `the notes' page opened anew: ${error.message}`;
    } finally {
      await fresh.close().catch(() => {});
    }
    notes.push(`notes: ${noted.cards} made by a card, ${noted.none} key(s) with no card, ${noted.asked} asked of the server, ${noted.held} step(s) held to the file's bytes, ${noted.twice} write(s) of a block twice (${noted.away} taken out where it was) and ${noted.apart} of a note's words apart; at the end ${items.length} kept: ${counts.found} found (${counts.exact} on exact lines), ${counts.lost} lost, ${counts.ambiguous} ambiguous${counts.waiting ? `, ${counts.waiting} waiting for their blocks to be written` : ""}`);
  };

  // A write outside, of one of six kinds.
  const writeOutside = async () => {
    const kinds = ["lines", "lines", "delete", "swap", "rewrite", "old", "truncate"];
    const kind = pick(annotating ? [...kinds, "twice", "apart"] : kinds);
    let md = await read();
    // A delete: the shadow ids of the text it deletes from (the table's, once the server has read it: a write outside a moment
    // before, waited for, the file read again, a few seconds), which say the units the page was served (deletedWords).
    let ids = null;
    if (kind === "delete") for (const until = Date.now() + 4000; !(ids = await idsOf(md)) && Date.now() < until; md = await read()) await sleep(150);
    const made = viewOf(md);
    const tops = made.units.filter((unit) => unit.parent === null);
    let next = md;
    let dropped = [];
    if (kind === "twice") {
      // --notes: a paragraph (or a block holding a note's words) written twice, after another block: a note on its words in two
      // places alike, or told apart by the words around them; or (half the time, one holding a note's words) taken out where it was
      // and written twice elsewhere, after the first other block and at the end: its block gone, its words in two places alike
      // (ambiguous, unless one is taken for it).
      const paragraphs = tops.filter((unit) => unit.type === "paragraph");
      // Most often a block holding a note's words (a paragraph, a heading, a list, a quote: its words or a block's), where one does.
      const quotes = ((await notesNow()).items ?? []).map((item) => item.anchor?.quote).filter((quote) => typeof quote === "string" && quote.trim().length > 1);
      const holding = tops.filter((unit) => unit.type !== "code" && quotes.some((quote) => md.slice(unit.start, unit.end).includes(quote)));
      if ((paragraphs.length > 0 || holding.length > 0) && tops.length > 1) {
        const unit = pick(holding.length > 0 && (paragraphs.length === 0 || random() < 0.7) ? holding : paragraphs);
        const words = md.slice(unit.start, unit.end);
        if (holding.includes(unit) && random() < 0.5) {
          const at = tops.find((other) => other !== unit);
          const put = `\n\n${words}`;
          const shift = unit.start >= at.end ? put.length : 0;
          const text = `${md.slice(0, at.end)}${put}${md.slice(at.end)}`;
          next = `${`${text.slice(0, unit.start + shift)}${text.slice(unit.end + shift)}`.replace(/\s*$/, "")}\n\n${words}\n`;
          noted.away++;
        } else {
          const after = pick(tops.filter((other) => other !== unit));
          next = `${md.slice(0, after.end)}\n\n${words}${md.slice(after.end)}`;
        }
        noted.twice++;
      }
    } else if (kind === "apart") {
      // --notes: a note's words, where the file has them as they are, written apart by a word of the Agent's: that note lost (never
      // moved by its old lines onto the words there now).
      const quotes = ((await notesNow()).items ?? []).filter((item) => item.anchor?.kind === "text" && item.anchor.quote.length > 1 && md.includes(item.anchor.quote));
      if (quotes.length > 0) {
        const { quote } = pick(quotes).anchor;
        const cut = 1 + Math.floor(random() * (quote.length - 1));
        next = md.replace(quote, `${quote.slice(0, cut)}改${++outside}y${quote.slice(cut)}`);
        noted.apart++;
      }
    } else if (kind === "lines") {
      const lines = md.split("\n");
      const worded = lines.map((line, index) => ({ line, index })).filter(({ line }) => /段\d+/.test(line) && !line.startsWith("#"));
      for (let count = 1 + Math.floor(random() * 3); count > 0 && worded.length > 0; count--) {
        const [{ index }] = worded.splice(Math.floor(random() * worded.length), 1);
        lines[index] = `${lines[index]} e${++outside}y`;
      }
      next = lines.join("\n");
    } else if (kind === "delete" && tops.length > 2) {
      const unit = pick(tops);
      let end = unit.end;
      while (md[end] === "\n") end++;
      next = md.slice(0, unit.start) + md.slice(end);
      // Of it and the units it holds, each one the page was served (its shadow id in `served`): the reader's words in it (its own,
      // those of the units it holds aside), the writer's to take out. A text with no ids in the table (never read by the server
      // within those seconds): none of them served.
      await serving;
      if (!ids) notes.push("a delete outside of a text with no shadow ids: none of its words served");
      const named = ids ? viewOf(md, ids) : null;
      const top = made.units.indexOf(unit);
      if (named && named.units.length === made.units.length) {
        made.units.forEach((each, index) => {
          let at = index;
          while (at !== null && at !== top) at = made.units[at].parent;
          if (at === null || !served.has(named.units[index].id)) return;
          let own = md.slice(each.start, each.end);
          for (const kid of made.units.filter((other) => other.parent === index).sort((a, b) => b.start - a.start)) own = own.slice(0, kid.start - each.start) + own.slice(kid.end - each.start);
          for (const word of own.match(/r\d+x/g) ?? []) deletedWords.add(word);
        });
      }
    } else if (kind === "swap" && tops.length > 2) {
      const at = Math.floor(random() * (tops.length - 1));
      const [one, two] = [tops[at], tops[at + 1]];
      const between = md.slice(one.end, two.start);
      // (Not a list beside another block: two lists of a kind side by side would read as one.)
      if (/^\n+$/.test(between) && one.type !== "list" && two.type !== "list") next = md.slice(0, one.start) + md.slice(two.start, two.end) + between + md.slice(one.start, one.end) + md.slice(two.end);
    } else if (kind === "rewrite") {
      next = md.replace(/(段\d+ )/, `$1改${++outside}y `);
    } else if (kind === "truncate") {
      // Emptied, then written whole a moment later (past the quiet time too), a line changed: never taken while empty.
      const lines = md.split("\n");
      const worded = lines.map((line, index) => ({ line, index })).filter(({ line }) => /段\d+/.test(line) && !line.startsWith("#"));
      if (worded.length) {
        const { index } = pick(worded);
        lines[index] = `${lines[index]} e${++outside}y`;
        next = lines.join("\n");
        const before = await page.evaluate(() => document.querySelector("main")?.textContent.trim().length ?? 0).catch(() => 0);
        await fs.writeFile(target, "");
        const gap = 100 + Math.floor(random() * 2400);
        const until = Date.now() + gap;
        while (Date.now() < until) {
          await sleep(Math.min(250, Math.max(0, until - Date.now())));
          const shown = await page.evaluate(() => document.querySelector("main")?.textContent.trim().length ?? 0).catch(() => before);
          if (before > 0 && shown === 0) problem ??= `the file emptied (${gap} ms before it was written whole) taken: the page shows nothing`;
        }
      }
    } else if (kind === "old" && snapshots.length > 2) {
      next = snapshots[snapshots.length - 1 - Math.floor(random() * Math.min(5, snapshots.length - 1)) - 1];
      // Of the reader's words the page shows that the file holds, those the old copy takes out.
      const shown = await page.evaluate(() => document.querySelector("main").textContent).catch(() => "");
      dropped = typed.filter((word) => md.includes(word) && !next.includes(word) && shown.includes(word));
    }
    if (next === md) return `outside ${kind}: nothing`;
    since = true;
    await fs.writeFile(target, next);
    parses(next, `after a write outside (${kind})`);
    if (dropped.length > 0) {
      counted.dropped += dropped.length;
      // Once the page has heard it: each a card's, or back in the file.
      const until = Date.now() + 12000;
      let left = dropped;
      while (Date.now() < until && left.length > 0) {
        await sleep(300);
        const [cards, file] = [await cardsText(), await read()];
        left = left.filter((word) => !cards.includes(word) && !file.includes(word));
      }
      // An old copy that is a version the page wrote itself less than OWN_FOR (5 s) before, heard before the page heard its
      // newer one (the announcer reads the file once it is quiet: the newer one never told), was taken for the late news of
      // the page's own write until stage P3b; the server's "other" has it asked at once. Should its card still come only
      // after the reader's next commit, that is found (the reader's next words, elsewhere, saved, and asked again) and
      // counted a problem.
      if (left.length > 0) {
        const late = await page.evaluate(() => {
          const hosts = [...document.querySelectorAll("main [contenteditable='true']")].filter((node) => !node.closest("header") && node.getClientRects().length > 0);
          const host = hosts.at(-1);
          if (!host) return false;
          host.focus();
          const range = document.createRange();
          range.selectNodeContents(host);
          range.collapse(false);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          return true;
        });
        if (late) {
          const word = nextWord();
          typed.push(word.trim());
          await touch();
          await page.keyboard.type(word);
          await combo(["Control"], "s");
          const again = Date.now() + 12000;
          while (Date.now() < again && left.length > 0) {
            await sleep(300);
            const [cards, file] = [await cardsText(), await read()];
            left = left.filter((word) => !cards.includes(word) && !file.includes(word));
          }
          if (left.length === 0) problem ??= `an old copy that was the page's own write of a moment before: its card only after the reader's next commit (the server's "other" not heard)`;
        }
      }
      if (left.length > 0) problem ??= `an old copy took the reader's saved words out, and no card holds them: ${left.join(" ")}`;
      if (left.length > 0 && process.env.FUZZ_TRACE) {
        console.log("BEFORE:", JSON.stringify(md), "\nOLD:", JSON.stringify(next), "\nNOW:", JSON.stringify(await read()), "\nSTATE:", await state(), "\nCARDS:", await cardsText());
        console.log("MAIN:", await page.evaluate(() => document.querySelector("main").innerHTML.slice(0, 3000)));
        console.log(traced.join("\n"));
      }
    }
    return `outside ${kind}${dropped.length ? ` (took out ${dropped.join(" ")})` : ""}`;
  };

  // The reader's words in the note's source view (--source): the page saved, left for its source view, a word typed at the end of a
  // worded line there, written; then the page again.
  let sourced = 0;
  let left = false; // a source step went to the source view and back: the pages it left cut their event streams off
  // The page's errors, but for what the browser says of a page left cutting its event stream off (as the page opened anew at the
  // end has), said as late as the next step's or the end's, once a source step left a page.
  const pageErrors = () => t.takeErrors().filter((error) => !(left && /ERR_INCOMPLETE_CHUNKED_ENCODING|ERR_ABORTED/.test(error)));
  const sourceStep = async () => {
    left = true;
    await combo(["Control"], "s");
    await page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")), { timeout: 6000 }).catch(() => {});
    const saved = (await state()) === "saved";
    const before = await read();
    await page.goto(`${address}?view=source`, { waitUntil: "load" });
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(".cm-content")), { timeout: 15000 });
    const gate = await page.waitForFunction(() => document.documentElement.dataset.editGate === "edit", { timeout: 6000 }).then(() => "edit", () => null);
    const gateSaid = gate ?? (await page.evaluate(() => document.documentElement.dataset.editGate ?? "none"));
    let said = `source (${gateSaid})`;
    const back = async () => {
      await page.goto(address, { waitUntil: "load" });
      await t.ready();
    };
    if (gate !== "edit") {
      if (saved) problem ??= `the page saved, its source view may not write: ${gateSaid}`;
      await back();
      return said;
    }
    // A worded line of the file as the source view shows it (its own text: no byte-order mark, \n), the caret at its end.
    const shown = await page.evaluate(() => document.querySelector(".cm-content").cmTile.root.view.state.doc.toString());
    const lines = shown.split("\n");
    const worded = lines.map((line, index) => ({ line, index })).filter(({ line }) => /段\d+/.test(line));
    if (!worded.length) {
      await back();
      return `${said}: no worded line`;
    }
    const { index } = pick(worded);
    const word = ` s${++sourced}z`;
    const at = lines.slice(0, index + 1).join("\n").length;
    await page.evaluate((at) => {
      const view = document.querySelector(".cm-content").cmTile.root.view;
      view.focus();
      view.dispatch({ selection: { anchor: at } });
    }, at);
    await page.keyboard.type(word);
    const expected = before.split("\n").map((line, at) => (at === index ? `${line}${word}` : line)).join("\n");
    const until = Date.now() + 10000;
    let now = await read();
    while (Date.now() < until && now !== expected) {
      await sleep(200);
      now = await read();
    }
    if (now !== expected) problem ??= `the source view's${word} not written as typed:\n    expected: ${JSON.stringify(expected.slice(0, 400))}\n    file:     ${JSON.stringify(now.slice(0, 400))}`;
    else {
      // Every unit the edited line is no part of: its shadow id and bytes as before.
      const [old, fresh] = [await idsOf(before), await idsOf(now)];
      if (old && fresh) {
        const offset = before.split("\n").slice(0, index).join("\n").length + (index > 0 ? 1 : 0);
        const unitsOf = (md, ids) => viewOf(md, ids).units;
        const after = new Map(unitsOf(now, fresh).map((unit) => [unit.id, now.slice(unit.start, unit.end)]));
        for (const unit of unitsOf(before, old)) {
          if (unit.start <= offset + lines[index].length && offset <= unit.end) continue;
          if (after.get(unit.id) !== before.slice(unit.start, unit.end)) problem ??= `a unit the source view's line is no part of lost its id or bytes: ${JSON.stringify(before.slice(unit.start, unit.end).slice(0, 80))}`;
        }
      } else notes.push(`no shadow ids to compare for${word}`);
      said += ` typed${word}`;
    }
    since = true;
    await back();
    const shownBack = await page.evaluate(() => document.querySelector("main")?.textContent ?? "").catch(() => "");
    if (now === expected && !shownBack.includes(word.trim())) problem ??= `the document page opened again does not show the source view's${word}`;
    return said;
  };

  const claimed = new Set(); // the reader's words cards saying a block was deleted outside showed, checked once each
  await into(0.5, false);
  const codes = generator(seed * 6007 + 29);
  let coded = 0;
  const codeStep = async () => {
    let op;
    try {
      op = await unopenedCode(t, codes, {
        word: () => {
          const word = nextWord();
          typed.push(word.trim());
          return word;
        },
        touch,
        unsure: () => { unsure = true; },
      });
    } catch (error) {
      op = `code failed: ${error.message}`;
      await t.ready().catch(() => {}); // a page shown anew meanwhile
    }
    if (op === null) return; // none on the page
    if (op.endsWith("typed in")) coded += 1;
    ops.push(op);
    snapshots.push(await read());
    const errors = pageErrors();
    if (errors.length > 0) problem ??= `a page error after ${op}: ${errors.join(" | ")}`;
  };
  for (let step = 0; step < steps && !problem; step++) {
    if (step === Math.floor(steps / 2)) await codeStep();
    const noting = annotating && random() < 0.2; // --notes: a step of 批注 (one more draw)
    const roll = random();
    let op;
    try {
      if (!(await focused())) await into(random(), false);
      if (noting) {
        op = await noteStep();
      } else if (roll < 0.38) {
        const word = nextWord();
        typed.push(word.trim());
        await touch();
        await page.keyboard.type(word);
        op = `type${word}`;
      } else if (roll < 0.46) {
        await touch();
        await page.keyboard.press("Enter");
        op = "Enter";
      } else if (roll < 0.53) {
        await touch(true);
        await page.keyboard.press("Backspace");
        op = "Backspace";
      } else if (roll < 0.62) {
        await into(random(), random() < 0.5);
        op = "move";
      } else if (roll < 0.66) {
        unsure = true;
        await combo(["Control"], "z");
        op = "undo";
      } else if (roll < 0.68) {
        unsure = true;
        await combo(["Control", "Shift"], "z");
        op = "redo";
      } else if (roll < 0.77) {
        await combo(["Control"], "s");
        await page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")), { timeout: 4000 }).catch(() => {});
        await checkpoint();
        op = "save";
      } else if (roll < 0.85) {
        await sleep(400 + Math.floor(random() * 800));
        if (["saved", "held"].includes(await state())) await checkpoint();
        op = "pause";
      } else if (source && random() < 0.4) {
        await checkpoint();
        op = await sourceStep();
      } else {
        await checkpoint();
        op = await writeOutside();
        await sleep(200 + Math.floor(random() * 1800));
      }
    } catch (error) {
      op = `${op ?? "step"} failed: ${error.message}`;
      // A page shown anew meanwhile (a write it could not take in where it stands): the caret back in it.
      await t.ready().catch(() => {});
    }
    ops.push(op);
    await sleep(40);
    snapshots.push(await read());
    // A card saying a block of the reader's was deleted outside, as it is first seen: the file holds none of its saved
    // words, which went with the block (seed 5, md-fuzz-108's review: a commit that met a write outside the page had not
    // heard was refused as missing, the file's item given the id of the block the commit made; the item stayed in the
    // file, under a card saying it was deleted outside, until the reader's next commit took it out by that id).
    // (Each word once, as a card first shows it: an old copy written later may put the block back.)
    const deleted = await page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.textContent).filter((text) => /这一块已(?:在外部被|被 Agent )删除/.test(text))).catch(() => []);
    for (const text of deleted) {
      // (The file's blocks: not the note of its tables' and pictures' looks at its end, which names a table by its header row's
      // words, 052-md-table-merge, and stays when a write outside deletes the table.)
      const blocksOf = (file) => file.replace(/<!-- gallery\n[\s\S]*?\n-->\n?/g, "");
      const held = (text.match(/r\d+x/g) ?? []).filter((word) => !claimed.has(word) && claimed.add(word) && blocksOf(snapshots.at(-1)).includes(word));
      if (held.length > 0) {
        // FUZZ_TRACE: the commits and revert checks that led to it, and the page's blocks (the 0.5.0 gate's seed 6).
        if (process.env.FUZZ_TRACE && !problem) {
          console.log(await page.evaluate(() => [...document.querySelectorAll("main [data-block-id]")].map((node) => `${node.tagName}#${node.getAttribute("data-block-id")}${node.hasAttribute("data-ge-flag") ? " (flagged)" : ""} ${node.textContent.slice(0, 40)}`).join("\n")).catch((error) => error.message));
          console.log(traced.join("\n"));
        }
        problem ??= `a card says a block of the reader's was deleted outside, and the file holds its words: ${held.join(" ")}\n    card: ${text.slice(0, 120)}`;
      }
    }
    const errors = pageErrors();
    if (errors.length > 0) problem ??= `a page error after step ${step} (${op}): ${errors.join(" | ")}`;
  }

  if (!problem) await codeStep();

  // The end: everything saved or held.
  if (!problem) {
    await combo(["Control"], "s").catch(() => {});
    await page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")) && !document.documentElement.hasAttribute("data-ge-behind"), { timeout: 25000 }).catch(() => {});
    await sleep(2500); // a write heard last, taken in or a card raised
    await page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")) && !document.documentElement.hasAttribute("data-ge-behind"), { timeout: 15000 }).catch(() => {});
    let now = await state();
    const md = await read();
    parses(md, "at the end");
    if (!["saved", "held"].includes(now)) problem ??= `never saved: ${now}`;
    let cards = await cardsText();
    const pageWords = () => page.evaluate(() => {
      const main = document.querySelector("main").cloneNode(true);
      main.querySelectorAll(".ge-conflicts, .ge-conflict, [data-doc-dev], .ge-note-layer").forEach((node) => node.remove());
      return main.textContent;
    });
    const onPage = await pageWords();
    const shown = typed.filter((word) => onPage.includes(word) && !md.includes(word) && !cards.includes(word));
    // Of those, the words a write outside deleted with their block the page was served (deletedWords) while the page holds cards: it
    // takes no write in until the reader has answered every card (autosave.mjs tryPull), and shows such a block on, unflagged,
    // until then (seed 10: a quote deleted outside, its paragraph of the note's holding r3x, saved, and two paragraphs the reader
    // made in it, saved, whose cards that write raised). The writer's choice, as the other fuzzes have it; what is checked of
    // them instead is that they go: every card answered with the file's, the page saved, no card left, those words off the page,
    // and the page as the file's view (below).
    const deleted = now === "held" ? shown.filter((word) => deletedWords.has(word)) : [];
    const missing = shown.filter((word) => !deleted.includes(word));
    if (missing.length > 0) {
      const where = await page.evaluate((word) => {
        const host = [...document.querySelectorAll("main [contenteditable], main [data-block-id]")].reverse().find((node) => node.textContent.includes(word));
        return host ? host.outerHTML.slice(0, 300) : "nowhere";
      }, missing[0]).catch(() => "?");
      problem ??= `words of the reader's on the page in neither the file nor a card (${now}): ${missing.join(" ")}\n    ${missing[0]} in: ${where}`;
    }
    let answeredAll = false; // (what the cards let go of may stand in the list of words not saved: the page is the file's all the same)
    if (!problem && deleted.length > 0) {
      // Each card answered with the file's (a decision may raise another: a block it lets go of committed), one at a time.
      const FILES = ["接受外部的", "用文件里的", "接受删除", "保留外部的", "保留它", "撤销这处改动", "撤销这一块"];
      const answered = [];
      for (let round = 0; round < 30; round++) {
        const said = await page.evaluate((labels) => {
          [...document.querySelectorAll(".ge-conflicts[data-compact] button")].find((button) => button.textContent.includes("逐条查看"))?.click();
          const card = document.querySelector(".ge-conflict");
          if (!card) return null;
          const button = [...card.querySelectorAll("button")].find((each) => labels.includes(each.textContent.trim()));
          if (!button) return { none: card.textContent.slice(0, 120) };
          const said = { text: `${button.textContent.trim()}: ${card.firstChild?.textContent ?? ""}`, count: document.querySelectorAll(".ge-conflict").length };
          button.click();
          return said;
        }, FILES).catch((error) => ({ none: error.message }));
        if (!said) break;
        if (said.none) {
          problem ??= `a card with no answer taking the file's: ${said.none}`;
          break;
        }
        answered.push(said.text);
        await page.waitForFunction((count) => document.querySelectorAll(".ge-conflict").length < count, { timeout: 3000 }, said.count).catch(() => {});
        await sleep(400);
      }
      await page.waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "saved" && !document.documentElement.hasAttribute("data-ge-behind") && document.querySelectorAll(".ge-conflict").length === 0, { timeout: 20000 }).catch(() => {});
      await sleep(1500); // the page taking the file in
      now = await state();
      cards = await cardsText();
      const left = await page.evaluate(() => document.querySelectorAll(".ge-conflict").length).catch(() => "?");
      if (now !== "saved" || left !== 0) problem ??= `every card answered with the file's (${answered.join(" | ")}), the page not saved: ${now}, ${left} card(s) left`;
      else {
        answeredAll = true;
        const after = await pageWords();
        const still = deleted.filter((word) => after.includes(word));
        if (still.length > 0) problem ??= `words a write outside deleted with their block still on the page once every card was answered with the file's: ${still.join(" ")}`;
      }
      notes.push(`${deleted.join(" ")} deleted outside with a block the page was served, shown while the page held cards: gone once ${answered.length} card(s) were answered with the file's`);
    }
    // The shadow ids: never twice, in the table's newest version and on the page served.
    try {
      const table = JSON.parse(await fs.readFile(tableFile, "utf8"));
      for (const entry of table.versions) if (new Set(entry.ids).size !== entry.ids.length) problem ??= `the shadow ids of a version twice: ${entry.hash}`;
    } catch (error) {
      problem ??= `no table of shadow ids: ${error.message}`;
    }
    const before = pageErrors();
    if (before.length > 0) problem ??= `a page error at the end: ${before.join(" | ")}`;
    if (!problem && now === "saved" && (cards.trim() === "" || answeredAll)) {
      const mine = await page.evaluate(shape);
      await page.goto(address, { waitUntil: "load" });
      await t.ready();
      // (The page left cuts its event stream off: the browser says so of its own leaving.)
      t.takeErrors().filter((error) => !/ERR_INCOMPLETE_CHUNKED_ENCODING|ERR_ABORTED/.test(error)).forEach((error) => { problem ??= `a page error on the page opened anew: ${error}`; });
      const theirs = await page.evaluate(shape);
      if (mine !== theirs) problem = `the page differs from the file's view\n    page: ${mine}\n    file: ${theirs}`;
      const ids = await page.evaluate(() => [...document.querySelectorAll("main [data-block-id]")].map((node) => node.getAttribute("data-block-id")));
      if (new Set(ids).size !== ids.length) problem ??= "the page served shows a shadow id twice";
    } else if (!problem) notes.push(`ended ${now}, ${await page.evaluate(() => document.querySelectorAll(".ge-conflict").length).catch(() => "?")} card(s)`);
    const errors = pageErrors();
    if (errors.length > 0) problem ??= `a page error at the end: ${errors.join(" | ")}`;
  }
  if (annotating && !problem) await notesAtEnd();
  if (loads > 0) notes.push(`the page loaded again ${loads} time(s)`);
  notes.push(`${counted.kept} commit spans held to their untouched units' bytes, ${counted.dropped} saved words an old copy took out`);
  notes.push(`${coded} code block(s) no press had opened typed in`);
  if (source) notes.push(`${sourced} word(s) typed in the source view`);
  return { problem, ops, file: (await read()).replace(/\n/g, "⏎"), notes };
}
