// A step of the two fuzzes (fuzz.mjs, fuzz-markdown.mjs): a code block of the page no press has opened, one the page shows, something
// done around it, saved, and then a word typed in its code by a click there. Its code is no text block of the page until it is opened
// (docs/editor.md "Code blocks"), so the steps that go by the text blocks never reach it: until 0.5.4 a commit about its neighbour had
// the page take the code for gone from the file, and the word typed there was never saved, nothing said. What must hold afterwards is
// the fuzz's own: the word is in the file, or on a card.

const DONE = ["below", "above", "deleted", "moved", "itself"];

/**
 * One such step, its choices from `random`: `word()` gives the reader's next word (the fuzz keeps it), `touch()` notes the block the
 * caret is in, `unsure()` says that what a step touches is not known (an undo). Returns what it did, or null where the page has no
 * code block left to open with a text block beside it.
 */
export async function unopenedCode(t, random, { word, touch = async () => {}, unsure = () => {} }) {
  const { page } = t;
  const roll = random();
  const act = DONE[Math.floor(random() * DONE.length)];
  // The code block, named by a mark of the test's own on its pre, and the text block before and after it (its own container's).
  const beside = await page.evaluate((roll) => {
    document.querySelectorAll("[data-fuzz-code]").forEach((node) => node.removeAttribute("data-fuzz-code"));
    const shown = (node) => node.getClientRects().length > 0 && node.checkVisibility(); // (what a closed disclosure holds has boxes too)
    const text = (node) => (node?.matches("p[contenteditable='true']") && shown(node) ? node : null);
    const codes = [...document.querySelectorAll("main .doc-code > pre[data-ge-code]")].filter(shown)
      .map((pre) => ({ pre, before: text(pre.parentElement.previousElementSibling), after: text(pre.parentElement.nextElementSibling) })).filter(({ before, after }) => before || after);
    const picked = codes[Math.floor(roll * codes.length)];
    if (!picked) return null;
    picked.pre.setAttribute("data-fuzz-code", "");
    return { before: Boolean(picked.before), after: Boolean(picked.after) };
  }, roll);
  if (!beside) return null;
  const caret = (side, start) => page.evaluate((side, start) => {
    const host = document.querySelector("[data-fuzz-code]").parentElement[side];
    host.scrollIntoView({ block: "center" });
    host.focus();
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(start);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, side, start);
  const combo = async (modifiers, key) => {
    for (const modifier of modifiers) await page.keyboard.down(modifier);
    await page.keyboard.press(key);
    for (const modifier of [...modifiers].reverse()) await page.keyboard.up(modifier);
    await t.sleep(60);
  };
  const save = async () => {
    await combo(["Control"], "s");
    await page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")), { timeout: 8000 }).catch(() => {});
  };
  const side = beside.after ? "nextElementSibling" : "previousElementSibling";
  unsure();
  if (act === "below" && beside.after) {
    await caret("nextElementSibling", true);
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.type(word());
  } else if (act === "above" && beside.before) {
    await caret("previousElementSibling", false);
    await page.keyboard.press("Enter");
    await page.keyboard.type(word());
  } else if (act === "deleted") {
    await caret(side, false);
    await page.keyboard.press("Escape");
    await t.sleep(60);
    await page.keyboard.press("Delete");
    await save();
    await combo(["Control"], "z");
  } else if (act === "moved") {
    await caret(side, false);
    await page.keyboard.press("Escape");
    await t.sleep(60);
    await combo(["Control", "Shift"], beside.after ? "ArrowUp" : "ArrowDown");
  } else {
    await caret(side, false);
    await page.keyboard.press("Escape");
    await t.sleep(60);
    await page.keyboard.press(beside.after ? "ArrowUp" : "ArrowDown");
    await t.sleep(60);
    await combo(["Control", "Shift"], beside.after ? "ArrowDown" : "ArrowUp");
  }
  await save();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // The click: near the start of its first line, clear of the buttons at its corner.
  const at = () => page.evaluate(() => {
    const pre = document.querySelector("[data-fuzz-code]");
    if (!pre?.isConnected) return null; // the page shown anew meanwhile, or the block taken out by a write
    pre.parentElement.scrollIntoView({ block: "center" });
    const range = document.createRange();
    range.selectNodeContents(pre);
    const rect = [...range.getClientRects()].find((each) => each.width > 0) ?? pre.getBoundingClientRect();
    return { x: rect.left + Math.min(4, rect.width / 2), y: rect.top + Math.min(8, rect.height / 2) };
  });
  const near = await at();
  if (!near) return `code ${act}, the page shown anew`;
  await page.mouse.move(near.x, near.y, { steps: 2 });
  await t.sleep(80);
  const point = await at();
  if (point) await page.mouse.click(point.x, point.y);
  await t.sleep(150);
  const missed = await page.evaluate((point) => {
    if (document.activeElement?.closest?.("[data-fuzz-code] > code[contenteditable='true']")) return null;
    const hit = point && document.elementFromPoint(point.x, point.y);
    return hit ? `${hit.localName}${hit.className && typeof hit.className === "string" ? `.${hit.className.split(" ")[0]}` : ""}` : "nothing";
  }, point);
  if (missed) return `code ${act}, not opened (the click on ${missed})`;
  await page.keyboard.press("End");
  await touch();
  await page.keyboard.type(word());
  return `code ${act}, then typed in`;
}
