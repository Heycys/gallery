import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { DOCS_MOST, KEYS_MOST, VIEW_BLOCKS, VIEW_STATE_KEY, blockKeysOf, startViewState, viewStateOf } from "../../src/editor/page/view-state.mjs";
import { VIEW_FOLD, VIEW_HEIGHT, VIEW_LINES, VIEW_VISUAL, VIEW_WRAP, codeFileOf, codeFoldedNow, codeHeightNow, codeLinesNow, codeViewOf, codeWrapsNow, fitCodeView as fitCode, setCodeView } from "../../src/shared/code-view.mjs";
import { shortHash } from "../../src/shared/view-keys.mjs";
import { codeTextOf as codeOf } from "../../src/editor/components/code/index.mjs";

// The blocks of reading state are the components' (their definitions' `reading`): code blocks, disclosures, Obsidian callouts that fold.
assert.deepEqual(VIEW_BLOCKS.split(", ").sort(), [".doc-code", "blockquote[data-md-callout][data-md-fold]", "details.doc-details"]);
import { captureLayout, collectEdits, markKinds, prepareBlock } from "../../src/editor/page/core.mjs";
import { applyEdits, instrument } from "../../src/editor/source.mjs";
import { BLOCK_TYPES } from "../../src/editor/components/registry.mjs";
import { FILE_OPEN } from "../../src/editor/components/details/index.mjs";

// A reader's reading state (0.5.2, 03 §4; docs/editor.md "Reading state"): a code block folded, wrapped, its lines folded, its
// frame's height; a disclosure and an Obsidian callout opened or closed. Kept in this browser (src/editor/page/view-state.mjs:
// localStorage's gallery-edit:view-state, by the document's identity and a block key), never an edit: none of it reaches a
// commit (the page's layout as captured, collectEdits), and the file's state (an Agent's fold, height, <details open>) is where
// each starts, taking effect again where it changed since.

// A storage of the page's kind (page/storage.mjs: { get, set }) over a Map.
const memory = () => {
  const map = new Map();
  return { map, get: (key) => map.get(key) ?? null, set: (key, value) => (map.set(key, value), true) };
};
const kept = (storage) => JSON.parse(storage.get(VIEW_STATE_KEY));

// ---------- the store: by document, its limits ----------
{
  const storage = memory();
  const store = viewStateOf("doc-a", storage);
  assert.equal(store.get("b:x"), null, "nothing kept");
  store.set("b:x", { fold: true, wrap: false });
  store.set("b:x", { wrap: null });
  assert.deepEqual(store.get("b:x"), { fold: true }, "a patch merged in, a field of null taken off");
  store.set("b:y", { open: true });
  assert.deepEqual(Object.keys(store.all()), ["b:x", "b:y"]);
  store.set("b:x", null);
  assert.deepEqual(store.all(), { "b:y": { open: true } }, "null takes a block's off");
  assert.equal(kept(storage).v, 1);
  assert.deepEqual(Object.keys(kept(storage).docs), ["doc-a"], "by the document's key (documentKey: the slug where no folder's base is known)");
  store.set("b:y", null);
  assert.deepEqual(kept(storage).docs, {}, "a document of nothing kept is taken off");

  // At most DOCS_MOST documents: the oldest written goes; one written again is the newest.
  for (let n = 0; n <= DOCS_MOST; n++) viewStateOf(`doc-${n}`, storage).set("b:x", { fold: true });
  const docs = Object.keys(kept(storage).docs);
  assert.equal(docs.length, DOCS_MOST, `at most ${DOCS_MOST} documents`);
  assert.ok(!docs.includes("doc-0") && docs.includes("doc-1") && docs.at(-1) === `doc-${DOCS_MOST}`, "the oldest gone");
  viewStateOf("doc-1", storage).set("b:x", { wrap: true });
  viewStateOf("doc-new", storage).set("b:x", { fold: true });
  assert.ok(Object.keys(kept(storage).docs).includes("doc-1") && !Object.keys(kept(storage).docs).includes("doc-2"), "one written again is newer than those not");

  // At most KEYS_MOST blocks of a document: the oldest first to go.
  const many = Object.fromEntries(Array.from({ length: KEYS_MOST + 3 }, (_, n) => [`b:${n}`, { fold: true }]));
  viewStateOf("doc-many", storage).replace(many);
  const blocks = Object.keys(viewStateOf("doc-many", storage).all());
  assert.equal(blocks.length, KEYS_MOST);
  assert.deepEqual([blocks[0], blocks.at(-1)], ["b:3", `b:${KEYS_MOST + 2}`]);

  // A store the page cannot read (another program's, edited by hand): read as nothing, written over.
  for (const bad of ["{", "[]", '{"v":2,"docs":{}}', '{"v":1,"docs":[]}']) {
    const broken = memory();
    broken.set(VIEW_STATE_KEY, bad);
    assert.deepEqual(viewStateOf("d", broken).all(), {}, `${bad}: nothing`);
    viewStateOf("d", broken).set("b:x", { fold: true });
    assert.deepEqual(kept(broken).docs, { d: { "b:x": { fold: true } } });
  }
  const odd = memory();
  odd.set(VIEW_STATE_KEY, JSON.stringify({ v: 1, docs: { d: { "b:x": 3, "b:y": [], "b:z": { open: false } } } }));
  assert.deepEqual(viewStateOf("d", odd).all(), { "b:z": { open: false } }, "an entry that is no object passed over");
  // A storage refusing writes (a private window, a full quota): no throw.
  assert.equal(viewStateOf("d", { get: () => null, set: () => false }).set("b:x", { fold: true }), false);

  // What a code block's state may hold.
  assert.deepEqual(fitCode({ fold: true, wrap: "no", lines: "2 7", height: "120px" }), { fold: true, lines: "2 7", height: "120px" });
  assert.deepEqual(fitCode({ lines: "x", height: "9px" }), null, "folded lines not as data-folded-lines writes them, a height out of range");
  assert.deepEqual(fitCode({ lines: "", height: "" }), { lines: "", height: "" }, "none folded, no height of its own: kept (over a file's)");
  assert.deepEqual([fitCode({ height: "none", visual: "card" }), fitCode({ visual: "source" })], [{ height: "none", visual: "card" }, null], "every line shown, HTML code as its card: kept; its code is its own look");
}

// ---------- block keys ----------
{
  const { document } = new JSDOM(`<main>
    <div class="doc-code"><div class="doc-code-title">a.py</div><pre><code>x = 1</code></pre></div>
    <div class="doc-code"><div class="doc-code-title"> a.py </div><pre><code>y = 2</code></pre></div>
    <div class="doc-code"><pre><code>print(1)\n</code></pre></div>
    <div class="doc-code" data-block-id="abc123"><div class="doc-code-title"></div><pre><code>print(1)</code></pre></div>
    <div class="doc-code"><pre><code>print(1)</code></pre></div>
    <details class="doc-details"><summary><span class="doc-details-summary-label">看  详情</span></summary><div class="doc-details-content"></div></details>
    <details class="doc-details"><summary><span class="doc-details-summary-label">看 详情</span></summary><div class="doc-details-content"></div></details>
    <blockquote data-md-callout="tip" data-md-fold="-" data-md-folded><div class="doc-md-callout-title"><span class="doc-md-callout-label">小贴士</span></div><p>x</p></blockquote>
  </main>`).window;
  const all = [...document.querySelectorAll(".doc-code, details, blockquote")];
  const keys = [...blockKeysOf(all).values()];
  const hash = shortHash("print(1)");
  assert.deepEqual(keys, ["c:a.py#0", "c:a.py#1", `c:~${hash}#0`, "b:abc123", `c:~${hash}#2`, "d:看 详情#0", "d:看 详情#1", "q:tip:小贴士#0"],
    "a code block by its title (or, of none, the first characters of its code), a disclosure by its title, a callout by its type and title; the same said again counted (one with an id too); a block id where it has one");
  // A code block's code read the same however the page holds it: as served, drawn by the kit (a line a row), opened (a text block).
  const rows = document.createElement("div");
  rows.className = "doc-code";
  rows.innerHTML = `<pre><code class="doc-code-lines"><span class="doc-code-line"><span class="doc-code-number">1</span><span class="doc-code-content">a\u00a0= 1</span></span><span class="doc-code-line"><span class="doc-code-content">b</span></span></code></pre>`;
  assert.equal(codeOf(rows), "a = 1\nb", "the kit's rows: their contents, a no-break space a space");
  const served = document.createElement("div");
  served.className = "doc-code";
  served.innerHTML = "<pre><code>a = 1\r\nb\n</code></pre>";
  assert.equal(codeOf(served), "a = 1\nb", "as served: its line breaks one kind, its last not its code");
}

// ---------- a code block's reading state, and no commit of it ----------
const SOURCE = `<main class="doc-page" data-doc-id="demo">
  <header class="doc-header"><h1 class="doc-title">报告</h1></header>
  <div class="doc-code" data-language="js"><div class="doc-code-title">a.js</div><pre><code>function f() {
  return 1;
}</code></pre></div>
  <div class="doc-code doc-code--folded doc-code--nowrap" data-language="js" data-folded-lines="1" style="--doc-code-height: 120px"><div class="doc-code-title">b.js</div><pre><code>if (x) {
  y();
}</code></pre></div>
  <details class="doc-details" open><summary><span class="doc-details-summary-label">展开看</span></summary><div class="doc-details-content"><p>里面</p></div></details>
  <details class="doc-details"><summary><span class="doc-details-summary-label">收起的</span></summary><div class="doc-details-content"><p>里面二</p></div></details>
</main>
`;
function openPage(source) {
  const { html, map } = instrument(source);
  const dom = new JSDOM(html);
  const { document } = dom.window;
  markKinds(document, map);
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  return { dom, document, map, baselines, layout: captureLayout(document, map) };
}
const edits = (page) => collectEdits(page.document, page.baselines, page.layout);
{
  const page = openPage(SOURCE);
  const [open, folded] = page.document.querySelectorAll(".doc-code");
  assert.deepEqual([codeFoldedNow(open), codeWrapsNow(open), codeLinesNow(open), codeHeightNow(open)], [false, true, "", ""], "a block of no state of its own: as its file says");
  assert.deepEqual([codeFoldedNow(folded), codeWrapsNow(folded), codeLinesNow(folded), codeHeightNow(folded)], [true, false, "1", "120px"]);
  assert.deepEqual(codeFileOf(folded), { fold: true, wrap: false, lines: "1", height: "120px", visual: "js" }, "what each part is kept against: the look, its language");

  assert.equal(setCodeView(open, { fold: true, wrap: false, lines: "1", height: "200px" }), true);
  assert.deepEqual([codeFoldedNow(open), codeWrapsNow(open), codeLinesNow(open), codeHeightNow(open)], [true, false, "1", "200px"], "the reader's over the file's");
  assert.deepEqual(codeViewOf(open), { fold: true, wrap: false, lines: "1", height: "200px" });
  assert.equal(setCodeView(folded, { fold: false, wrap: true, lines: "", height: "" }), true);
  assert.deepEqual([codeFoldedNow(folded), codeWrapsNow(folded), codeLinesNow(folded), codeHeightNow(folded)], [false, true, "", ""], "a file's fold, scrolling, line folds and height opened, wrapped, unfolded and taken off by the reader");
  assert.deepEqual([folded.getAttribute(VIEW_FOLD), folded.getAttribute(VIEW_WRAP), folded.getAttribute(VIEW_LINES), folded.getAttribute(VIEW_HEIGHT)], ["0", "1", "", "auto"]);
  assert.ok(folded.classList.contains("doc-code--folded") && folded.classList.contains("doc-code--nowrap") && folded.getAttribute("data-folded-lines") === "1" && folded.style.getPropertyValue("--doc-code-height") === "120px",
    "the file's classes, folded lines and height as they were");
  // Not an edit: no unit changed, no text block either.
  const made = edits(page);
  assert.deepEqual([made.edits, made.units], [[], []], `none of it a commit's (${JSON.stringify(made)})`);
  // The same as the file's: the reader's taken off.
  assert.equal(setCodeView(folded, { fold: true }), true);
  assert.equal(folded.hasAttribute(VIEW_FOLD), false, "folded again as its file has it: no state of its own");
  assert.equal(setCodeView(folded, { fold: true }), false, "nothing changed");
  setCodeView(open, { height: null });
  assert.equal(open.hasAttribute(VIEW_HEIGHT) || open.style.getPropertyValue("--ge-view-code-height") !== "", false, "null: the file's again");
  // The disclosure closed and opened by the reader: no edit either (its open never was one).
  const [shown, closed] = page.document.querySelectorAll("details");
  shown.open = false;
  closed.open = true;
  const after = edits(page);
  assert.deepEqual([after.edits, after.units], [[], []]);
}

// ---------- a disclosure its file has open: kept open in the file ----------
{
  const page = openPage(SOURCE);
  const details = page.document.querySelector("details[open]");
  details.setAttribute(FILE_OPEN, ""); // as view-state.mjs marks it
  details.open = false; // the reader closed it
  const label = details.querySelector(".doc-details-summary-label");
  label.textContent = "展开看看";
  const result = applyEdits({ current: SOURCE, ...edits(page) });
  assert.ok(result.ok, JSON.stringify(result));
  assert.ok(result.text.includes('<details class="doc-details" open><summary><span class="doc-details-summary-label">展开看看</span>'), `its title typed in: its file's open kept, the reader's closing never written (${result.text})`);
  // What goes with it in a save that makes it again (a copy, a duplicate): its file's open, never the reader's.
  assert.deepEqual(BLOCK_TYPES.details.extras(details, {}), { open: true });
  assert.deepEqual(BLOCK_TYPES.details.extras(page.document.querySelectorAll("details")[1], {}), {}, "one its file has closed: nothing (opened by the reader or not)");
  const plain = "<main>\n  <p>前文</p>\n</main>\n";
  const add = (insert) => applyEdits({ current: plain, edits: [], units: [{ id: "n0", insert: { key: "n0", type: "details", title: "", children: [], ...insert }, place: { after: 0 } }] });
  assert.match(add({ open: true }).text, /<details class="doc-details" open>/, "a copy of one its file has open: written open");
  assert.match(add({}).text, /<details class="doc-details">/, "else closed");
  assert.equal(add({ open: "yes" }).ok, false, "open is true or nothing");
}

// ---------- on the page: applied as it starts, kept as the reader changes it, the file's where it changed since ----------
{
  const storage = memory();
  const html = (body) => `<!doctype html><html><body><main class="doc-page">${body}</main></body></html>`;
  const BODY = `
    <div class="doc-code"><div class="doc-code-title">a.js</div><pre><code>let a = 1;</code></pre></div>
    <div class="doc-code doc-code--folded"><div class="doc-code-title">b.js</div><pre><code>let b = 2;</code></pre></div>
    <div class="doc-code"><pre><code>no title</code></pre></div>
    <details class="doc-details" open><summary><span class="doc-details-summary-label">开着的</span></summary><div class="doc-details-content"><p>x</p></div></details>
    <details class="doc-details"><summary><span class="doc-details-summary-label">关着的</span></summary><div class="doc-details-content"><p>y</p></div></details>
    <blockquote data-md-callout="tip" data-md-fold="-" data-md-folded><div class="doc-md-callout-title"><span class="doc-md-callout-label">贴士</span></div><p>z</p></blockquote>
    <blockquote data-md-callout="note" data-md-fold="+"><div class="doc-md-callout-title"><span class="doc-md-callout-label">笔记</span></div><p>w</p></blockquote>`;
  const GLOBALS = ["document", "MutationObserver", "addEventListener", "removeEventListener"];
  const saved = Object.fromEntries(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const load = (body, slug = "doc-1") => {
    const { window } = new JSDOM(html(body));
    Object.assign(globalThis, { document: window.document, MutationObserver: window.MutationObserver, addEventListener() {}, removeEventListener() {} });
    const view = startViewState({ slug, root: window.document.querySelector("main"), storage });
    const $ = (selector) => window.document.querySelector(selector);
    return { window, view, $, codes: [...window.document.querySelectorAll(".doc-code")], details: [...window.document.querySelectorAll("details")], callouts: [...window.document.querySelectorAll("blockquote")] };
  };
  try {
    // The first page: nothing kept, as the file says; the file's open noted.
    let page = load(BODY);
    assert.ok(page.details[0].hasAttribute(FILE_OPEN) && !page.details[1].hasAttribute(FILE_OPEN), "a disclosure its file has open: marked so");
    assert.equal(storage.get(VIEW_STATE_KEY), null, "nothing written of a page nobody changed");
    // The reader folds a.js, wraps nothing, opens b.js and gives it a height; closes the open disclosure, opens the folded callout.
    setCodeView(page.codes[0], { fold: true });
    setCodeView(page.codes[1], { fold: false, height: "300px" });
    setCodeView(page.codes[2], { wrap: false });
    page.details[0].open = false;
    page.callouts[0].removeAttribute("data-md-folded");
    page.view.persist();
    const entries = kept(storage).docs["doc-1"];
    assert.deepEqual(entries["c:a.js#0"], { fold: true, file: { fold: false } });
    assert.deepEqual(entries["c:b.js#0"], { fold: false, height: "300px", file: { fold: true, height: "" } }, "with what the file said of each");
    assert.deepEqual(entries[`c:~${shortHash("no title")}#0`], { wrap: false, file: { wrap: true } });
    assert.deepEqual(entries["d:开着的#0"], { open: false, file: { open: true } });
    assert.deepEqual(entries["q:tip:贴士#0"], { open: true, file: { open: false } });
    assert.equal(Object.keys(entries).length, 5, "the blocks as their file has them: nothing kept");
    page.view.stop();

    // Loaded again: as the reader left it.
    page = load(BODY);
    assert.deepEqual(page.codes.map(codeFoldedNow), [true, false, false]);
    assert.equal(codeHeightNow(page.codes[1]), "300px");
    assert.equal(codeWrapsNow(page.codes[2]), false);
    assert.deepEqual(page.details.map((each) => each.open), [false, false]);
    assert.deepEqual(page.callouts.map((each) => each.hasAttribute("data-md-folded")), [false, false]);
    assert.equal(page.codes[1].classList.contains("doc-code--folded"), true, "the file's class stays");
    // Back as the file says: its key taken off.
    page.details[0].open = true;
    page.view.persist();
    assert.equal(kept(storage).docs["doc-1"]["d:开着的#0"], undefined);
    page.view.stop();

    // An Agent wrote b.js a height of its own and folded the code of no title: the file's take effect (the reader's height and
    // wrapping of those are no longer); a.js's fold, which the file says the same of, stays the reader's.
    const AGENT = BODY.replace('<div class="doc-code doc-code--folded"><div class="doc-code-title">b.js', '<div class="doc-code doc-code--folded" style="--doc-code-height: 80px"><div class="doc-code-title">b.js')
      .replace('<div class="doc-code"><pre><code>no title', '<div class="doc-code doc-code--nowrap"><pre><code>no title');
    page = load(AGENT);
    assert.equal(codeFoldedNow(page.codes[0]), true, "a.js: the reader's fold");
    assert.equal(codeFoldedNow(page.codes[1]), false, "b.js: the reader's opening (the file says what it said of its fold)");
    assert.equal(codeHeightNow(page.codes[1]), "80px", "b.js: the Agent's height, not the reader's");
    assert.equal(page.codes[1].hasAttribute(VIEW_HEIGHT), false);
    assert.equal(codeWrapsNow(page.codes[2]), false, "the code of no title scrolls: the file's say (the same as the reader's)");
    page.view.persist();
    assert.equal(kept(storage).docs["doc-1"]["c:b.js#0"].height, undefined, "the reader's height no longer kept");
    page.view.stop();

    // Someone else's write puts a block in (a pull): what this browser keeps of it applied, as at a load.
    page = load(BODY);
    const made = page.window.document.createElement("div");
    made.innerHTML = '<div class="doc-code"><div class="doc-code-title">a.js</div><pre><code>let a = 3;</code></pre></div>';
    const fresh = made.firstElementChild;
    page.codes[0].replaceWith(fresh);
    page.view.arrived(fresh);
    await Promise.resolve();
    assert.equal(codeFoldedNow(fresh), true, "a.js put in by a pull: folded as the reader left it");
    // A block made on the page (data-ge-new): none applied, a disclosure's never kept.
    const made2 = page.window.document.createElement("div");
    made2.innerHTML = '<details class="doc-details" data-ge-new open><summary><span class="doc-details-summary-label">新的</span></summary><div class="doc-details-content"></div></details>';
    page.window.document.querySelector("main").append(made2.firstElementChild);
    page.view.persist();
    assert.equal(kept(storage).docs["doc-1"]["d:新的#0"], undefined, "a new disclosure's open is no reader's state (it opens to be filled in)");
    page.view.stop();

    // Someone else's write takes blocks out and puts others in their places: what a block shows of this opening alone (its card or
    // its code: hold) goes to the block of its language that fits it best, one to one; to none where none is put in.
    const look = (language, code) => `<div class="doc-code" data-language="${language}"><div class="doc-code-title"></div><pre><code>${code}</code></pre></div>`;
    page = load(`${look("gallery", "&lt;p&gt;one&lt;/p&gt;")}${look("gallery", "&lt;p&gt;two&lt;/p&gt;")}${look("html", "&lt;p&gt;three&lt;/p&gt;")}`, "doc-3");
    const [one, two, three] = page.codes;
    one.setAttribute(VIEW_VISUAL, "source");
    two.setAttribute(VIEW_VISUAL, "source");
    three.setAttribute(VIEW_VISUAL, "card");
    const give = page.view.hold();
    const put = (markup) => {
      const holder = page.window.document.createElement("div");
      holder.innerHTML = markup;
      return holder.firstElementChild;
    };
    const [added, newTwo, newOne] = [put(look("gallery", "&lt;div&gt;added&lt;/div&gt;")), put(look("gallery", "&lt;p&gt;two, changed&lt;/p&gt;")), put(look("gallery", "&lt;p&gt;one, changed&lt;/p&gt;"))];
    one.replaceWith(added, newOne);
    two.replaceWith(newTwo);
    three.remove(); // none put in its place
    give();
    assert.deepEqual([added, newOne, newTwo].map((each) => each.getAttribute(VIEW_VISUAL)), [null, "source", "source"], "each look on the block of its language most like it, a block added besides none");
    const none = load(BODY, "doc-3");
    none.view.hold()(); // nothing of this opening: nothing done
    none.view.stop();
    page.view.persist();
    assert.equal(kept(storage)?.docs["doc-3"], undefined, "a visual block's code shown is kept of no document");
    page.view.stop();

    // Another document: none of it.
    const other = load(BODY, "doc-2");
    assert.equal(codeFoldedNow(other.codes[0]), false, "another document's blocks are as their file says");
    other.view.stop();
  } finally {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
}

console.log("Checked reading state: kept by document and block key (at most 200 documents, 500 blocks each, the oldest first to go), a code block's fold, wrap, line folds and height and a disclosure's and a callout's open drawn over the file's and never a commit's, applied again at a load and to a block a pull puts in, the file's where an Agent changed it since; a disclosure's file open kept through its title's edit and carried by a copy.");
