// Reproductions of the review of 2026-12-04 (branch review/1204): the revert check, the cards for what an Agent's
// write put back, the pull's placing and the editor changes merged that day. Each scenario fails on 5f02e7a6; the
// expectation each checks is the reader's words kept on the page, in the file, on a card or in the list of what the
// page could not put back, never gone without a word (or, for the editor's own changes, the page and the file as a
// load makes them). Spread into scenarios.mjs. `REVIEW_DEBUG=1` prints the revert check's questions and answers.

// The report's page written anew: its title and `body`, no script of its own.
const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

const mark = (t) => t.page.evaluate(() => { window.__notReloaded = true; });
const cardsOf = (t) => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((node) => node.textContent).join(" | "));
// The conflicts panel (cards or its bar) and the list of what the page could not put back, as text.
const panelsOf = (t) => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflicts:not([hidden]), .ge-panel")].map((node) => node.textContent).join(" | "));
const mainOf = (text) => text.match(/<main[\s\S]*<\/main>/)?.[0] ?? text;

// The revert check's questions and answers on the console (REVIEW_DEBUG=1).
const debugChecks = (t) => {
  if (!process.env.REVIEW_DEBUG) return;
  t.page.on("response", async (response) => {
    if (!response.url().includes("/edit/reverted")) return;
    console.log("  REQ", response.request().postData()?.slice(0, 1200));
    console.log("  ANS", (await response.text().catch(() => "")).slice(0, 600));
  });
};

// A card's button by its label, on the card holding `within` (any card without).
async function clickConflict(t, label, within = null) {
  await t.page.waitForFunction((label, within) => [...document.querySelectorAll(".ge-conflict")].some((card) => (!within || card.textContent.includes(within)) && [...card.querySelectorAll("button")].some((node) => node.textContent === label && !node.disabled)), { timeout: 10000 }, label, within);
  await t.page.evaluate((label, within) => {
    const card = [...document.querySelectorAll(".ge-conflict")].find((node) => (!within || node.textContent.includes(within)) && [...node.querySelectorAll("button")].some((button) => button.textContent === label));
    [...card.querySelectorAll("button")].find((node) => node.textContent === label).click();
  }, label, within);
  await t.sleep(300);
}

async function clickControl(t, selector) {
  await t.page.waitForSelector(selector, { visible: true, timeout: 5000 });
  const box = await t.page.$eval(selector, (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  await t.page.mouse.click(box.x, box.y);
  await t.sleep(200);
}

// A point at the first (or, `after`, the last) character of `words` in the text block holding them.
const spot = (t, words, after = false) => t.page.evaluate((words, after) => {
  const node = [...document.querySelectorAll("main [data-ge-block], main [data-ge-new]")].find((each) => each.textContent.includes(words));
  if (!after) node.scrollIntoView({ block: "center" });
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let found;
  while ((found = walker.nextNode()) && !found.data.includes(words));
  const at = found.data.indexOf(words) + (after ? words.length - 1 : 0);
  const range = document.createRange();
  range.setStart(found, at);
  range.setEnd(found, at + 1);
  const rect = range.getBoundingClientRect();
  return { x: after ? rect.right - 1 : rect.left + 1, y: rect.top + rect.height / 2 };
}, words, after);

// Text selected with the mouse from the first character of `from` to the last of `to`, then the format bar's turn
// row and `type` (代码块, 公式块).
async function turnAcross(t, from, to, type) {
  const a = await spot(t, from);
  const b = await spot(t, to, true);
  await t.page.mouse.move(a.x, a.y);
  await t.page.mouse.down();
  await t.page.mouse.move(b.x, b.y, { steps: 12 });
  await t.page.mouse.up();
  await t.sleep(300);
  await clickControl(t, ".ge-format .ge-format-turn");
  await clickControl(t, `.ge-format-sub .ge-type[aria-label="${type}"]`);
  await t.settle();
}

// Whether `words` survive somewhere the reader can find them: the page, the file, a card, or the list.
async function keptSomewhere(t, words) {
  const [file, blocks, cards, panels] = [await t.read(), await t.blocks(), await cardsOf(t), await panelsOf(t)];
  return { ok: file.includes(words) || blocks.some((line) => line.includes(words)) || cards.includes(words) || panels.includes(words), file: mainOf(file), blocks, cards, panels };
}

// Three paragraphs with ids, as a document has them from its first version on.
const THREE = '<p data-block-id="rv000001">甲段原文。</p>\n    <p data-block-id="rv000002">乙段原文。</p>\n    <p data-block-id="rv000003">丙段原文。</p>';

export const review1204Scenarios = {
  // R1 (81f3228e `seen`, with the lapse of a block's card): the reader makes a paragraph (saved); an Agent's tool writes
  // back its copy from before (a card: the write took the block out); the reader, before deciding, types on in
  // another paragraph, which is saved. That commit's answer asks the revert check again: the text it just committed
  // is in the file as committed, after the block was made (keptAt >= at), so the block counts as seen by the write
  // and replaced; its card lapses as 接受 Agent 的 would, the block goes from the page, nothing is listed.
  async reviewTypingLapsesMadeCard(t) {
    await t.agentEdit(pageOf("回退", THREE));
    await t.open();
    await mark(t);
    debugChecks(t);
    const old = await t.read();
    await t.caret("甲段原文。", { where: "end" });
    await t.press("Enter");
    await t.type("读者新写的一段。");
    await t.settle();
    t.check((await t.read()).includes("读者新写的一段。"), "the new block is saved");
    await t.agentEdit(() => old); // the Agent's tool writes back what it read before
    await t.page.waitForSelector(".ge-conflict", { timeout: 10000 }).catch(() => {});
    t.check((await cardsOf(t)).includes("读者新写的一段"), "a card: the write took out the reader's new block", await cardsOf(t));
    // The reader goes on typing elsewhere before answering the card.
    await t.caret("丙段原文。", { where: "end" });
    await t.type("续写");
    await t.settle("held").catch(() => {});
    await t.sleep(2500);
    const kept = await keptSomewhere(t, "读者新写的一段");
    t.check(kept.ok, "the block's words are still on the page, in the file, on a card or listed", JSON.stringify(kept));
  },

  // R2 (81f3228e `seen`, the same lapse): the reader makes two paragraphs (two commits); an Agent's tool writes back its
  // copy from before (two cards). The reader answers 恢复我的 on the second card alone: that block is made again by a
  // commit, so the file holds a block the page made after the first was made, and the first's card lapses, the block
  // gone from the page, nothing listed.
  async reviewRestoreOneLapsesOther(t) {
    await t.agentEdit(pageOf("回退", THREE));
    await t.open();
    await mark(t);
    debugChecks(t);
    const old = await t.read();
    await t.caret("甲段原文。", { where: "end" });
    await t.press("Enter");
    await t.type("读者的第一段。");
    await t.settle();
    await t.caret("乙段原文。", { where: "end" });
    await t.press("Enter");
    await t.type("读者的第二段。");
    await t.settle();
    await t.agentEdit(() => old);
    await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length >= 2, { timeout: 10000 }).catch(() => {});
    const both = await cardsOf(t);
    t.check(both.includes("读者的第一段") && both.includes("读者的第二段"), "two cards, one for each block taken out", both);
    await clickConflict(t, "恢复我的", "读者的第二段");
    await t.settle("held").catch(() => {});
    await t.sleep(2500);
    t.check((await t.read()).includes("读者的第二段。"), "恢复我的 made the second block again", mainOf(await t.read()));
    const kept = await keptSomewhere(t, "读者的第一段");
    t.check(kept.ok, "the first block's words are still on the page, on its card or listed", JSON.stringify(kept));
  },

  // R3 (81f3228e `keptAt`): the reader makes a paragraph (saved), then types two characters in another paragraph and
  // deletes them (each saved: that text is as it was, its journal keeping the step between). An Agent's tool writes
  // back its copy from before the block was made: the other paragraph holds "as committed" (committed after the block
  // was made), so the write is taken for one that saw the block: no card, the block goes, nothing listed.
  async reviewErasedTypingHidesMadeRevert(t) {
    await t.agentEdit(pageOf("回退", THREE));
    await t.open();
    await mark(t);
    debugChecks(t);
    const old = await t.read();
    await t.caret("甲段原文。", { where: "end" });
    await t.press("Enter");
    await t.type("读者新写的一段。");
    await t.settle();
    await t.caret("丙段原文。", { where: "end" });
    await t.type("草稿");
    await t.settle();
    await t.press("Backspace", 2);
    await t.settle();
    t.check((await t.read()).includes("读者新写的一段。") && (await t.read()).includes("丙段原文。</p>"), "the block saved, the other paragraph as it was", mainOf(await t.read()));
    await t.agentEdit(() => old);
    await t.page.waitForSelector(".ge-conflict, .ge-panel", { timeout: 8000 }).catch(() => {});
    await t.sleep(1500);
    const kept = await keptSomewhere(t, "读者新写的一段");
    t.check(kept.ok, "written back from before the block was made: a card or the list, never gone without a word", JSON.stringify(kept));
  },

  // R4 (6ef9e5d1 `shape`): the reader turns a paragraph into a heading 2 ("## ") and then rewords it (saved: the text's
  // shape is "h2"). An Agent's tool writes back its copy from before: the paragraph with its old words. The file's
  // block is a "p", not the "h2" the text was committed in, so it is taken for the writer's change of the block: no
  // card, the reader's heading and words gone without a word (a card before 6ef9e5d1: the words are as they were).
  async reviewConvertedThenTypedRevert(t) {
    await t.agentEdit(pageOf("回退", THREE));
    await t.open();
    await mark(t);
    debugChecks(t);
    const old = await t.read();
    await t.caret("乙段原文。", { where: "start" });
    await t.type("## ");
    await t.settle();
    t.check(/<h2[^>]*>乙段原文。<\/h2>/.test(await t.read()), "turned into a heading 2, saved", mainOf(await t.read()));
    await t.caret("乙段原文。", { where: "end" });
    await t.type("读者补充");
    await t.settle();
    t.check((await t.read()).includes("乙段原文。读者补充"), "the heading's new words are saved", mainOf(await t.read()));
    await t.agentEdit(() => old);
    await t.page.waitForSelector(".ge-conflict, .ge-panel", { timeout: 8000 }).catch(() => {});
    await t.sleep(1500);
    const kept = await keptSomewhere(t, "读者补充");
    t.check(kept.ok, "written back from before: the reader's words on a card or listed, never gone without a word", JSON.stringify(kept));
  },

  // R5 (7c86c989 `fading` + `kept`): the reader rewords a paragraph (saved); an Agent's tool writes back its copy from
  // before (a card: the text put back). While the card stands the reader types at the start of that paragraph: the
  // commit merges their new character with the file's words (the Agent's taking out of theirs merged in), the file
  // then holds what that commit wrote, `kept`, and the card is withdrawn with nothing said. The reader's first words
  // are on the card no more, nor listed, nor anywhere.
  async reviewMergeWithdrawsTextCard(t) {
    await t.agentEdit(pageOf("回退", THREE));
    await t.open();
    await mark(t);
    debugChecks(t);
    const old = await t.read();
    await t.caret("乙段原文。", { where: "end" });
    await t.type("读者改");
    await t.settle();
    await t.agentEdit(() => old);
    await t.page.waitForSelector(".ge-conflict", { timeout: 10000 }).catch(() => {});
    t.check((await cardsOf(t)).includes("乙段原文。读者改"), "a card: the reader's words put back", await cardsOf(t));
    await t.caret("乙段原文。", { where: "start" });
    await t.type("再");
    await t.settle("held").catch(() => {});
    await t.sleep(2500);
    const kept = await keptSomewhere(t, "读者改");
    t.check(kept.ok, "the reader's words put back are still on the card, listed or in the block", JSON.stringify(kept));
  },

  // R9 (7c86c989 `fading`: commits.unjournal): the reader rewords a paragraph (saved); an Agent's tool writes back its
  // copy from before (a card); then writes the reader's words back with a change of its own elsewhere (the card goes,
  // nothing said: right, the file holds them), and then its old copy once more. The withdrawn card took the text out of the journal (unjournal, as
  // 接受 Agent 的 does), so the third write puts the reader's words back with no card and nothing listed.
  async reviewWithdrawnCardForgetsText(t) {
    await t.agentEdit(pageOf("回退", THREE));
    await t.open();
    await mark(t);
    debugChecks(t);
    const old = await t.read();
    await t.caret("乙段原文。", { where: "end" });
    await t.type("读者改");
    await t.settle();
    const mine = await t.read();
    await t.agentEdit(() => old);
    await t.page.waitForSelector(".ge-conflict", { timeout: 10000 }).catch(() => {});
    t.check((await cardsOf(t)).includes("乙段原文。读者改"), "a card: the reader's words put back", await cardsOf(t));
    let shown = t.reloaded();
    await t.agentEdit(() => mine.replace("丙段原文。", "丙段原文（Agent 改）。")); // the Agent's tool writes the reader's version back, a word of its own elsewhere
    await shown.catch(() => {});
    await t.sleep(800);
    t.check((await cardsOf(t)) === "" && (await t.blocks()).includes("P:乙段原文。读者改"), "the file holds the reader's words again: the card goes, the page shows them", `${await cardsOf(t)} / ${JSON.stringify(await t.blocks())}`);
    await t.agentEdit(() => old); // and its old copy once more
    await t.page.waitForSelector(".ge-conflict, .ge-panel", { timeout: 8000 }).catch(() => {});
    await t.sleep(1500);
    const kept = await keptSomewhere(t, "读者改");
    t.check(kept.ok, "put back again: a card or the list, never gone without a word", JSON.stringify(kept));
  },

  // R6 (24b5b228 `ahead`): the header holds the title alone (on lines of its own, as the starter writes it); one write
  // of the Agent's puts in the page's icon above the title and a paragraph under it. Taken in where the page stands,
  // the icon goes before the title (ahead) and the paragraph right after the icon (cursor.after): the page shows icon,
  // paragraph, title; a load shows icon, title, paragraph.
  async reviewHeaderIconAndLine(t) {
    await t.agentEdit((text) => pageOf("页眉", THREE)(text).replace('<header class="doc-header"><h1 class="doc-title">页眉</h1></header>', '<header class="doc-header">\n      <h1 class="doc-title">页眉</h1>\n    </header>'));
    await t.open();
    const order = () => t.page.evaluate(() => [...document.querySelector("main .doc-header").children].filter((node) => !node.hasAttribute("data-doc-dev") && node.getClientRects().length > 0).map((node) => node.localName === "h1" ? "title" : node.matches(".doc-icon") ? "icon" : node.localName).join("|"));
    const shown = t.reloaded();
    await t.agentEdit((text) => text.replace('<header class="doc-header">\n      <h1 class="doc-title">页眉</h1>', '<header class="doc-header">\n      <div class="doc-icon">🎯</div>\n      <h1 class="doc-title">页眉</h1>\n      <p>页眉下的一句说明。</p>'));
    await shown;
    const pulled = await order();
    const how = t.lastShown;
    await t.open();
    const loaded = await order();
    t.check(loaded === 'icon|title|p' && pulled.indexOf('p') > pulled.indexOf('title'), `taken in (${how}): the paragraph under the title, as the file and a load have it`, JSON.stringify({ pulled, loaded }));
  },

  // R6b (the review's reading of 24b5b228, run on the fix): the header holds the title and a paragraph under it; a write puts
  // the page's icon in. Taken in where the page stands, the icon went before the header's first unit, the paragraph, under
  // the title; a load shows it above the title.
  async reviewHeaderLineThenIcon(t) {
    await t.agentEdit((text) => pageOf("页眉", THREE)(text).replace('<header class="doc-header"><h1 class="doc-title">页眉</h1></header>', '<header class="doc-header">\n      <h1 class="doc-title">页眉</h1>\n      <p>页眉下的一句说明。</p>\n    </header>'));
    await t.open();
    const order = () => t.page.evaluate(() => [...document.querySelector("main .doc-header").children].filter((node) => !node.hasAttribute("data-doc-dev") && node.getClientRects().length > 0).map((node) => node.localName === "h1" ? "title" : node.matches(".doc-icon") ? "icon" : node.localName).join("|"));
    t.check((await order()) === "title|p", "the header: the title and its paragraph", await order());
    const shown = t.reloaded();
    await t.agentEdit((text) => text.replace('<header class="doc-header">\n      <h1 class="doc-title">页眉</h1>', '<header class="doc-header">\n      <div class="doc-icon">🎯</div>\n      <h1 class="doc-title">页眉</h1>'));
    await shown;
    const pulled = await order();
    const how = t.lastShown;
    await t.open();
    const loaded = await order();
    t.check(loaded === "icon|title|p" && pulled === loaded, `taken in (${how}): the icon above the title, as the file and a load have it`, JSON.stringify({ pulled, loaded }));
  },

  // R8 (older than 007da6de, which carries it into gathers: plainTextOf in convert.mjs; one paragraph turned alone reads
  // "rrr" too): two paragraphs, the first holding an inline formula, selected and turned
  // into a code block: the formula's words as written (\(r\)) once, never what the page draws of it (KaTeX's MathML,
  // drawing and annotation: "rrr", as 81f3228e found in the list of what the page could not put back).
  async reviewGatherFormulaText(t) {
    await t.agentEdit(pageOf("合成", '<p>系数 \\(r\\) 的说明</p>\n    <p>第二行代码</p>\n    <p>下面一段</p>'));
    await t.open();
    await turnAcross(t, "系数", "第二行代码", "代码块");
    const code = (await t.read()).match(/<pre><code>([\s\S]*?)<\/code><\/pre>/)?.[1] ?? null;
    t.check(code !== null && !/rr/.test(code) && code.includes("第二行代码"), "the formula as written, once", JSON.stringify(code));
  },

  // ---------- the second round: the fixes of 4378ab5e … bd820146 (main 94085639) ----------

  // F1 (09fca108 typeAgrees): the Agent made a paragraph a heading 2 before the page opened (its tool keeps the copy from
  // before that); the reader rewords the heading (saved). The tool writes back its copy: the paragraph, its words of then.
  // The page never saw the block as a paragraph (it opened on the heading), so "p" is no type it had: taken for the
  // writer's change, no card, the reader's words gone. (Words alone, before 6ef9e5d1: a card.)
  async reviewOlderTypeRevert(t) {
    await t.agentEdit(pageOf("回退", THREE));
    const older = await t.read(); // the tool's copy: 乙 a paragraph
    await t.agentEdit((text) => text.replace('<p data-block-id="rv000002">乙段原文。</p>', '<h2 data-block-id="rv000002">乙段原文。</h2>'));
    await t.open();
    await mark(t);
    debugChecks(t);
    await t.caret("乙段原文。", { where: "end" });
    await t.type("读者补充");
    await t.settle();
    t.check((await t.read()).includes('<h2 data-block-id="rv000002">乙段原文。读者补充</h2>'), "the heading's new words are saved", mainOf(await t.read()));
    await t.agentEdit(() => older);
    await t.page.waitForSelector(".ge-conflict, .ge-panel", { timeout: 8000 }).catch(() => {});
    await t.sleep(1500);
    const kept = await keptSomewhere(t, "读者补充");
    t.check(kept.ok, "written back from before: the reader's words on a card or listed, never gone without a word", JSON.stringify(kept));
  },

  // F2 (1dbbd6cb baseHash): a document without ids (as the Agent writes one) with two paragraphs of the same words, 乙 and
  // 丁. The reader rewords 乙 (saved: 乙 gets an id); a write of the Agent's is taken in where the page stands; then its tool
  // writes its copy from before, without 乙 (and without ids). 乙's id is gone, and the one unit of the file with 乙's hash
  // from before is 丁: the card says the Agent put the reader's words back, and 恢复我的 writes them over 丁, whose own words
  // go. Expected: 丁 untouched (a card for the block taken out, or the reader's words made again as a block).
  async reviewBaseHashTwin(t) {
    const body = "<p>甲段原文。</p>\n    <p>（待补充）</p>\n    <p>丙段原文。</p>\n    <p>（待补充）</p>\n    <p>戊段原文。</p>";
    await t.agentEdit(pageOf("回退", body));
    await t.open();
    debugChecks(t);
    const old = await t.read();
    await t.caret("（待补充）", { where: "end" }); // the first: 乙
    await t.type("读者写的");
    await t.caret("戊段原文。");
    await t.settle();
    t.check((await t.read()).includes("（待补充）读者写的</p>"), "the reader's words saved in 乙", mainOf(await t.read()));
    const shown = t.reloaded();
    await t.agentEdit((text) => text.replace("甲段原文。", "甲段原文（Agent）。"));
    await shown;
    t.check(t.lastShown === "pull", "the Agent's write taken in where the page stands", t.lastShown);
    await t.agentEdit(() => old.replace("<p>（待补充）</p>\n    <p>丙段原文。</p>", "<p>丙段原文。</p>")); // its copy, 乙 taken out
    await t.page.waitForSelector(".ge-conflict, .ge-panel", { timeout: 8000 }).catch(() => {});
    await t.sleep(800);
    const card = await cardsOf(t);
    if (card.includes("恢复我的")) {
      const again = t.reloaded();
      await clickConflict(t, "恢复我的");
      await again.catch(() => {});
      await t.settle().catch(() => {});
    }
    const file = mainOf(await t.read());
    const twins = (file.match(/<p[^>]*>（待补充）<\/p>/g) ?? []).length;
    t.check(twins === 1, "丁 keeps its own words: the reader's never written over it", JSON.stringify({ card, file }));
  },

  // F3 (1dbbd6cb baseHash, the case it was made for, with twins): the same document, 乙 reworded (saved), a write taken in,
  // then the tool's whole copy from before (no ids): 乙's hash from before is the hash of 乙 and 丁 alike, so the unit is
  // ambiguous and nothing is said: the reader's words gone. (The opening version, before a pull, tells twins by order.)
  async reviewBaseHashTwinsAmbiguous(t) {
    const body = "<p>甲段原文。</p>\n    <p>（待补充）</p>\n    <p>丙段原文。</p>\n    <p>（待补充）</p>\n    <p>戊段原文。</p>";
    await t.agentEdit(pageOf("回退", body));
    await t.open();
    debugChecks(t);
    const old = await t.read();
    await t.caret("（待补充）", { where: "end" });
    await t.type("读者写的");
    await t.caret("戊段原文。");
    await t.settle();
    const shown = t.reloaded();
    await t.agentEdit((text) => text.replace("甲段原文。", "甲段原文（Agent）。"));
    await shown;
    await t.agentEdit(() => old);
    await t.page.waitForSelector(".ge-conflict, .ge-panel", { timeout: 8000 }).catch(() => {});
    await t.sleep(1500);
    const kept = await keptSomewhere(t, "读者写的");
    t.check(kept.ok, "written back from before: the reader's words on a card or listed, never gone without a word", JSON.stringify(kept));
  },

  // ---------- the third round: fix/review-2 (93a07698, 1db009fb, 02637145) ----------

  // G1 (1db009fb `unsure`, its `held`): two paragraphs of the same words, 乙 and 丁, and a list item reading 暂无。 The reader
  // replaces 乙's words with 暂无。 (saved); a write is taken in where the page stands; the tool writes its copy from before
  // without 丁 (no ids). 乙 can be told from nothing (one unit of its hash from before, two then: ambiguous), and the reader's
  // words are "held" in the file because the list item has the same words, so nothing is listed and no card is raised: 乙
  // shows its old words, the reader's gone.
  async reviewUnsureWordsElsewhere(t) {
    const body = "<p>甲段原文。</p>\n    <p>（待补充）</p>\n    <ul><li>暂无。</li></ul>\n    <p>（待补充）</p>\n    <p>戊段原文。</p>";
    await t.agentEdit(pageOf("回退", body));
    await t.open();
    debugChecks(t);
    const old = await t.read();
    await t.caret("（待补充）", { where: "all" }); // the first: 乙
    await t.type("暂无。");
    await t.caret("戊段原文。");
    await t.settle();
    t.check(/<p[^>]*>暂无。<\/p>/.test(await t.read()), "乙 reads 暂无。, saved", mainOf(await t.read()));
    const shown = t.reloaded();
    await t.agentEdit((text) => text.replace("甲段原文。", "甲段原文（Agent）。"));
    await shown;
    t.check(t.lastShown === "pull", "the Agent's write taken in where the page stands", t.lastShown);
    await t.agentEdit(() => old.replace("<p>（待补充）</p>\n    <p>戊段原文。</p>", "<p>戊段原文。</p>")); // its copy, 丁 taken out
    await t.page.waitForSelector(".ge-conflict, .ge-panel", { timeout: 8000 }).catch(() => {});
    await t.sleep(1500);
    const [file, blocks, cards, panels] = [await t.read(), await t.blocks(), await cardsOf(t), await panelsOf(t)];
    const ok = /<p[^>]*>暂无。<\/p>/.test(file) || blocks.includes("P:暂无。") || cards.includes("暂无。") || panels.includes("暂无。");
    t.check(ok, "the reader's 暂无。 in 乙: in the file, on the page, on a card or listed", JSON.stringify({ file: mainOf(file), blocks, cards, panels }));
  },
};
