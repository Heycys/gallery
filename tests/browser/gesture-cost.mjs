// Browser scenarios of what a box selection and a block's drag cost on a long page of formulas (spread into
// scenarios.mjs; docs/testing.md names each).

// The report's page written anew: its title and `body`, no script of its own.
const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

// A page as long and as full of formulas as the one a reader found box selections and drags slow on (2026-12-07: 42,000
// elements, 790 formulas): 240 paragraphs of three inline formulas each, a display formula after every twelfth.
const FORMULAS = [String.raw`r_s`, String.raw`\tau_a=\frac{C-D}{\binom{n}{2}}`, String.raw`(x_i, y_i)`];
function formulaPage(count = 240) {
  const blocks = [];
  for (let at = 0; at < count; at++) {
    const [a, b, c] = [0, 1, 2].map((step) => FORMULAS[(at + step) % FORMULAS.length]);
    blocks.push(String.raw`<p>第 ${at + 1} 段：给定 <span class="doc-math-inline">\(${a}\)</span> 和 <span class="doc-math-inline">\(${b}\)</span>，再看 <span class="doc-math-inline">\(${c}\)</span>。</p>`);
    if (at % 12 === 11) blocks.push(String.raw`<div class="doc-math-block">\[${a}\]</div>`);
  }
  return blocks.join("\n    ");
}

// The page's main thread's CPU time (CDP Performance.getMetrics ThreadTime, which a busy machine holding the page back
// does not stretch) from before `action` to the second frame after it, in ms.
async function cpuOf(t, client, action) {
  const thread = async () => (await client.send("Performance.getMetrics")).metrics.find(({ name }) => name === "ThreadTime").value * 1000;
  const before = await thread();
  await action();
  await t.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)))));
  return (await thread()) - before;
}
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const ms = (value) => `${Math.round(value)}ms`;

export const gestureCostScenarios = {
  // A box selection and a block's drag on a long page of formulas (the user's of 2026-12-07: on 42,000 elements both
  // stalled 0.8s as they began and 0.7s as they ended, and a drag took 30ms a move): what the gesture's lock (gesture.mjs),
  // the page's paint (overlay-layer.mjs: the page one group) and a drag's resting places (drag/: no hit test a move) cost,
  // each against what restyling the whole page once costs in the same run, the lock's old rule (`html[…] *`) toggled
  // on purpose: so a busy machine, slowing both, moves no bound. A press and a release each less than half of that
  // (the old lock: a whole restyle each), a move's median less than a twentieth. And held by what does not depend on
  // time: the page painted as one group while editing, the box selection's press with no default (Chrome's selection
  // from it hit-tested the press at every move), no hit test by the page's script while a drag moves, Esc leaving the
  // file as it was.
  async longPageGestures(t) {
    const { page } = t;
    await t.agentEdit(pageOf("长页", formulaPage()));
    await t.open();
    await page.waitForFunction(() => document.querySelectorAll("main .katex").length >= 700, { timeout: 30000 });
    await t.settle();
    const file = await t.read();
    const client = await page.createCDPSession();
    await client.send("Performance.enable");
    const shape = await page.evaluate(() => {
      const target = [...document.querySelectorAll("main p[data-ge-block]")][110];
      target.scrollIntoView({ block: "start" });
      scrollBy(0, -120);
      return { elements: document.querySelectorAll("main *").length, formulas: document.querySelectorAll("main .katex").length, isolation: getComputedStyle(document.querySelector("main")).isolation };
    });
    await t.sleep(300);

    // What restyling the whole page once costs here and now: the lock's old rule, toggled on and off twice.
    await page.addStyleTag({ content: "html[data-test-restyle], html[data-test-restyle] * { cursor: default !important; -webkit-user-select: none !important; user-select: none !important; }" });
    const restyles = [];
    for (let at = 0; at < 4; at++) {
      restyles.push(await cpuOf(t, client, () => page.evaluate(() => {
        document.documentElement.toggleAttribute("data-test-restyle");
        getComputedStyle(document.querySelector("main .katex .mord") ?? document.body).cursor;
      })));
    }
    const whole = median(restyles);

    // Where to press: the margin left of the text, and the words of the paragraphs.
    const spot = await page.evaluate(() => {
      const rect = document.querySelector("main p[data-ge-block]").getBoundingClientRect();
      return { left: rect.left, width: rect.width };
    });
    const moves = (from, to, count) => Array.from({ length: count }, (_, at) => [from[0] + ((to[0] - from[0]) * (at + 1)) / count, from[1] + ((to[1] - from[1]) * (at + 1)) / count]);

    // A box selection from the margin down across the paragraphs; its press's default seen from the page.
    await page.evaluate(() => {
      window.__pressPrevented = null;
      addEventListener("mousedown", (event) => { window.__pressPrevented = event.defaultPrevented; }, { once: true });
    });
    const from = [Math.max(8, spot.left - 50), 140];
    await page.mouse.move(...from);
    await t.sleep(150);
    const boxPress = await cpuOf(t, client, () => page.mouse.down());
    const boxMoves = [];
    for (const [x, y] of moves(from, [spot.left + spot.width / 2, 760], 16)) boxMoves.push(await cpuOf(t, client, () => page.mouse.move(x, y)));
    const boxRelease = await cpuOf(t, client, () => page.mouse.up());
    const picked = await page.evaluate(() => ({ count: window.__gallerySelected().length, prevented: window.__pressPrevented }));
    await t.press("Escape");

    // A paragraph dragged by its grip down the window and given up (Esc); the page's hit tests counted while it moves.
    const target = await page.evaluate(() => {
      const node = [...document.querySelectorAll("main p[data-ge-block]")].find((each) => each.getBoundingClientRect().top > 160);
      const rect = node.getBoundingClientRect();
      return { x: rect.left + 40, y: rect.top + 10 };
    });
    await page.mouse.move(target.x, target.y);
    await t.sleep(300);
    const grip = await page.evaluate(() => {
      const node = [...document.querySelectorAll(".ge-grip")].find((each) => each.getClientRects().length > 0 && getComputedStyle(each.closest(".ge-handle")).visibility !== "hidden");
      const rect = node?.getBoundingClientRect();
      return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
    });
    if (!grip) return t.fail("no grip by the paragraph");
    await page.mouse.move(grip.x, grip.y);
    await t.sleep(150);
    const dragPress = await cpuOf(t, client, async () => {
      await page.mouse.down();
      await page.mouse.move(grip.x + 6, grip.y + 6, { steps: 2 });
    });
    const dragging = await page.evaluate(() => {
      window.__hits = 0;
      for (const name of ["elementFromPoint", "elementsFromPoint", "caretRangeFromPoint"]) {
        const real = Document.prototype[name];
        Document.prototype[name] = function (...args) {
          window.__hits++;
          return real.apply(this, args);
        };
      }
      return document.documentElement.hasAttribute("data-ge-drag");
    });
    const dragMoves = [];
    for (const [x, y] of moves([grip.x + 6, grip.y + 6], [grip.x + 120, 780], 16)) dragMoves.push(await cpuOf(t, client, () => page.mouse.move(x, y)));
    const hits = await page.evaluate(() => window.__hits);
    const dragRelease = await cpuOf(t, client, async () => {
      await page.keyboard.press("Escape");
      await page.mouse.up();
    });
    await t.sleep(300);

    const seen = { shape, whole: ms(whole), box: { press: ms(boxPress), move: ms(median(boxMoves)), release: ms(boxRelease), picked }, drag: { press: ms(dragPress), move: ms(median(dragMoves)), release: ms(dragRelease), dragging, hits } };
    console.log(`  cost: restyling the page ${ms(whole)}; box selection press ${ms(boxPress)}, move ${ms(median(boxMoves))}, release ${ms(boxRelease)}; drag press ${ms(dragPress)}, move ${ms(median(dragMoves))}, release ${ms(dragRelease)}`);
    t.check(shape.elements > 25000 && shape.formulas >= 700, "a long page of formulas", JSON.stringify(shape));
    t.check(shape.isolation === "isolate", "the page painted as one group while editing (what the editor draws over it repaints none of it)", JSON.stringify(shape));
    t.check(picked.count >= 3 && picked.prevented === true, "the box selection took the paragraphs it crossed, its press with no default", JSON.stringify(picked));
    t.check(dragging && hits === 0, "the drag under way, no hit test by the page's script as it moved", JSON.stringify({ dragging, hits }));
    for (const [name, cost] of [["box selection's press", boxPress], ["box selection's release", boxRelease], ["drag's press", dragPress], ["drag's release", dragRelease]]) {
      t.check(cost < whole / 2, `the ${name} less than half of restyling the page (${ms(cost)} against ${ms(whole)})`, JSON.stringify(seen));
    }
    t.check(median(boxMoves) < whole / 20 && median(dragMoves) < whole / 20, `a move of either less than a twentieth of it (${ms(median(boxMoves))}, ${ms(median(dragMoves))} against ${ms(whole)})`, JSON.stringify(seen));
    t.check((await t.read()) === file && (await t.state()) === "saved", "Esc gave the drag up: the file as it was");
  },
};
