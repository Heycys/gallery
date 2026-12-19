import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { alignQuote, tidyLines } from "../../src/shared/annotations.mjs";
import { LOCATE_LIMITS, locateText, samePath, webAlign, webAround, webElementPath, webHint } from "../../src/shared/web-locate.mjs";
import { cleanSelect, webExcerpt, webGlyphs, webMatch } from "../../src/shared/web-notes.mjs";

// The one kernel a plain page's words are found again by (W2;
// src/shared/web-locate.mjs; docs/folders.md "Notes on a plain page"): the frame's script and the server's reading of the file
// both ask it. Its first rule: a place said is never wrong. Checked here by table (two places of the same words with another
// context or the same, with a hint taken where it is asked and without, the words edited, a short quote, Chinese, 5000 places,
// a 2 MB page in time; the assessment's 甲×32 查看详情 乙×32 twice, the plan's 套餐对比 page with a card deleted either way and
// the two made alike; a place slid into another's), and by a property: random pages of repeated words, a random selection, the
// kernel finds it there or says it cannot tell, never another place; and with random edits after, a place it says found is the
// selection's own. Every function is run as the frame runs it too: made again from its source text alone.

const RUNS = Number(process.env.WEB_LOCATE_RUNS || 3000);
const EDIT_RUNS = Number(process.env.WEB_LOCATE_EDIT_RUNS || 3000);

// As the frame carries them: each made again from its source text, in a scope of its own (webAlign beside locateText).
const carried = new Function(`var webAlign = ${webAlign}; var locateText = ${locateText}; var webHint = ${webHint}; var webAround = ${webAround};
  var webElementPath = ${webElementPath}; var samePath = ${samePath}; return { webAlign, locateText, webHint, webAround, webElementPath, samePath };`)();
const kernels = [["module", { locateText, webHint, webAround, webAlign }], ["carried", carried]];

// A selection of `text` from `start` to `end` made a note's anchor as the frame and the host make it: its words, its context,
// its hint (`path` the hint's element path: given by the caller's model).
function anchorOf(kernel, text, start, end, path = null) {
  const glyphs = webGlyphs(text);
  const { prefix, suffix } = kernel.webAround(text, start, end);
  const quote = tidyLines(text.slice(start, end));
  const hint = kernel.webHint(glyphs, start, quote, prefix, suffix);
  return { quote, prefix, suffix, hint: hint && { ...hint, path } };
}
// A seeded random number from 0 to 1 (mulberry32): the same runs each time.
function randomFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
// The hint as told where it was not taken (another version of the page): its numbers alone.
const stale = (anchor) => ({ ...anchor, hint: anchor.hint && { of: anchor.hint.of, rival: anchor.hint.rival, reach: anchor.hint.reach } });

try {
  // ---------- webAlign is alignQuote ----------
  {
    const random = randomFrom(7);
    const word = (length, letters) => Array.from({ length }, () => letters[Math.floor(random() * letters.length)]).join("");
    for (let run = 0; run < 3000; run++) {
      const letters = run % 2 ? "abcab" : "甲乙丙丁的了";
      const needle = word(Math.floor(random() * 25), letters);
      const hay = word(Math.floor(random() * 160), letters);
      assert.deepEqual(webAlign(needle, hay), alignQuote(needle, hay), `webAlign is alignQuote: ${needle} in ${hay}`);
      assert.deepEqual(carried.webAlign(needle, hay), alignQuote(needle, hay), "and as the frame carries it");
    }
  }

  // ---------- webAround cuts the context as cleanSelect and webExcerpt do ----------
  {
    const random = randomFrom(11);
    const pieces = ["字", "词语", " ", "\n", "  ", "\t", "​", "﻿", "。", "a", "Bc"];
    for (let run = 0; run < 2000; run++) {
      const text = Array.from({ length: Math.floor(random() * 200) + 2 }, () => pieces[Math.floor(random() * pieces.length)]).join("");
      const start = Math.floor(random() * (text.length - 1));
      const end = start + 1 + Math.floor(random() * Math.min(20, text.length - start - 1));
      const around = carried.webAround(text, start, end);
      const excerpt = webExcerpt(text, start, end);
      assert.deepEqual([around.prefix, around.suffix], [excerpt.prefix, excerpt.suffix], "webAround is webExcerpt's context");
      const quote = text.slice(start, end);
      if (!quote.replace(/[\s​﻿]/g, "")) continue;
      const clean = cleanSelect({ quote, prefix: text.slice(Math.max(0, start - 256), start), suffix: text.slice(end, end + 256), rects: [[0, 0, 1, 1]], view: { w: 1, h: 1 } });
      if (clean?.quote) assert.deepEqual([around.prefix, around.suffix], [clean.prefix, clean.suffix], "and cleanSelect's");
      const again = cleanSelect({ quote, prefix: around.prefix, suffix: around.suffix, rects: [[0, 0, 1, 1]], view: { w: 1, h: 1 } });
      // Cut once more, the same but for a space at its far end (whitespace is never compared): the frame may send it cut.
      const bare = (words) => words.replace(/\s+/g, "");
      if (again?.quote) assert.deepEqual([bare(again.prefix), bare(again.suffix)], [bare(clean.prefix), bare(clean.suffix)], "cut once more, the same: the frame may say it cut");
    }
  }

  for (const [name, kernel] of kernels) {
    const at = (text, from, to) => kernel.locateText(webGlyphs(text), from, to);
    // ---------- by table ----------
    {
      // Two places of the same words, their contexts not the same: the one the context says.
      const text = "第一段写着一些字。\n另一段的一些字又出现了。";
      const second = text.lastIndexOf("一些字");
      const anchor = anchorOf(kernel, text, second, second + 3);
      assert.deepEqual([anchor.hint.of, anchor.hint.occurrence], [2, 1], `${name}: the hint: of two, the second`);
      const found = at(text, anchor);
      assert.deepEqual([found.state, found.start, found.by, found.occurrence, found.of], ["found", second, "hint", 1, 2], `${name}: two, their contexts not the same, the hint taken here (no path): the second`);
      const taken = at(text, stale(anchor));
      assert.deepEqual([taken.state, taken.start, taken.by], ["found", second, "context"], `${name}: the same with the hint taken elsewhere: by its context`);
      assert.deepEqual([at(text, { quote: anchor.quote, prefix: anchor.prefix, suffix: anchor.suffix }).start], [second], `${name}: and with none`);
      // The same words and the same context twice (the assessment's: 甲×32 查看详情 乙×32, 分隔, again): the second at 102.
      const twice = `${"甲".repeat(32)}查看详情${"乙".repeat(32)}分隔${"甲".repeat(32)}查看详情${"乙".repeat(32)}`;
      const own = twice.lastIndexOf("查看详情");
      assert.equal(own, 102);
      const pathOf = (index) => [["section", index < 70 ? 0 : 1], ["a", 0]];
      const made = anchorOf(kernel, twice, own, own + 4, pathOf(own));
      assert.deepEqual([made.hint.of, made.hint.occurrence, made.hint.rival], [2, 1, 64], `${name}: the hint: the second of two, the other's context as whole`);
      const glyphs = webGlyphs(twice);
      const hintAt = (path) => (start) => kernel === carried ? carried.samePath(pathOf(glyphs.at[start]), path) : samePath(pathOf(glyphs.at[start]), path);
      const there = kernel.locateText(glyphs, made, { hintAt: hintAt(made.hint.path) });
      assert.deepEqual([there.state, there.start, there.by], ["found", 102, "hint"], `${name}: the hint taken here: the second, never the first (32)`);
      const away = kernel.locateText(glyphs, stale(made), { hintAt: hintAt(made.hint.path) });
      assert.deepEqual([away.state, away.count, away.candidates.map((place) => place.start)], ["ambiguous", 2, [32, 102]], `${name}: the hint taken on another version: it cannot tell, both listed`);
      const none = kernel.locateText(glyphs, { quote: made.quote, prefix: made.prefix, suffix: made.suffix }, {});
      assert.deepEqual([none.state, none.count], ["ambiguous", 2], `${name}: no hint: it cannot tell`);
      assert.equal(webMatch(glyphs, made.quote, made.prefix, made.suffix), null, "webMatch: none, never the first");
      const elsewhere = kernel.locateText(glyphs, made, { hintAt: () => false });
      assert.equal(elsewhere.state, "ambiguous", `${name}: the hint's element elsewhere (a script moved it): it cannot tell`);
      const noCheck = kernel.locateText(glyphs, made, {});
      assert.equal(noCheck.state, "ambiguous", `${name}: a path no one can check: it cannot tell`);
      const third = `${twice}分隔${"甲".repeat(32)}查看详情${"乙".repeat(32)}`;
      assert.equal(kernel.locateText(webGlyphs(third), made, { hintAt: () => true }).state, "ambiguous", `${name}: as many places as then no more: it cannot tell`);
      // The words edited a little: moved, where they stood.
      const page = "前面有一些别的字，这是一段相当长的原来的句子，后面还有别的字。";
      const quoteAt = page.indexOf("这是一段相当长的原来的句子");
      const edited = anchorOf(kernel, page, quoteAt, quoteAt + 13);
      const later = page.replace("相当长的原来的", "相当长的新改的");
      const moved = at(later, edited, { fuzzy: true });
      assert.deepEqual([moved.state, later.slice(moved.start, moved.end)], ["moved", "这是一段相当长的新改的句子"], `${name}: edited: moved, the words it became`);
      assert.equal(at(later, edited).state, "lost", `${name}: no alignment asked: lost`);
      assert.equal(at(page.replace("这是一段相当长的原来的句子", "完全不一样了"), edited, { fuzzy: true }).state, "lost", `${name}: rewritten whole: lost`);
      // A short quote: as it is only.
      const short = anchorOf(kernel, page, page.indexOf("别的字"), page.indexOf("别的字") + 3);
      assert.equal(at(page.replace(/别的字/g, "别人的字"), short, { fuzzy: true }).state, "lost", `${name}: under 10 characters: never looked for edited`);
      assert.equal(at(page, short).state, "found", `${name}: and found as it is`);
      // A page of more than 5000 places of the words: it cannot tell (never one of the first 5000).
      const many = "数".repeat(LOCATE_LIMITS.hits + 10);
      assert.deepEqual([at(many, { quote: "数", prefix: "", suffix: "" }).state], ["ambiguous"], `${name}: past 5000 places: it cannot tell`);
      assert.equal(kernel.webHint(webGlyphs(many), 3, "数", "数数数", "数数数"), null, `${name}: nor is a hint taken`);
      // No context, several places: no guess.
      assert.equal(at("甲乙甲乙", { quote: "甲", prefix: "", suffix: "" }).state, "ambiguous", `${name}: no context, several: it cannot tell`);
      assert.equal(at("甲乙", { quote: "甲", prefix: "", suffix: "" }).state, "found", `${name}: no context, once: found`);
      assert.equal(at("别处的一些字", { quote: "一些字", prefix: "完全", suffix: "不同" }).state, "lost", `${name}: short, once, its context nowhere: gone`);
      assert.equal(at("", { quote: "字", prefix: "", suffix: "" }).state, "lost");
      assert.equal(at("字", { quote: "   ", prefix: "", suffix: "" }).state, "lost");
    }

    // ---------- the plan's page (4.0): 两张卡片里一样的「查看详情」 ----------
    {
      const card = (name, price, words, link) => `<section><h2>${name}</h2><p>${price}</p><p>${words}</p><a>${link}</a></section>\n`;
      const basic = card("基础版", "¥99/月", "适合个人，五万字以内。", "查看详情");
      const pro = card("专业版", "¥299/月", "适合团队，预算五万元。", "查看详情");
      const textOf = (html) => new JSDOM(`<body><h1>套餐对比</h1>\n${html}</body>`).window.document.body.textContent;
      const page = textOf(basic + pro);
      const own = page.lastIndexOf("查看详情");
      const note = anchorOf(kernel, page, own, own + 4);
      assert.equal(note.hint.reach, -1, `${name}: the second card's link: no other place's context agrees 3 characters on a side`);
      const where = (html, anchor = stale(note)) => {
        const text = textOf(html);
        const found = kernel.locateText(webGlyphs(text), anchor, { fuzzy: true });
        return found.state === "found" ? `found:${text.slice(0, found.start).includes("专业版") ? "pro" : "basic"}` : found.state;
      };
      assert.equal(where(basic + pro, note), "found:pro", `${name}: shown again: the second card's`);
      assert.equal(where(pro), "found:pro", `${name}: the first card deleted outside: still the one it was on`);
      assert.equal(where(basic), "lost", `${name}: its own card deleted: lost, never the other card's link`);
      assert.equal(where(pro + basic), "found:pro", `${name}: the cards swapped: the one it was on`);
      const alike = `<p>${note.prefix}</p><a>查看详情</a>\n<hr><p>${note.prefix}</p><a>查看详情</a>`;
      assert.equal(where(alike), "ambiguous", `${name}: two made alike (its context around both): it cannot tell`);
    }

    // ---------- a place slid into another's: [A][X][Y][B], X and Y the same block, X deleted ----------
    {
      const block = "查看详情，后面是一样的一整段字，足够长足够长足够长足够长。";
      const text = `前面的一段。\n${block}\n${block}\n后面的一段。`;
      const own = text.indexOf("查看详情");
      const note = anchorOf(kernel, text, own, own + 4);
      assert.ok(note.hint.reach > note.hint.rival, `${name}: the other place's right side agreeing: it could slide in`);
      const unchanged = kernel.locateText(webGlyphs(text), stale(note));
      assert.deepEqual([unchanged.state, unchanged.start], ["found", own], `${name}: on another version, its context whole: its own`);
      const slid = `前面的一段。\n${block}\n后面的一段。`;
      assert.notEqual(kernel.locateText(webGlyphs(slid), stale(note), { fuzzy: true }).state, "found", `${name}: X deleted: the one left (its left the note's now, its right much of it) is never said to be it`);
      const edged = `前面的一段。\n${block}改了一点\n${block}\n后面的一段。`;
      assert.notEqual(kernel.locateText(webGlyphs(edged), stale(note), { fuzzy: true }).state, "found", `${name}: X's right side edited: not found by what the slid one could have`);
      assert.equal(kernel.locateText(webGlyphs(text), note, { hintAt: () => true }).state, "found", `${name}: where the hint was taken: found`);
    }
  }

  // ---------- an element's path in a page ----------
  {
    const { document } = new JSDOM(`<body><section><p>一</p></section><section><p>二</p><p>三 <strong>四</strong></p></section><my-card><b>五</b></my-card></body>`).window;
    const strong = document.querySelector("strong");
    assert.deepEqual(carried.webElementPath(strong), [["section", 1], ["p", 1], ["strong", 0]]);
    assert.deepEqual(webElementPath(document.body), []);
    assert.deepEqual(webElementPath(document.querySelector("b")), [["my-card", 0], ["b", 0]]);
    let deep = document.body;
    for (let index = 0; index < 70; index++) deep = deep.appendChild(document.createElement("div"));
    assert.equal(webElementPath(deep), null, "past 64 steps: none");
    assert.equal(samePath([["a", 0]], [["a", 0]]), true);
    assert.equal(samePath([["a", 0]], [["a", 1]]), false);
    assert.equal(samePath(null, []), false);
  }

  // ---------- 2 MB, in time ----------
  {
    const parts = [];
    let size = 0;
    for (let index = 0; size < 2_000_000; index++) {
      const line = `第${index % 97}段：查看详情 适合团队，预算五万元。查看详情 ${index % 13 === 0 ? "价格" : "说明"}在这里。\n`;
      parts.push(line);
      size += line.length;
    }
    const text = `${parts.join("")}这里是最后的一句，只此一处，后面再没有了。`;
    const glyphs = webGlyphs(text);
    const own = text.indexOf("只此一处");
    const note = anchorOf(carried, text, own, own + 4);
    const times = [];
    for (let run = 0; run < 3; run++) {
      const from = performance.now();
      const found = carried.locateText(glyphs, stale(note), { fuzzy: true });
      times.push(performance.now() - from);
      assert.deepEqual([found.state, found.start], ["found", own]);
    }
    const dense = text.indexOf("查看详情", 1_000_000);
    const crowd = anchorOf(carried, text, dense, dense + 4);
    const crowded = [];
    for (let run = 0; run < 3; run++) {
      const from = performance.now();
      const found = carried.locateText(glyphs, stale(crowd), { fuzzy: true });
      crowded.push(performance.now() - from);
      assert.ok(found.state !== "found" || found.start === dense, "a quote of thousands of places: never another");
    }
    const lost = { quote: "这一句从来没有出现在这个页面里面过", prefix: "第3段：", suffix: "在这里。" };
    const looking = [];
    for (let run = 0; run < 3; run++) {
      const from = performance.now();
      assert.equal(carried.locateText(glyphs, lost, { fuzzy: true }).state, "lost");
      looking.push(performance.now() - from);
    }
    console.log(`web-locate: a 2 MB page (${text.length} characters): found once in ${Math.min(...times).toFixed(1)} ms, among thousands in ${Math.min(...crowded).toFixed(1)} ms, edited words looked for and lost in ${Math.min(...looking).toFixed(1)} ms`);
    assert.ok(Math.min(...times) < 200 && Math.min(...crowded) < 200, `a 2 MB page within 200 ms: ${times} ${crowded}`);
    assert.ok(Math.min(...looking) < 400, `edited words looked for in a 2 MB page within its budget: ${looking}`);
  }

  // ---------- the property: never a wrong place ----------
  {
    const random = randomFrom(Number(process.env.WEB_LOCATE_SEED || 20261214));
    const pick = (list) => list[Math.floor(random() * list.length)];
    const PHRASES = ["查看详情", "适合团队", "预算五万元", "。", "专业版", "基础版", "¥99/月", "甲甲", "乙", "了解更多", "，", "价格", "说明在这里", "a", "bc"];
    const TAGS = ["p", "li", "h2", "a"];
    const makeBlock = () => ({ tag: pick(TAGS), text: Array.from({ length: 1 + Math.floor(random() * 6) }, () => pick(PHRASES)).join(random() < 0.3 ? " " : "") });
    // A page of blocks, a line each; an element's path is its block's tag and how many earlier blocks have that tag.
    const pageOf = (blocks) => {
      let text = "";
      const ranges = [];
      const count = {};
      for (const block of blocks) {
        const index = count[block.tag] ?? 0;
        count[block.tag] = index + 1;
        ranges.push({ block, start: text.length, end: text.length + block.text.length, path: [[block.tag, index]] });
        text += `${block.text}\n`;
      }
      return { text, ranges, glyphs: webGlyphs(text) };
    };
    const pathAt = (page, index) => page.ranges.find((range) => index >= range.start && index < range.end)?.path ?? null;
    const hintAtOf = (page, path) => (start) => samePath(pathAt(page, page.glyphs.at[start]), path);
    const stats = { found: 0, hint: 0, ambiguous: 0, lost: 0, moved: 0, examples: [], edited: { held: 0, found: 0, alike: 0, better: 0, followed: 0, other: 0, ambiguous: 0, lost: 0, moved: 0, movedRight: 0, movedElsewhere: 0 } };
    const made = (blocks) => {
      // Duplicates are common: some blocks copied whole.
      for (let index = 0; index < blocks.length; index++) if (random() < 0.35 && index > 0) blocks[index] = { ...pick(blocks.slice(0, index)) };
      return blocks;
    };
    // Every other page made of a few short blocks repeated (cards, rows, a list's items): their contexts the same far around.
    const repeated = () => {
      const motif = Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({ tag: pick(TAGS), text: Array.from({ length: 1 + Math.floor(random() * 2) }, () => pick(PHRASES)).join("") }));
      const blocks = [];
      for (let times = 2 + Math.floor(random() * 5); times > 0; times--) {
        for (const block of motif) blocks.push({ ...block });
        if (random() < 0.3) blocks.push(makeBlock());
      }
      return blocks;
    };
    const pageBlocks = (run) => (run % 2 ? repeated() : made(Array.from({ length: 2 + Math.floor(random() * 12) }, makeBlock)));
    const select = (page) => {
      for (let tries = 0; tries < 20; tries++) {
        const range = pick(page.ranges);
        if (range.block.text.length < 1) continue;
        const from = Math.floor(random() * range.block.text.length);
        const to = Math.min(range.block.text.length, from + 1 + Math.floor(random() * (random() < 0.4 ? 24 : 6)));
        if (!range.block.text.slice(from, to).replace(/\s/g, "")) continue;
        return { range, start: range.start + from, end: range.start + to };
      }
      return null;
    };
    const firstGlyph = (page, start) => page.glyphs.at.find((index) => index >= start);
    for (let run = 0; run < RUNS; run++) {
      const blocks = pageBlocks(run);
      const page = pageOf(blocks);
      const chosen = select(page);
      if (!chosen) continue;
      const note = anchorOf(carried, page.text, chosen.start, chosen.end, chosen.range.path);
      const own = firstGlyph(page, chosen.start);
      for (const [anchor, how] of [[note, "where its hint was taken"], [stale(note), "its hint taken elsewhere"], [{ quote: note.quote, prefix: note.prefix, suffix: note.suffix }, "no hint"]]) {
        const found = carried.locateText(page.glyphs, anchor, { fuzzy: true, hintAt: hintAtOf(page, note.hint?.path) });
        const where = `run ${run} (${how}): ${JSON.stringify(page.text)} ${chosen.start}-${chosen.end} ${JSON.stringify(anchor)} -> ${JSON.stringify(found)}`;
        assert.notEqual(found.state, "moved", `the page as it was: never moved: ${where}`);
        assert.notEqual(found.state, "lost", `the page as it was: never lost: ${where}`);
        if (found.state === "found") assert.equal(found.start, own, `found: the selection's own place, never another: ${where}`);
        else assert.ok(found.candidates.some((place) => place.start === own) || found.count > LOCATE_LIMITS.candidates, `it cannot tell: its own place among those listed: ${where}`);
        if (how === "where its hint was taken" && note.hint) assert.equal(found.state, "found", `where its hint was taken: always found: ${where}`);
        stats[found.state] += 1;
        if (found.by === "hint") stats.hint += 1;
      }
    }
    // Edited after (another version: the hint's numbers alone): blocks deleted, copied in, changed, moved, the selection's own
    // changed around its words, in them, or deleted. Where its words still read as they read, it finds them or cannot tell.
    for (let run = 0; run < EDIT_RUNS; run++) {
      const blocks = pageBlocks(run).map((block, index) => ({ ...block, id: index }));
      const page = pageOf(blocks);
      const chosen = select(page);
      if (!chosen) continue;
      const note = stale(anchorOf(carried, page.text, chosen.start, chosen.end, chosen.range.path));
      const ownBlock = chosen.range.block;
      const offset = chosen.start - chosen.range.start;
      const length = chosen.end - chosen.start;
      const words = ownBlock.text.slice(offset, offset + length);
      let next = blocks.map((block) => (block.id === ownBlock.id ? { ...block, at: offset } : { ...block }));
      const edits = 1 + Math.floor(random() * 3);
      for (let step = 0; step < edits; step++) {
        const kind = random();
        const index = Math.floor(random() * next.length);
        if (kind < 0.3 && next.length > 1) next.splice(index, 1);
        else if (kind < 0.55) next.splice(Math.floor(random() * (next.length + 1)), 0, { ...pick(next), id: `copy${step}` });
        else if (kind < 0.8) {
          const block = next[index];
          if (block.id === ownBlock.id) {
            // Around its words (they stay as they are, `at` where they start now), or in them.
            const before = pick(PHRASES);
            if (random() < 0.5) next[index] = { ...block, text: `${before}${block.text}${pick(PHRASES)}`, at: block.at + before.length };
            else next[index] = { ...block, text: `${block.text.slice(0, block.at)}${before}${block.text.slice(block.at + Math.max(1, length - 1))}` };
          } else next[index] = { ...block, text: makeBlock().text };
        } else if (next.length > 1) {
          const [moved] = next.splice(index, 1);
          next.splice(Math.floor(random() * (next.length + 1)), 0, moved);
        }
      }
      // Where the selection's words are now: in its block (the same id), unless they were changed, the block deleted or copied.
      const after = pageOf(next);
      let right = null;
      const mine = after.ranges.filter((range) => range.block.id === ownBlock.id);
      if (mine.length === 1 && mine[0].block.text.slice(mine[0].block.at, mine[0].block.at + length) === words) right = firstGlyph(after, mine[0].start + mine[0].block.at);
      const found = carried.locateText(after.glyphs, note, { fuzzy: true, hintAt: () => false });
      const where = `edited run ${run}: ${JSON.stringify(page.text)} -> ${JSON.stringify(after.text)} ${chosen.start}-${chosen.end} ${JSON.stringify(note)} -> ${JSON.stringify(found)}`;
      // Its block's twins beside it (the same words, one after another): which of them is the selection's own no page can tell
      // (a copy put right after it is a copy put right before it), the same place in any of them is its own.
      const twins = new Set(right === null ? [] : [right]);
      if (right !== null) {
        const index = after.ranges.indexOf(mine[0]);
        for (const step of [-1, 1]) {
          for (let other = index + step; after.ranges[other]?.block.text === mine[0].block.text; other += step) twins.add(firstGlyph(after, after.ranges[other].start + mine[0].block.at));
        }
      }
      const squash = (value) => value.replace(/[\s\u200b\ufeff]+/g, "");
      const [quote, before, behind] = [squash(note.quote), squash(note.prefix), squash(note.suffix)];
      const agree = (index) => {
        const hay = after.glyphs.hay;
        const g = after.glyphs.at.indexOf(index);
        let left = 0;
        while (left < before.length && left < g && before[before.length - 1 - left] === hay[g - 1 - left]) left++;
        let rightSide = 0;
        while (rightSide < behind.length && behind[rightSide] === hay[g + quote.length + rightSide]) rightSide++;
        return { left, right: rightSide, whole: left === before.length && rightSide === behind.length };
      };
      // Held: where the selection's words are still there and read as they read (their context whole on both sides), the
      // kernel finds them (or a twin of theirs) or says it cannot tell with them listed: never another place, never lost.
      if (right !== null && agree(right).whole) {
        const listed = found.state === "ambiguous" && (found.candidates.some((place) => twins.has(place.start)) || found.count > LOCATE_LIMITS.candidates);
        assert.ok((found.state === "found" && twins.has(found.start)) || listed, `its words as they read: found there or it cannot tell, never another: ${where}`);
        stats.edited.held += 1;
      } else if (found.state === "found" && !twins.has(found.start)) {
        // Elsewhere where the page changed around the selection's words (or they are gone): which place is "theirs" the text
        // no longer settles (a block deleted beside its twin reads as the twin deleted), so counted by what the place is: one
        // that reads wholly as the note's did, one reading more like it than theirs does now on both sides, the words that were
        // at one place followed to the one place they are now, or another (its context agreeing more than any other place's).
        const there = agree(found.start);
        const mineNow = right === null ? null : agree(right);
        const kind = there.whole ? "alike" : mineNow && there.left >= mineNow.left && there.right >= mineNow.right ? "better" : !(note.hint?.of > 1) ? "followed" : "other";
        stats.edited[kind] += 1;
        if (kind === "other" && stats.examples.length < Number(process.env.WEB_LOCATE_EXAMPLES || 0)) stats.examples.push(`${where} own ${right} ${JSON.stringify(mineNow)} there ${JSON.stringify(there)}`);
      }
      stats.edited[found.state] += 1;
      if (found.state === "moved") {
        const block = after.ranges.find((range) => found.start >= range.start && found.start < range.end);
        if (block?.block.id === ownBlock.id) stats.edited.movedRight += 1;
        else stats.edited.movedElsewhere += 1;
      }
    }
    for (const example of stats.examples) console.log(example);
    delete stats.examples;
    console.log(`web-locate: the property, ${RUNS} pages as they were (three ways each) and ${EDIT_RUNS} edited: ${JSON.stringify(stats)}`);
    assert.ok(stats.found > RUNS && stats.ambiguous > 0 && stats.hint > 0, "both found and told apart by the hint, and some it cannot tell");
    // Elsewhere where the page changed around the selection's words or took them away, and another place came to read more like
    // the note than any did as it was made (the generator's few phrases make that often): rare.
    assert.ok(stats.edited.other <= EDIT_RUNS / 200, `another place found for words gone: ${stats.edited.other} of ${EDIT_RUNS}`);
  }
  console.log("web-locate: ok");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
